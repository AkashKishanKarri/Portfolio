// A tiny physics-informed neural network that trains in the browser, no libraries.
//
// Problem: the damped oscillator  u'' + 2ζω u' + ω² u = 0,  u(0) = u0, u'(0) = v0,  t in [0, T].
// The network N(t) is a 1 → H → H → 1 tanh MLP. The initial conditions are built in exactly
// (a Lagaris-style trial solution, the same construction the full solver uses for IVPs):
//     u(t) = u0 + v0·(1 − e^(−t)) + (t/T)²·N(t)
// (the bounded v0 term keeps N at O(1) where a plain v0·t would make it grow with T)
// so the loss is only the mean squared residual of the equation on collocation points.
//
// Derivatives with respect to t are carried forward through the network as Taylor
// coefficients (value, first, second derivative), and gradients with respect to the
// weights are back-propagated through those three streams by hand. Adam does the rest.

export type Params = { omega: number; zeta: number; u0: number; v0: number; T: number };

const H = 24;

type Layer = { W: Float64Array; b: Float64Array; nin: number; nout: number };

function layer(nin: number, nout: number, rand: () => number): Layer {
  const W = new Float64Array(nin * nout);
  const s = Math.sqrt(2 / (nin + nout)); // Glorot
  for (let i = 0; i < W.length; i++) W[i] = gauss(rand) * s;
  return { W, b: new Float64Array(nout), nin, nout };
}

function gauss(rand: () => number) {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

// mulberry32: seeded, so every visitor sees the same first run
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function exact(p: Params, t: number) {
  const { omega: w, zeta: z, u0, v0 } = p;
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z);
    return Math.exp(-z * w * t) * (u0 * Math.cos(wd * t) + ((v0 + z * w * u0) / wd) * Math.sin(wd * t));
  }
  if (z === 1) return Math.exp(-w * t) * (u0 + (v0 + w * u0) * t);
  const s = w * Math.sqrt(z * z - 1);
  const r1 = -z * w + s, r2 = -z * w - s;
  const c2 = (v0 - r1 * u0) / (r2 - r1);
  return (u0 - c2) * Math.exp(r1 * t) + c2 * Math.exp(r2 * t);
}

export class PINN {
  L: Layer[];
  // Adam state, one flat view per tensor
  m: Float64Array[];
  v: Float64Array[];
  g: Float64Array[];
  step = 0;
  lr = 1e-2;
  pts: Float64Array;
  residual: Float64Array; // last |r| per collocation point
  loss = NaN;
  // causal weights (Wang, Sankaran & Perdikaris 2022): a point only counts once the
  // physics before it is learned, so the solution is fitted left to right in time
  weight: Float64Array;
  eps = 1;
  sine = false;
  decay = 0.9995;
  floor = 1e-3;
  p: Params;

  constructor(p: Params, nPts = 96, seed = 7) {
    const r = rng(seed);
    this.p = { ...p };
    this.L = [layer(1, H, r), layer(H, H, r), layer(H, 1, r)];
    const tensors = this.L.flatMap((l) => [l.W, l.b]);
    this.m = tensors.map((t) => new Float64Array(t.length));
    this.v = tensors.map((t) => new Float64Array(t.length));
    this.g = tensors.map((t) => new Float64Array(t.length));
    this.pts = new Float64Array(nPts);
    for (let i = 0; i < nPts; i++) this.pts[i] = ((i + 0.5) / nPts) * p.T;
    this.residual = new Float64Array(nPts);
    this.weight = new Float64Array(nPts).fill(1);
  }

  setParams(p: Params) {
    if (p.T !== this.p.T) for (let i = 0; i < this.pts.length; i++) this.pts[i] = ((i + 0.5) / this.pts.length) * p.T;
    this.p = { ...p };
    // a nudge to the learning rate so a changed problem is relearned quickly
    this.lr = 4e-3;
  }

