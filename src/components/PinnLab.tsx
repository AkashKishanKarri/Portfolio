import { useCallback, useEffect, useRef, useState } from "react";
import type { Params } from "@/lib/pinn";
import type { Msg, Snapshot } from "@/lib/pinn.worker";

// A physics-informed neural network learning a damped oscillator, live, in a Web Worker.
// It is never shown the answer: it only knows the equation and the two initial conditions.
// The dashed curve is the exact solution, drawn so the visitor can judge the fit.

const T = 5;
const INIT: Params = { omega: 2, zeta: 0.15, u0: 1, v0: 0, T };
const SLOPE_DT = 0.55; // length (in t) of the draggable slope handle
const TRAIL = 7;

const C = {
  saffron: "#FFB547",
  chalk: "237,234,227",
  hot: "#F27059",
};

const fmt = (x: number) => (Number.isFinite(x) ? x.toExponential(2).replace("e", "e") : "—");

export default function PinnLab({ compact = false, bare = false }: { compact?: boolean; bare?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLCanvasElement>(null);
  const spark = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);
  const snap = useRef<Snapshot | null>(null);
  const trail = useRef<Float64Array[]>([]);
  const history = useRef<number[]>([]);
  const range = useRef({ lo: -1.6, hi: 1.6 });
  const drag = useRef<"u0" | "v0" | null>(null);
  const visible = useRef(false);
  const [p, setP] = useState<Params>(INIT);
  const pRef = useRef(p);
  const [paused, setPaused] = useState(false);
  const [stats, setStats] = useState({ step: 0, loss: NaN, rel: NaN, running: false });
  const [hoverHandle, setHoverHandle] = useState(false);
  const seed = useRef(7);

  const send = (m: Msg) => worker.current?.postMessage(m);

  // ---------------------------------------------------------------- worker
  useEffect(() => {
    const w = new Worker(new URL("../lib/pinn.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (e: MessageEvent<Snapshot>) => {
      const s = e.data;
      snap.current = s;
      trail.current.unshift(s.u);
      if (trail.current.length > TRAIL) trail.current.length = TRAIL;
      if (Number.isFinite(s.loss) && s.step > 0) {
        history.current.push(Math.log10(Math.max(s.loss, 1e-12)));
        if (history.current.length > 600) history.current = history.current.filter((_, i) => i % 2 === 0);
      }
      setStats({ step: s.step, loss: s.loss, rel: s.rel, running: s.running });
    };
    w.postMessage({ type: "reset", seed: seed.current, p: pRef.current } satisfies Msg);

    // train only while the lab is on screen
    const io = new IntersectionObserver(([en]) => {
      visible.current = en.isIntersecting;
      w.postMessage({ type: "run", on: en.isIntersecting && !pausedRef.current } satisfies Msg);
    }, { threshold: 0.15 });
    if (wrap.current) io.observe(wrap.current);
    return () => {
      io.disconnect();
      w.terminate();
    };
  }, []);

  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
    send({ type: "run", on: visible.current && !paused });
  }, [paused]);

  const update = useCallback((next: Partial<Params>) => {
    const np = { ...pRef.current, ...next };
    pRef.current = np;
    setP(np);
    send({ type: "set", p: np });
  }, []);

  const reinit = () => {
    seed.current = (seed.current * 7919 + 13) % 100003;
    history.current = [];
    trail.current = [];
    send({ type: "reset", seed: seed.current, p: pRef.current });
    send({ type: "run", on: visible.current && !pausedRef.current });
    setPaused(false);
  };

  // ---------------------------------------------------------------- geometry
  const geom = () => {
    const c = plot.current!;
    const W = c.clientWidth, Hh = c.clientHeight;
    const padL = 52, padR = 18, padT = 18;
    const resH = Math.round(Hh * 0.2);
    const plotB = Hh - resH - 34;
    const { lo, hi } = range.current;
    const x = (t: number) => padL + (t / T) * (W - padL - padR);
    const y = (u: number) => padT + ((hi - u) / (hi - lo)) * (plotB - padT);
    const uOf = (py: number) => hi - ((py - padT) / (plotB - padT)) * (hi - lo);
    const tOf = (px: number) => ((px - padL) / (W - padL - padR)) * T;
    return { W, H: Hh, padL, padR, padT, plotB, resH, x, y, uOf, tOf };
  };

  // ---------------------------------------------------------------- drawing
  useEffect(() => {
    let raf = 0;
    const c = plot.current!, ctx = c.getContext("2d")!;
    const sc = spark.current!, sctx = sc.getContext("2d")!;

    const fit = (cv: HTMLCanvasElement, cx: CanvasRenderingContext2D) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!plot.current) return; // unmounted (tab switched) before cleanup ran
      fit(c, ctx);
      const s = snap.current;
      const pp = pRef.current;

      // ease the y-range towards what the exact curve needs
      if (s) {
        let lo = Math.min(-1, pp.u0), hi = Math.max(1, pp.u0);
        for (const v of s.ex) { if (v < lo) lo = v; if (v > hi) hi = v; }
        const pad = (hi - lo) * 0.14;
        range.current.lo += (lo - pad - range.current.lo) * 0.12;
        range.current.hi += (hi + pad - range.current.hi) * 0.12;
      }
      const g = geom();
      ctx.clearRect(0, 0, g.W, g.H);

      // grid
      ctx.font = "10px 'JetBrains Mono', monospace";
      ctx.textBaseline = "middle";
      const step = niceStep(range.current.hi - range.current.lo);
      for (let v = Math.ceil(range.current.lo / step) * step; v <= range.current.hi; v += step) {
        const yy = g.y(v);
        ctx.strokeStyle = `rgba(${C.chalk},${Math.abs(v) < 1e-9 ? 0.22 : 0.06})`;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(g.padL, yy); ctx.lineTo(g.W - g.padR, yy); ctx.stroke();
        ctx.fillStyle = `rgba(${C.chalk},0.35)`;
        ctx.textAlign = "right";
        ctx.fillText(v.toFixed(step < 1 ? 1 : 0), g.padL - 16, yy);
      }
      ctx.textAlign = "center";
      for (let t = 0; t <= T; t++) {
        ctx.fillStyle = `rgba(${C.chalk},0.35)`;
        ctx.fillText(t === T ? `t = ${t}` : `${t}`, g.x(t) - (t === T ? 12 : 0), g.plotB + 14);
      }

      if (s) {
        const n = s.u.length;
        const line = (arr: Float64Array) => {
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const t = (i / (n - 1)) * T;
            const yy = Math.max(-2000, Math.min(2000, g.y(arr[i])));
            i ? ctx.lineTo(g.x(t), yy) : ctx.moveTo(g.x(t), yy);
          }
        };

        const m = s.w.length;

        // exact
        ctx.save();
        ctx.setLineDash([5, 6]);
        ctx.strokeStyle = `rgba(${C.chalk},0.55)`;
        ctx.lineWidth = 1.4;
        line(s.ex);
        ctx.stroke();
        ctx.restore();

        // ghost trail of earlier predictions
        ctx.lineWidth = 1.5;
        for (let k = trail.current.length - 1; k >= 1; k--) {
          ctx.strokeStyle = `rgba(255,181,71,${0.22 * (1 - k / TRAIL)})`;
          line(trail.current[k]);
          ctx.stroke();
        }
        // prediction
        ctx.strokeStyle = C.saffron;
        ctx.lineWidth = 2.6;
        ctx.lineJoin = "round";
        line(s.u);
        ctx.stroke();

        // residual bars, log scale 1e-4 .. 1e1
        const top = g.plotB + 30, bot = g.H - 6;
        ctx.fillStyle = `rgba(${C.chalk},0.35)`;
        ctx.textAlign = "left";
        ctx.fillText("|residual| per collocation point", g.padL, top - 4);
        for (let i = 0; i < m; i++) {
          const r = Math.log10(Math.max(s.res[i], 1e-6));
          const f = Math.max(0, Math.min(1, (r + 4) / 5));
          const x0 = g.x(((i + 0.5) / m) * T);
          const h = f * (bot - top - 6);
          ctx.fillStyle = f > 0.55 ? C.hot : f > 0.3 ? "rgba(255,181,71,0.85)" : `rgba(${C.chalk},0.4)`;
          ctx.fillRect(x0 - 1, bot - h, 2, h);
        }
      }

      // handles: u(0) and the slope u'(0)
      const hx = g.x(0), hy = g.y(pp.u0);
      const tx = g.x(SLOPE_DT), ty = g.y(pp.u0 + pp.v0 * SLOPE_DT);
      ctx.strokeStyle = `rgba(${C.chalk},0.8)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.fillStyle = "#0D0D0D";
      ctx.strokeStyle = C.saffron;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = `rgb(${C.chalk})`;
      ctx.beginPath(); ctx.arc(tx, ty, 4.5, 0, Math.PI * 2); ctx.fill();
      if (!s || s.step < 400) {
        ctx.fillStyle = `rgba(${C.chalk},0.7)`;
        ctx.textAlign = "left";
        ctx.font = "13px 'Caveat', cursive";
        ctx.fillText("drag me", tx + 10, ty - 10);
      }

      // loss sparkline
      fit(sc, sctx);
      const sw = sc.clientWidth, sh = sc.clientHeight;
      sctx.clearRect(0, 0, sw, sh);
      const hs = history.current;
      if (hs.length > 1) {
        let lo = Infinity, hi = -Infinity;
        for (const v of hs) { if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo < 1) hi = lo + 1;
        sctx.strokeStyle = C.saffron;
        sctx.lineWidth = 1.5;
        sctx.beginPath();
        hs.forEach((v, i) => {
          const xx = (i / (hs.length - 1)) * (sw - 2) + 1;
          const yy = 3 + ((hi - v) / (hi - lo)) * (sh - 6);
          i ? sctx.lineTo(xx, yy) : sctx.moveTo(xx, yy);
        });
        sctx.stroke();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------------------------------------------------------------- dragging
  const pick = (e: React.PointerEvent) => {
    const r = plot.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const g = geom(), pp = pRef.current;
    const d = (x: number, y: number) => Math.hypot(px - x, py - y);
    if (d(g.x(SLOPE_DT), g.y(pp.u0 + pp.v0 * SLOPE_DT)) < 16) return "v0" as const;
    if (d(g.x(0), g.y(pp.u0)) < 16) return "u0" as const;
    return null;
  };
  const onDown = (e: React.PointerEvent) => {
    const h = pick(e);
    if (!h) return;
    drag.current = h;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) {
      setHoverHandle(!!pick(e));
      return;
    }
    const r = plot.current!.getBoundingClientRect();
    const g = geom();
    const u = g.uOf(e.clientY - r.top);
    if (drag.current === "u0") update({ u0: clamp(round2(u), -1.6, 1.6) });
    else update({ v0: clamp(round2((u - pRef.current.u0) / SLOPE_DT), -3, 3) });
  };
  const onUp = () => (drag.current = null);

  const rel = stats.rel;
  const verdict = !Number.isFinite(rel) ? "warming up" : rel < 0.02 ? "matches the exact solution" : rel < 0.08 ? "almost there" : "still learning";

  return (
    <div ref={wrap} className={bare ? "" : `rounded-3xl border border-edge bg-panel/60 ${compact ? "p-4 md:p-6" : "p-4 md:p-8"}`}>
      <div className="grid lg:grid-cols-[1fr_300px] gap-6 lg:gap-10">
        <div>
          <canvas
            ref={plot}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => setHoverHandle(false)}
            className={`w-full h-[340px] md:h-[440px] ${hoverHandle ? "cursor-grab" : ""} ${drag.current ? "cursor-grabbing" : ""}`}
            aria-label="Plot of the network's prediction against the exact solution"
          />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 label text-mute">
            <span className="flex items-center gap-2"><i className="inline-block w-5 h-[2.5px] bg-saffron" /> network u(t)</span>
            <span className="flex items-center gap-2"><i className="inline-block w-5 border-t border-dashed border-chalk/60" /> exact solution</span>
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <div>
            <div className="label text-mute mb-2">The only thing it&apos;s told</div>
            <div className="font-serif italic text-[1.6rem] leading-tight">
              u″ + {(2 * p.zeta * p.omega).toFixed(2)}&thinsp;u′ + {(p.omega * p.omega).toFixed(2)}&thinsp;u = 0
            </div>
            <div className="font-mono text-[13px] text-chalk/70 mt-1">
              u(0) = {p.u0.toFixed(2)}, u′(0) = {p.v0.toFixed(2)}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-edge pt-5 font-mono text-[13px]">
            <dt className="text-mute">step</dt>
            <dd className="text-right tabular-nums">{stats.step.toLocaleString("en-US")}</dd>
            <dt className="text-mute">physics loss</dt>
            <dd className="text-right tabular-nums">{fmt(stats.loss)}</dd>
            <dt className="text-mute">error vs exact</dt>
            <dd className={`text-right tabular-nums ${rel < 0.02 ? "text-saffron" : ""}`}>{Number.isFinite(rel) ? `${(rel * 100).toFixed(rel < 0.1 ? 2 : 1)}%` : "—"}</dd>
          </dl>
          <div>
            <canvas ref={spark} className="w-full h-12" aria-hidden />
            <div className="mt-1 flex justify-between label text-mute">
              <span>log loss</span>
              <span className={rel < 0.02 ? "text-saffron" : ""}>{stats.running || rel < 0.02 ? verdict : paused ? "paused" : verdict}</span>
            </div>
          </div>

          <div className="flex flex-col gap-4 border-t border-edge pt-5">
            <Knob label="ω  natural frequency" value={p.omega} min={0.8} max={2.2} step={0.05} onChange={(v) => update({ omega: v })} />
            <Knob label="ζ  damping" value={p.zeta} min={0.05} max={0.8} step={0.01} onChange={(v) => update({ zeta: v })} />
            <Knob label="u(0)  start" value={p.u0} min={-1.6} max={1.6} step={0.05} onChange={(v) => update({ u0: v })} />
            <Knob label="u′(0)  kick" value={p.v0} min={-3} max={3} step={0.05} onChange={(v) => update({ v0: v })} />
          </div>

          <div className="flex gap-3">
            <button onClick={() => setPaused((x) => !x)} className="flex-1 rounded-full border border-edge px-4 py-2 text-[14px] hover:border-chalk/50 transition-colors">
              {paused ? "Resume" : "Pause"}
            </button>
            <button onClick={reinit} className="flex-1 rounded-full bg-chalk text-night px-4 py-2 text-[14px] font-medium hover:bg-saffron transition-colors">
              New brain
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Knob({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between label text-mute mb-1.5">
        <span className="normal-case tracking-normal font-mono text-[12px]">{label}</span>
        <span className="text-chalk tabular-nums">{value.toFixed(2)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="lab-range w-full" />
    </label>
  );
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const round2 = (v: number) => Math.round(v * 20) / 20;
function niceStep(span: number) {
  const raw = span / 5;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
