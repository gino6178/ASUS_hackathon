import { useMemo, useState } from "react";
import CourtMap from "./CourtMap.jsx";
import { STYLES, bestBase, simulate } from "../data.js";
import { tr, isZh } from "../lang.js";
import { styleName } from "../player/terms.js";
import { Stats, Stat } from "./Stat.jsx";

export default function Sparring({ shots, start }) {
  const [style, setStyle] = useState("attacker");
  const [base, setBase] = useState(start);
  const best = useMemo(() => bestBase(shots, style), [shots, style]);
  const cur = useMemo(() => simulate(shots, style, base), [shots, style, base]);
  // the grid search runs on a smaller sample; never show a "best" base that loses more than the current one
  const opt = useMemo(() => {
    const r = simulate(shots, style, best.base);
    return r.rate < cur.rate ? r : { ...cur, same: true };
  }, [shots, style, best, cur]);
  const pct = (v) => (v * 100).toFixed(1);
  return (
    <div className="sparring">
      <div className="sp-map">
        <CourtMap half="near" misses={cur.misses} label={tr("Your half of the court with simulated lost shots")}
          bases={[{ xy: best.base, c: "var(--good)", label: tr("best") }, { xy: base, c: "var(--accent)", label: tr("you") }]}
          onPick={(p) => setBase([Math.min(5.8, Math.max(.3, p[0])), Math.min(13.1, Math.max(7.0, p[1]))])} />
        <p className="legend sp-legend"><span><i className="lg miss" />{tr("Out of reach")}</span></p>
      </div>
      <div className="sp-side">
        <div className="seg" role="radiogroup" aria-label={tr("Opponent style")}>
          {Object.entries(STYLES).map(([k, s]) => (
            <button key={k} role="radio" aria-checked={style === k} onClick={() => setStyle(k)} title={tr(s.hint)}>{styleName(s.label)}</button>
          ))}
        </div>
        {/* what the chosen style means: 控網型 and the rest are not obvious */}
        <p className="sp-hint">{styleName(STYLES[style].label)}{isZh() ? "：" : ": "}{tr(STYLES[style].hint)}</p>
        <Stats className="sp-stats">
          <Stat v={pct(cur.rate)} u="%" l={tr("Lost at your base")} />
          <Stat v={pct(opt.rate)} u="%" l={tr("Lost at best base")} tone="good" />
        </Stats>
        <div className="sp-bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${cur.rate})` }} className="you" />
          <i style={{ transform: `scaleX(${opt.rate})` }} className="best" />
        </div>
        <button className="btn ghost" onClick={() => setBase(best.base)}>{tr("Move to the best base")}</button>
      </div>
    </div>
  );
}