  // Forward with Taylor streams. Returns N, N', N'' and fills caches for backprop when asked.
  private forward(t: number, cache?: Cache) {
    const T = this.p.T;
    const sx = 2 / T; // inputs scaled to [-1, 1]
    let a0 = new Float64Array([t * sx - 1]);
    let a1 = new Float64Array([sx]);
    let a2 = new Float64Array([0]);
    for (let k = 0; k < this.L.length; k++) {
      const { W, b, nin, nout } = this.L[k];
      const z0 = new Float64Array(nout), z1 = new Float64Array(nout), z2 = new Float64Array(nout);
      for (let o = 0; o < nout; o++) {
        let s0 = b[o], s1 = 0, s2 = 0;
        const row = o * nin;
        for (let i = 0; i < nin; i++) {
          const w = W[row + i];
          s0 += w * a0[i];
          s1 += w * a1[i];
          s2 += w * a2[i];
        }
        z0[o] = s0; z1[o] = s1; z2[o] = s2;
      }
      if (cache) cache.in.push([a0, a1, a2]);
      if (k === this.L.length - 1) return [z0[0], z1[0], z2[0]] as const;
      const h0 = new Float64Array(nout), h1 = new Float64Array(nout), h2 = new Float64Array(nout);
      for (let o = 0; o < nout; o++) {
        const [h, s, sd] = act(this.sine, z0[o]);
        h0[o] = h;
        h1[o] = s * z1[o];
        h2[o] = s * z2[o] + sd * z1[o] * z1[o];
      }
      if (cache) cache.z.push([z0, z1, z2, h0]);
      a0 = h0; a1 = h1; a2 = h2;
    }
    throw new Error("unreachable");
  }

  // u, u', u'' from the trial solution
  evalU(t: number) {
    const [n0, n1, n2] = this.forward(t);
    const { u0, v0, T } = this.p;
    const q = (t * t) / (T * T), q1 = (2 * t) / (T * T), q2 = 2 / (T * T);
    const e = Math.exp(-t);
    return {
      u: u0 + v0 * (1 - e) + q * n0,
      u1: v0 * e + q1 * n0 + q * n1,
      u2: -v0 * e + q2 * n0 + 2 * q1 * n1 + q * n2,
    };
  }

  // One Adam step on the mean squared residual. Returns the loss before the step.
  train() {
    const { omega: w, zeta: z } = this.p;
    const c1 = 2 * z * w, c0 = w * w;
    for (const g of this.g) g.fill(0);
    const n = this.pts.length;
    // weights from the previous step's residuals (treated as constants)
    let acc = 0;
    for (let i = 0; i < n; i++) {
      this.weight[i] = Math.exp(-this.eps * acc);
      acc += (this.residual[i] * this.residual[i]) / n;
    }
    let loss = 0;
    for (let i = 0; i < n; i++) {
      const t = this.pts[i];
      const cache: Cache = { in: [], z: [] };
      const [n0, n1, n2] = this.forward(t, cache);
      const { u0, v0, T } = this.p;
      const q = (t * t) / (T * T), q1 = (2 * t) / (T * T), q2 = 2 / (T * T);
      const e = Math.exp(-t);
      const u = u0 + v0 * (1 - e) + q * n0;
      const u1 = v0 * e + q1 * n0 + q * n1;
      const u2 = -v0 * e + q2 * n0 + 2 * q1 * n1 + q * n2;
      const r = u2 + c1 * u1 + c0 * u;
      this.residual[i] = Math.abs(r);
      loss += r * r;
      const gr = (2 * r * this.weight[i]) / n;
      const gu = gr * c0, gu1 = gr * c1, gu2 = gr;
      // through the trial solution to N, N', N''
      const gN0 = gu * q + gu1 * q1 + gu2 * q2;
      const gN1 = gu1 * q + gu2 * 2 * q1;
      const gN2 = gu2 * q;
      this.backward(cache, gN0, gN1, gN2);
    }
    this.loss = loss / n;
    this.adam();
    return this.loss;
  }

