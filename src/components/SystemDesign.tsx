import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { TIERS, type SNode, type System, type Tier } from "@/lib/systems";

const VW = 960;
const LABEL_W = 118;
const LANE_H = 116;
const NH = 62;
const ORDER: Tier[] = ["client", "edge", "compute", "data", "external"];

type Box = { x: number; y: number; w: number; h: number; lane: number };
type Pt = number[];
// a route is a drawable path plus evenly-usable samples for the packet and the label
type Curve = { d: string; pts: Pt[]; len: number[] };

function layout(sys: System) {
  const lanes = ORDER.filter((t) => sys.nodes.some((n) => n.tier === t));
  const boxes = new Map<string, Box>();
  lanes.forEach((t, li) => {
    const row = sys.nodes.filter((n) => n.tier === t);
    const y = li * LANE_H + (LANE_H - NH) / 2;
    // authored grid columns 0–3 keep related boxes stacked; otherwise spread evenly
    const x0 = LABEL_W + 22, cw = 180, step = (VW - 20 - x0 - cw) / 3;
    if (row.every((n) => n.col !== undefined)) {
      row.forEach((n) => boxes.set(n.id, { x: x0 + n.col! * step, y, w: cw, h: NH, lane: li }));
      return;
    }
    const span = VW - LABEL_W - 24;
    const w = Math.min(196, span / row.length - 22);
    const gap = (span - w * row.length) / (row.length + 1);
    row.forEach((n, i) => boxes.set(n.id, { x: LABEL_W + 12 + gap + i * (w + gap), y, w, h: NH, lane: li }));
  });
  return { lanes, boxes, height: lanes.length * LANE_H };
}

const bez = (p: Pt[], t: number) => {
  const u = 1 - t;
  const k = p.length === 4 ? [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] : [u * u, 2 * u * t, t * t];
  return [0, 1].map((j) => p.reduce((s, q, i) => s + q[j] * k[i], 0));
};

function finish(d: string, pts: Pt[]): Curve {
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { d, pts, len };
}

// point at a fraction of the route's length
const at = (c: Curve, t: number): Pt => {
  const L = c.len[c.len.length - 1] * t;
  let i = 1;
  while (i < c.len.length - 1 && c.len[i] < L) i++;
  const seg = c.len[i] - c.len[i - 1] || 1;
  const f = Math.max(0, Math.min(1, (L - c.len[i - 1]) / seg));
  return [c.pts[i - 1][0] + (c.pts[i][0] - c.pts[i - 1][0]) * f, c.pts[i - 1][1] + (c.pts[i][1] - c.pts[i - 1][1]) * f];
};

const reverse = (c: Curve): Curve => finish("", [...c.pts].reverse());

// orthogonal polyline with rounded corners, sampled as it is drawn
function rounded(raw: Pt[]): Curve {
  const p = raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[1] - raw[i - 1][1]) > 0.5);
  let d = `M${p[0]}`;
  const pts: Pt[] = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    const r = Math.min(14, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const toward = (from: Pt, to: Pt, dist: number) => {
      const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      return [from[0] + ((to[0] - from[0]) / l) * dist, from[1] + ((to[1] - from[1]) / l) * dist];
    };
    const s0 = toward(b, a, r);
    const s1 = toward(b, c, r);
    d += ` L${s0} Q${b} ${s1}`;
    pts.push(s0);
    for (let k = 1; k <= 6; k++) pts.push(bez([s0, b, s1], k / 6));
  }
  d += ` L${p[p.length - 1]}`;
  pts.push(p[p.length - 1]);
  return finish(d, pts);
}

// free x-intervals of a lane, with some clearance around each box
function freeIn(boxes: Box[], lane: number): [number, number][] {
  const taken = boxes.filter((b) => b.lane === lane).sort((a, b) => a.x - b.x);
  const out: [number, number][] = [];
  let x = LABEL_W + 8;
  taken.forEach((b) => {
    if (b.x - 9 > x + 4) out.push([x, b.x - 9]);
    x = Math.max(x, b.x + b.w + 9);
  });
  if (VW - 8 > x + 4) out.push([x, VW - 8]);
  return out;
}

