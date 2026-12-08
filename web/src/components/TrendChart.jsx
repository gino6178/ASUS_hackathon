import { useEffect, useRef, useState } from "react";

// One series over the player's matches (points won %, or the rating): a 2px line, 8px end-dots with a surface ring,
// direct labels on the first, best and last points only, a crosshair + tooltip on hover / tap / keyboard, recessive
// hairline grid, ticks at 13px. points: [{ v, x (short label under the axis), tip (the tooltip's second line) }].
export default function TrendChart({ points, unit = "", label, fmt = (v) => String(v), domain, span = 0 }) {
  const box = useRef(null), [w, setW] = useState(560), [at, setAt] = useState(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const n = points.length;
  if (n < 2) return null;
  const H = 188, L = 40, R = 28, T = 26, B = 30;
  const vs = points.map((p) => p.v);
  let [lo, hi] = domain || [Math.min(...vs), Math.max(...vs)];
  // a flat or near-flat series keeps an honest scale: at least `span` units tall, centred on the data
  if (!domain) { const pad = Math.max(1, (hi - lo) * 0.25, (span - (hi - lo)) / 2); lo = Math.floor(lo - pad); hi = Math.ceil(hi + pad); }
  if (unit === "%") { lo = Math.max(0, lo); hi = Math.min(100, hi); }
  const X = (i) => L + (i / (n - 1)) * (w - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => Math.round(v));
  const best = vs.indexOf(Math.max(...vs));
  const labelled = new Set([0, n - 1, best]);
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join("");
  const near = (px) => { let k = 0; for (let i = 1; i < n; i++) if (Math.abs(X(i) - px) < Math.abs(X(k) - px)) k = i; return k; };
  const move = (e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(near(e.clientX - r.left)); };
  const tipX = at == null ? 0 : Math.min(Math.max(X(at), 70), w - 70);
  return (
    <div className="tc" ref={box}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {ticks.map((v) => (
          <g key={v} className="tc-grid">
            <line x1={L} x2={w - R} y1={Y(v)} y2={Y(v)} />
            <text x={L - 8} y={Y(v)} dy="0.35em" textAnchor="end">{fmt(v)}</text>
          </g>
        ))}
        {points.map((p, i) => (i === 0 || i === n - 1 || n <= 6) && <text key={i} className="tc-x" x={X(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{p.x}</text>)}
        {at != null && <line className="tc-cross" x1={X(at)} x2={X(at)} y1={T - 8} y2={H - B} />}
        <path className="tc-line" d={d} />
        {points.map((p, i) => (
          <g key={i}>
            <circle className={`tc-dot${at === i ? " on" : ""}`} cx={X(i)} cy={Y(p.v)} r={at === i || i === n - 1 ? 5 : 4} />
            {labelled.has(i) && at == null && <text className="tc-val" x={X(i)} y={Y(p.v) - 12} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{fmt(p.v)}{unit}</text>}
            <circle className="tc-hit" cx={X(i)} cy={Y(p.v)} r="16" tabIndex={0} aria-label={`${p.tip}: ${fmt(p.v)}${unit}`} onFocus={() => setAt(i)} onBlur={() => setAt(null)} />
          </g>
        ))}
      </svg>
      {at != null && (
        <div className="tc-tip" style={{ left: tipX, top: Math.max(0, Y(points[at].v) - 64) }} aria-hidden="true">
          <b>{fmt(points[at].v)}{unit}</b><span>{points[at].tip}</span>
        </div>
      )}
      <div className="sr-only"><table><caption>{label}</caption><tbody>{points.map((p, i) => <tr key={i}><th scope="row">{p.tip}</th><td>{fmt(p.v)}{unit}</td></tr>)}</tbody></table></div>
    </div>
  );
}
