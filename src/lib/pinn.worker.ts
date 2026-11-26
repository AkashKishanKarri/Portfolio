// Trains the browser PINN off the main thread and streams snapshots back ~30 times a second.
import { PINN, exact, type Params } from "@/lib/pinn";

export type Snapshot = {
  step: number;
  loss: number;
  rel: number;
  u: Float64Array; // prediction on the plot grid
  ex: Float64Array; // exact solution on the plot grid
  res: Float64Array; // |residual| at each collocation point
  w: Float64Array; // causal weight at each collocation point
  running: boolean;
};

export type Msg = { type: "set"; p: Params } | { type: "reset"; seed: number; p: Params } | { type: "run"; on: boolean };

const GRID = 241;
const MAX_STEPS = 15000; // stop burning CPU once it has clearly converged
let net: PINN | null = null;
let on = false;
let since = 0; // steps since the problem last changed
let timer: ReturnType<typeof setTimeout> | null = null;

function snapshot(): Snapshot {
  const n = net!;
  const u = new Float64Array(GRID), ex = new Float64Array(GRID);
  for (let i = 0; i < GRID; i++) {
    const t = (i / (GRID - 1)) * n.p.T;
    u[i] = n.evalU(t).u;
    ex[i] = exact(n.p, t);
  }
  return { step: n.step, loss: n.loss, rel: n.relL2(120), u, ex, res: n.residual.slice(), w: n.weight.slice(), running: on && since < MAX_STEPS };
}

function post() {
  const s = snapshot();
  (self as unknown as Worker).postMessage(s, [s.u.buffer, s.ex.buffer, s.res.buffer, s.w.buffer]);
}

function loop() {
  timer = null;
  if (!net || !on || since >= MAX_STEPS) {
    if (net) post();
    return;
  }
  // slow the first moments down so you can watch it go from noise to physics
  const end = performance.now() + (since < 300 ? 2 : since < 1500 ? 7 : 28);
  while (performance.now() < end) {
    net.train();
    since++;
  }
  post();
  timer = setTimeout(loop, 4);
}

function kick() {
  if (!timer) timer = setTimeout(loop, 0);
}

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === "reset") {
    net = new PINN(m.p, 96, m.seed);
    since = 0;
  } else if (m.type === "set" && net) {
    net.setParams(m.p);
    since = 0;
  } else if (m.type === "run") {
    on = m.on;
  }
  kick();
};