function intersect(a: [number, number][], b: [number, number][]) {
  const out: [number, number][] = [];
  a.forEach(([a0, a1]) => b.forEach(([b0, b1]) => {
    const lo = Math.max(a0, b0), hi = Math.min(a1, b1);
    if (hi - lo > 8) out.push([lo, hi]);
  }));
  return out;
}

function route(a: Box, b: Box, all: Box[], fa = 0.5, fb = 0.5, nudge = 0): Curve {
  // same lane: straight across when nothing sits between, else dip under the row
  if (a.lane === b.lane) {
    const right = b.x > a.x;
    const between = all.some((q) => q.lane === a.lane && q !== a && q !== b && (right ? q.x > a.x && q.x < b.x : q.x < a.x && q.x > b.x));
    if (!between) {
      const s = [right ? a.x + a.w : a.x, a.y + a.h * fa];
      const e = [right ? b.x : b.x + b.w, b.y + b.h * fb];
      const mx = (s[0] + e[0]) / 2;
      const p = [s, [mx, s[1]], [mx, e[1]], e];
      return finish(`M${p[0]} C${p[1]} ${p[2]} ${p[3]}`, Array.from({ length: 25 }, (_, i) => bez(p, i / 24)));
    }
    const y = (a.lane + 1) * LANE_H - 10 - nudge;
    return rounded([[a.x + a.w * fa, a.y + a.h], [a.x + a.w * fa, y], [b.x + b.w * fb, y], [b.x + b.w * fb, b.y + b.h]]);
  }
  const down = b.lane > a.lane;
  const s = [a.x + a.w * fa, down ? a.y + a.h : a.y];
  const e = [b.x + b.w * fb, down ? b.y : b.y + b.h];
  // neighbouring lanes: a soft S-curve through the gap
  if (Math.abs(b.lane - a.lane) === 1) {
    const my = (s[1] + e[1]) / 2;
    const p = [s, [s[0], my], [e[0], my], e];
    return finish(`M${p[0]} C${p[1]} ${p[2]} ${p[3]}`, Array.from({ length: 25 }, (_, i) => bez(p, i / 24)));
  }
  // skipping lanes: find a vertical corridor that is free in every lane in between
  const lo = Math.min(a.lane, b.lane), hi = Math.max(a.lane, b.lane);
  let free: [number, number][] = [[LABEL_W + 8, VW - 8]];
  for (let l = lo + 1; l < hi; l++) free = intersect(free, freeIn(all, l));
  const want = (s[0] + e[0]) / 2;
  let cx = want;
  let best = Infinity;
  free.forEach(([l, h]) => {
    const x = Math.max(l + 10, Math.min(h - 10, want)) + (nudge % 2 ? -nudge : nudge);
    const c = Math.max(l + 4, Math.min(h - 4, x));
    if (Math.abs(c - want) < best) { best = Math.abs(c - want); cx = c; }
  });
  const y1 = down ? (a.lane + 1) * LANE_H - nudge : a.lane * LANE_H + nudge;
  const y2 = down ? b.lane * LANE_H + nudge : (b.lane + 1) * LANE_H - nudge;
  return rounded([s, [s[0], y1], [cx, y1], [cx, y2], [e[0], y2], e]);
}