  private backward(cache: Cache, g0: number, g1: number, g2: number) {
    let G0 = new Float64Array([g0]), G1 = new Float64Array([g1]), G2 = new Float64Array([g2]);
    for (let k = this.L.length - 1; k >= 0; k--) {
      const { W, nin, nout } = this.L[k];
      const [a0, a1, a2] = cache.in[k];
      const gW = this.g[2 * k], gb = this.g[2 * k + 1];
      // G* are gradients w.r.t. this layer's pre-activations z0, z1, z2
      for (let o = 0; o < nout; o++) {
        const row = o * nin;
        for (let i = 0; i < nin; i++) gW[row + i] += G0[o] * a0[i] + G1[o] * a1[i] + G2[o] * a2[i];
        gb[o] += G0[o];
      }
      if (k === 0) return;
      // gradients w.r.t. the previous layer's activations h0, h1, h2
      const gh0 = new Float64Array(nin), gh1 = new Float64Array(nin), gh2 = new Float64Array(nin);
      for (let o = 0; o < nout; o++) {
        const row = o * nin;
        for (let i = 0; i < nin; i++) {
          const w = W[row + i];
          gh0[i] += w * G0[o];
          gh1[i] += w * G1[o];
          gh2[i] += w * G2[o];
        }
      }
      // through tanh with Taylor streams:
      // h0 = tanh(z0), h1 = s z1, h2 = s z2 + s' z1², s = 1 - h0², s' = -2 h0 s, s'' = -2s² + 4h0² s
      const [z0, z1, z2] = cache.z[k - 1];
      const N0 = new Float64Array(nin), N1 = new Float64Array(nin), N2 = new Float64Array(nin);
      for (let i = 0; i < nin; i++) {
        const [, s, sd, sdd] = act(this.sine, z0[i]);
        N0[i] = gh0[i] * s + gh1[i] * sd * z1[i] + gh2[i] * (sd * z2[i] + sdd * z1[i] * z1[i]);
        N1[i] = gh1[i] * s + gh2[i] * 2 * sd * z1[i];
        N2[i] = gh2[i] * s;
      }
      G0 = N0; G1 = N1; G2 = N2;
    }
  }

  private adam() {
    this.step++;
    const b1 = 0.9, b2 = 0.999, eps = 1e-8;
    const c1 = 1 - Math.pow(b1, this.step), c2 = 1 - Math.pow(b2, this.step);
    const lr = this.lr;
    this.lr = Math.max(this.lr * this.decay, this.floor);
    let j = 0;
    for (const l of this.L) {
      for (const P of [l.W, l.b]) {
        const g = this.g[j], m = this.m[j], v = this.v[j];
        for (let i = 0; i < P.length; i++) {
          m[i] = b1 * m[i] + (1 - b1) * g[i];
          v[i] = b2 * v[i] + (1 - b2) * g[i] * g[i];
          P[i] -= (lr * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + eps);
        }
        j++;
      }
    }
  }

  // relative L2 error against the exact solution on a uniform grid
  relL2(samples = 200) {
    let num = 0, den = 0;
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * this.p.T;
      const e = exact(this.p, t);
      const d = this.evalU(t).u - e;
      num += d * d;
      den += e * e;
    }
    return Math.sqrt(num / Math.max(den, 1e-12));
  }
}

// activation and its first three derivatives: f, f', f'', f'''
function act(sine: boolean, z: number): [number, number, number, number] {
  if (sine) {
    const sn = Math.sin(z), cs = Math.cos(z);
    return [sn, cs, -sn, -cs];
  }
  const h = Math.tanh(z);
  const s = 1 - h * h;
  return [h, s, -2 * h * s, -2 * s * s + 4 * h * h * s];
}

type Cache = { in: [Float64Array, Float64Array, Float64Array][]; z: [Float64Array, Float64Array, Float64Array, Float64Array][] };
