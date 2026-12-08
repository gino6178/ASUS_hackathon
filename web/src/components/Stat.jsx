import Icon from "./Icon.jsx";

// Data-first building blocks, shared by every page (styles: "data-first" in app.css).
//   <Stats> a row of tiles that wraps; <Stat v={50} l="Won" /> one big number and a 2-4 word label;
//   <Num v={4.2} u="m/s" /> a number with its unit at 60% of its size (never a separate tiny line);
//   <Info label="…">text</Info> the rare explanation that must stay, behind an (i) tap.
// tone: "good" | "bad" | null tints only the small mark beside the label, never the number.
export const Num = ({ v, u, className = "" }) => (
  <span className={`n ${className}`}>{v ?? "–"}{u ? <span className="unit">{u}</span> : null}</span>
);

export function Stat({ v, u, l, tone = null, hero = false, href, onClick, sub }) {
  const body = (
    <>
      <span className="stat-v"><Num v={v} u={u} /></span>
      <span className="stat-l">{tone && <i className={`stat-dot ${tone}`} aria-hidden="true" />}{l}</span>
      {sub != null && <span className="stat-s">{sub}</span>}
    </>
  );
  const cls = `stat${hero ? " hero" : ""}${href || onClick ? " go" : ""}`;
  if (href) return <a className={cls} href={href}>{body}<Icon name="next" size={18} /></a>;
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{body}<Icon name="next" size={18} /></button>;
  return <div className={cls}>{body}</div>;
}

export const Stats = ({ children, className = "", label }) => (
  <div className={`stats ${className}`} role={label ? "group" : undefined} aria-label={label}>{children}</div>
);

export function Info({ label = "More", children }) {
  return (
    <details className="info">
      <summary aria-label={label} title={label}><Icon name="info" size={18} /></summary>
      <div className="info-pop">{children}</div>
    </details>
  );
}
