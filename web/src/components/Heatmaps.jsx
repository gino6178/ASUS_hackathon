import { useMemo, useState } from "react";
import CourtMap, { heatGrid } from "./CourtMap.jsx";
import { COURT } from "../data.js";
import { tr, isZh } from "../lang.js";
import { shotName, zoneName } from "../player/terms.js";

// Zone names from the receiving player's own view (both assumed right-handed): on the near half the
// backhand side is image-left; on the far half the receiver faces the camera, so their backhand is image-right.
function zone([x, y], half) {
  const d = Math.abs(y - COURT.NET);
  const row = d < 2.2 ? "front" : d < 4.6 ? "mid" : "rear";
  const left = x < 2.2, right = x > 3.9;
  const col = !left && !right ? "middle" : (half === "near" ? left : right) ? "backhand" : "forehand";
  return `${row} ${col}`;
}

function top(arr, half, k = 3) {
  const m = {};
  arr.forEach((p) => { const z = zone(p.xy, half); m[z] = (m[z] || 0) + 1; });
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, k);
}

const byType = (arr) => {
  const m = {}; arr.forEach((p) => (m[p.type] = (m[p.type] || 0) + 1));
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 3);
};

export default function Heatmaps({ outcomes, names }) {
  const [who, setWho] = useState("A");
  const o = outcomes[who];
  const att = useMemo(() => heatGrid(o.attacks.map((p) => p.xy), "far"), [o]);
  const def = useMemo(() => heatGrid(o.beaten.map((p) => p.xy), "near", .6), [o]);
  const attWin = o.attacks.filter((p) => p.res === "winner").length;
  const attErr = o.attacks.filter((p) => p.res === "error").length;
  const tw = top(o.winners, "far"), tb = top(o.beaten, "near"), ta = top(o.attacks, "far");
  const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

  return (
    <div className="heat">
      <div className="heat-bar">
        <div className="seg" role="radiogroup" aria-label={tr("Player")}>
          {Object.entries(names).map(([k, n]) => (
            <button key={k} role="radio" aria-checked={who === k} onClick={() => setWho(k)}>{n}</button>
          ))}
        </div>
      </div>
      <div className="heat-grid">
        <article className="panel">
          <header className="heat-h">
            <span className="tag">{tr("Attack heat zones")}</span>
            <h3>{tr("Attack landings")}</h3>
          </header>
          <CourtMap half="far" heat={att} heatColor="#f2a33a" label={tr("Attack landing density on the opponent's half")}
            points={[
              ...o.errors.map((p) => ({ xy: p.xy, c: "var(--ink-3)", r: 2.6, o: .55 })),
              ...o.winners.map((p) => ({ xy: p.xy, c: "var(--accent)", ring: true, r: 6 })),
            ]} />
          <dl className="heat-kpi">
            <div><dt>{tr("Attacking shots")}</dt><dd className="mono">{o.attacks.length}</dd></div>
            <div><dt>{tr("Outright winners")}</dt><dd className="mono">{o.winners.length}</dd></div>
            <div><dt>{tr("Attack ends in error")}</dt><dd className="mono">{attErr}</dd></div>
            <div><dt>{tr("Kill rate")}</dt><dd className="mono">{pct(attWin, o.attacks.length)}%</dd></div>
          </dl>
          <ul className="heat-notes">
            <li><b>{tr("Top target")}</b> {ta[0] ? `${zoneName(ta[0][0])} · ${ta[0][1]}/${o.attacks.length}` : tr("none")}</li>
            <li><b>{tr("Winners in")}</b> {tw.map(([z, n]) => `${zoneName(z)} (${n})`).join(isZh() ? "、" : ", ") || tr("none")}</li>
          </ul>
          <p className="chart-key"><span><i className="lg-heat a" />{tr("Attacks")}</span><span><i className="lg-ring" />{tr("winner")}</span><span><i className="lg-dot" />{tr("Own errors")}</span></p>
        </article>

        <article className="panel">
          <header className="heat-h">
            <span className="tag def">{tr("Defence failure zones")}</span>
            <h3>{tr("Points lost")}</h3>
          </header>
          <CourtMap half="near" heat={def} heatColor="#ff5f56" label={tr("Density of points lost to the opponent's winners")}
            points={o.beaten.map((p) => ({ xy: p.xy, c: "#ffd0c9", r: 3.4, o: .9 }))} />
          <dl className="heat-kpi">
            <div><dt>{tr("Points lost to winners")}</dt><dd className="mono bad">{o.beaten.length}</dd></div>
            <div><dt>{tr("Own errors")}</dt><dd className="mono">{o.errors.length}</dd></div>
            <div><dt>{tr("Winners hit")}</dt><dd className="mono">{o.winners.length}</dd></div>
          </dl>
          <ul className="heat-notes">
            <li><b>{tr("Weakest zone")}</b> {tb.length ? tb.slice(0, 2).map(([z, n]) => `${zoneName(z)} (${n})`).join(isZh() ? "、" : ", ") : tr("none")}</li>
            <li><b>{tr("Beaten by")}</b> {byType(o.beaten).map(([t, n]) => `${isZh() ? shotName(t) : t.toLowerCase()} (${n})`).join(isZh() ? "、" : ", ")}</li>
          </ul>
          <p className="chart-key"><span><i className="lg-heat d" />{tr("Points lost")}</span><span><i className="lg-dot l" />{tr("Opponent winner")}</span></p>
        </article>
      </div>
    </div>
  );
}