function Shape({ n, b, on, dim }: { n: SNode; b: Box; on: boolean; dim: boolean }) {
  const c = TIERS[n.tier].color;
  const stroke = on ? c : `${c}80`;
  const sw = on ? 1.8 : 1;
  const fill = on ? `${c}26` : `${c}12`;
  const ry = 7;
  return (
    <g style={{ opacity: dim ? 0.35 : 1, transition: "opacity .35s" }}>
      {on && <rect x={b.x - 5} y={b.y - 5} width={b.w + 10} height={b.h + 10} rx={16} fill="none" stroke={c} opacity={0.25} strokeWidth={6} />}
      {n.tier === "data" ? (
        <>
          <path
            d={`M${b.x},${b.y + ry} v${b.h - 2 * ry} a${b.w / 2},${ry} 0 0 0 ${b.w},0 v${-(b.h - 2 * ry)}`}
            fill={fill}
            stroke={stroke}
            strokeWidth={sw}
          />
          <ellipse cx={b.x + b.w / 2} cy={b.y + ry} rx={b.w / 2} ry={ry} fill="#0D0D0D" stroke={stroke} strokeWidth={sw} />
        </>
      ) : (
        <rect
          x={b.x}
          y={b.y}
          width={b.w}
          height={b.h}
          rx={n.tier === "client" ? 16 : 8}
          fill={fill}
          stroke={stroke}
          strokeWidth={sw}
          strokeDasharray={n.tier === "external" ? "5 4" : undefined}
        />
      )}
      {n.tier === "edge" && <line x1={b.x + 8} x2={b.x + b.w - 8} y1={b.y + 6} y2={b.y + 6} stroke={`${c}70`} />}
      <text x={b.x + b.w / 2} y={b.y + (n.tier === "data" ? 33 : 28)} textAnchor="middle" fill="#EDEAE3" fontSize={13.5} fontWeight={600} fontFamily="Bricolage Grotesque, sans-serif">
        {n.label}
      </text>
      <text x={b.x + b.w / 2} y={b.y + (n.tier === "data" ? 49 : 45)} textAnchor="middle" fill="#8B877F" fontSize={9} fontFamily="JetBrains Mono, monospace">
        {n.tech.length > Math.floor(b.w / 5.6) ? n.tech.slice(0, Math.floor(b.w / 5.6) - 1) + "…" : n.tech}
      </text>
    </g>
  );
}

export default function SystemDesign({ sys }: { sys: System }) {
  const { lanes, boxes, height } = useMemo(() => layout(sys), [sys]);
  const [flowI, setFlowI] = useState(0);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const dot = useRef<SVGGElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const flow = sys.flows[flowI];
  const cur = flow.steps[step];

  // spread links that share one side of a box so they don't stack on one point
  const links = useMemo(() => {
    const side = (id: string, other: string) => {
      const a = boxes.get(id)!, b = boxes.get(other)!;
      return a.lane === b.lane ? (b.x > a.x ? "r" : "l") : b.lane > a.lane ? "b" : "t";
    };
    const ports = new Map<string, { k: string; key: number }[]>();
    const add = (id: string, other: string, k: string) => {
      const s = `${id}:${side(id, other)}`;
      const o = boxes.get(other)!;
      ports.set(s, [...(ports.get(s) ?? []), { k, key: o.x + o.y / 1000 }]);
    };
    sys.links.forEach((l, i) => {
      add(l.from, l.to, `${i}a`);
      add(l.to, l.from, `${i}b`);
    });
    const f = new Map<string, number>();
    ports.forEach((list) => {
      list.sort((p, q) => p.key - q.key);
      list.forEach((p, j) => f.set(p.k, list.length === 1 ? 0.5 : 0.25 + (0.5 * j) / (list.length - 1)));
    });
    const all = [...boxes.values()];
    let skips = 0;
    return sys.links.map((l, i) => {
      const a = boxes.get(l.from)!, b = boxes.get(l.to)!;
      const far = Math.abs(a.lane - b.lane) > 1 || a.lane === b.lane;
      const c = route(a, b, all, f.get(`${i}a`), f.get(`${i}b`), far ? 6 * skips++ : 0);
      return { ...l, c };
    });
  }, [sys, boxes]);

  // slide each protocol label along its wire until it clears boxes and earlier labels
  const placed = useMemo(() => {
    const rects: number[][] = [...boxes.values()].map((b) => [b.x - 2, b.y - 2, b.x + b.w + 2, b.y + b.h + 2]);
    const hit = (r: number[]) => rects.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    return links.map((l) => {
      const w = l.proto.length * 5.6 + 14;
      let mid = at(l.c, 0.5);
      for (const t of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82]) {
        const p = at(l.c, t);
        if (!hit([p[0] - w / 2 - 3, p[1] - 11, p[0] + w / 2 + 3, p[1] + 11])) { mid = p; break; }
      }
      rects.push([mid[0] - w / 2, mid[1] - 9, mid[0] + w / 2, mid[1] + 9]);
      return { ...l, mid, w };
    });
  }, [links, boxes]);

  // the packet for the current step rides the matching link when there is one
  const path = useMemo(() => {
    const fwd = links.find((l) => l.from === cur.from && l.to === cur.to);
    if (fwd) return fwd.c;
    const back = links.find((l) => l.from === cur.to && l.to === cur.from);
    if (back) return reverse(back.c);
    return route(boxes.get(cur.from)!, boxes.get(cur.to)!, [...boxes.values()]);
  }, [links, boxes, cur]);

  // animate the packet; when playing, advance to the next step after it lands
  useEffect(() => {
    const g = dot.current;
    if (!g) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dur = reduce ? 0 : 1100;
    let raf = 0;
    let next: ReturnType<typeof setTimeout>;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = dur ? Math.min(1, (now - t0) / dur) : 1;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const [x, y] = at(path, e);
      g.setAttribute("transform", `translate(${x},${y})`);
      g.style.opacity = String(t > 0.92 ? (1 - t) * 12 : 1);
      if (t < 1) raf = requestAnimationFrame(tick);
      else if (playing) next = setTimeout(() => setStep((s) => (s + 1) % flow.steps.length), 1300);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(next);
    };
  }, [path, playing, step, flow.steps.length]);

  // start playing once the diagram scrolls into view
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setPlaying(true);
        io.disconnect();
      }
    }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const active = new Set([cur.from, cur.to]);
  const lit = (id: string) => (hover ? hover === id || sys.links.some((l) => (l.from === hover && l.to === id) || (l.to === hover && l.from === id)) : true);
  const go = (s: number) => {
    setPlaying(false);
    setStep((s + flow.steps.length) % flow.steps.length);
  };

  return (
    <div ref={root}>
      <div className="overflow-x-auto -mx-5 px-5 md:mx-0 md:px-0" data-lenis-prevent-horizontal>
        <svg viewBox={`0 0 ${VW} ${height}`} className="w-full h-auto min-w-[760px]" role="img" aria-label="System design diagram" onMouseLeave={() => setHover(null)}>
          <defs>
            <marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" fill="#6A665F" />
            </marker>
            <marker id="sd-arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9 z" fill="#FFB547" />
            </marker>
            <radialGradient id="sd-glow">
              <stop offset="0" stopColor="#FFB547" stopOpacity="0.9" />
              <stop offset="1" stopColor="#FFB547" stopOpacity="0" />
            </radialGradient>
          </defs>

          {lanes.map((t, i) => (
            <g key={t}>
              <rect x={0} y={i * LANE_H + 4} width={VW} height={LANE_H - 8} rx={14} fill={i % 2 ? "rgba(237,234,227,0.018)" : "rgba(237,234,227,0.035)"} />
              <rect x={10} y={i * LANE_H + 22} width={3} height={LANE_H - 44} rx={1.5} fill={TIERS[t].color} opacity={0.8} />
              <text x={24} y={i * LANE_H + LANE_H / 2 + 4} fill="#8B877F" fontSize={10} fontFamily="JetBrains Mono, monospace" letterSpacing="0.08em">
                {TIERS[t].label.toUpperCase()}
              </text>
            </g>
          ))}

          {links.map((l) => {
            const hot = (l.from === cur.from && l.to === cur.to) || (l.from === cur.to && l.to === cur.from) || (hover && (l.from === hover || l.to === hover));
            return (
              <path
                key={`${l.from}-${l.to}`}
                d={l.c.d}
                fill="none"
                stroke={hot ? "#FFB547" : "#4A4742"}
                strokeWidth={hot ? 1.8 : 1.2}
                strokeDasharray={l.async ? "4 5" : undefined}
                className={l.async ? "sd-async" : undefined}
                opacity={hover && !hot ? 0.25 : 1}
                markerEnd={`url(#${hot ? "sd-arrow-hot" : "sd-arrow"})`}
                style={{ transition: "stroke .3s, opacity .3s" }}
              />
            );
          })}

          {sys.nodes.map((n) => (
            <g key={n.id} onMouseEnter={() => setHover(n.id)} style={{ cursor: "default" }}>
              <title>{`${n.label} — ${n.tech}`}</title>
              <Shape n={n} b={boxes.get(n.id)!} on={active.has(n.id) || hover === n.id} dim={!lit(n.id)} />
            </g>
          ))}

          {placed.map(({ w, ...l }) => {
            const hot = (l.from === cur.from && l.to === cur.to) || (l.from === cur.to && l.to === cur.from);
            return (
              <g key={`p-${l.from}-${l.to}`} style={{ opacity: hover && l.from !== hover && l.to !== hover ? 0.15 : 1, transition: "opacity .3s" }}>
                <rect x={l.mid[0] - w / 2} y={l.mid[1] - 9} width={w} height={18} rx={9} fill="#0D0D0D" stroke={hot ? "#FFB547" : "#2A2A2A"} />
                <text x={l.mid[0]} y={l.mid[1] + 3.5} textAnchor="middle" fill={hot ? "#FFB547" : "#A9A49B"} fontSize={9} fontFamily="JetBrains Mono, monospace">
                  {l.proto}
                </text>
              </g>
            );
          })}

          <g ref={dot} pointerEvents="none">
            <circle r={16} fill="url(#sd-glow)" />
            <circle r={4.5} fill="#FFB547" />
          </g>
        </svg>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        {lanes.map((t) => (
          <span key={t} className="label text-mute inline-flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: TIERS[t].color }} />
            {TIERS[t].label}
          </span>
        ))}
        {sys.links.some((l) => l.async) && (
          <span className="label text-mute inline-flex items-center gap-2">
            <span className="w-5 border-t border-dashed border-mute" /> async / build-time
          </span>
        )}
      </div>

      <div className="mt-10 grid lg:grid-cols-[1.25fr_1fr] gap-10">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex flex-wrap gap-2">
              {sys.flows.map((f, i) => (
                <button
                  key={f.name}
                  onClick={() => {
                    setFlowI(i);
                    setStep(0);
                    setPlaying(true);
                  }}
                  className={`rounded-full border px-3.5 py-1 text-[13px] transition-colors ${i === flowI ? "bg-saffron text-night border-saffron" : "border-edge hover:border-chalk/50"}`}
                >
                  {f.name}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button aria-label="Previous step" onClick={() => go(step - 1)} className="p-2 rounded-full hover:bg-panel text-mute hover:text-chalk"><SkipBack size={15} /></button>
              <button aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying((p) => !p)} className="p-2 rounded-full border border-edge hover:border-chalk/50">
                {playing ? <Pause size={15} /> : <Play size={15} />}
              </button>
              <button aria-label="Next step" onClick={() => go(step + 1)} className="p-2 rounded-full hover:bg-panel text-mute hover:text-chalk"><SkipForward size={15} /></button>
            </div>
          </div>
          <ol>
            {flow.steps.map((s, i) => {
              const from = sys.nodes.find((n) => n.id === s.from)!;
              const to = sys.nodes.find((n) => n.id === s.to)!;
              const on = i === step;
              return (
                <li key={i}>
                  <button onClick={() => go(i)} className={`w-full text-left grid grid-cols-[2rem_1fr] gap-3 border-t border-edge py-3.5 transition-colors ${on ? "text-chalk" : "text-mute hover:text-chalk/80"}`}>
                    <span className={`font-mono text-[12px] pt-0.5 ${on ? "text-saffron" : ""}`}>{String(i + 1).padStart(2, "0")}</span>
                    <span>
                      <span className="label block mb-1" style={{ color: on ? "#FFB547" : undefined }}>
                        {from.label} → {to.label}
                      </span>
                      <span className="text-[15px] leading-snug">{s.say}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div>
          <div className="label text-mute mb-5">Design decisions</div>
          <div className="flex flex-col gap-3">
            {sys.decisions.map((d) => (
              <div key={d.title} className="rounded-2xl border border-edge bg-panel/60 p-5">
                <div className="font-semibold text-[16px] mb-1.5">{d.title}</div>
                <p className="text-mute text-[14.5px] leading-relaxed">{d.body}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
