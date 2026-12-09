import { useEffect, useState } from "react";
import { loadMatches, profile, patterns, footwork, sideOf } from "../match/analytics.js";
import CourtMap, { heatGrid } from "../components/CourtMap.jsx";
import { zoneRect } from "../coaches/analysis.js";
import { MatchNav } from "../App.jsx";
import { tr } from "../lang.js";
import { shotName, zoneName } from "../player/terms.js";
import { Stats, Stat, Num } from "../components/Stat.jsx";
import { useSide, matchIndex } from "../match/side.js";
import LoadError from "../match/LoadError.jsx";

// One-page scouting report on a player across every analysed match; "Save as PDF" uses the browser's print dialog.
// It opens on the player's own side of the match (match/side.js), so a player sees how an opponent would scout them;
// the switch above shows the opponent instead.
export default function Scout() {
  const [d, setD] = useState(null), [err, setErr] = useState(null);
  const mi = matchIndex(), { side, you } = useSide(mi);
  const [picked, setName] = useState(null);
  useEffect(() => { loadMatches().then(setD).catch(setErr); }, []);
  if (err) return <div className="page scout"><MatchNav page="scout" /><LoadError err={err} to="scout" /></div>;
  if (!d) return <div className="page"><p className="muted">{tr("Loading…")}</p></div>;
  const players = [...new Set(d.matches.flatMap((m) => Object.values(m.names)))];
  const mine = (d.matches[mi] ?? d.matches[0]).names[side];
  const name = picked && players.includes(picked) ? picked : mine;
  const ms = d.matches.filter((m) => sideOf(m, name)).map((m) => {
    const p = sideOf(m, name);
    return { m, p, pr: profile(m, p), pt: patterns(m, p), fw: footwork(m, p), opp: m.names[p === "A" ? "B" : "A"] };
  });
  if (!ms.some((x) => x.pr.land.length)) return <div className="page"><MatchNav page="scout" /><p className="notice">{tr("No scouting report for this match.")}</p></div>;
  const land = ms.flatMap((x) => x.pr.land.map((l) => l.xy)), beaten = ms.flatMap((x) => x.pr.beaten.map((l) => l.xy));
  const sum = (f) => ms.reduce((a, x) => a + f(x), 0);
  const won = sum((x) => x.pr.won), lost = sum((x) => x.pr.lost);
  const mixAll = {};
  ms.forEach((x) => x.pr.mix.forEach((r) => (mixAll[r.t] = (mixAll[r.t] || 0) + r.p / ms.length)));
  const mix = Object.entries(mixAll).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const weak = ms[0].pr.weak[0], target = ms[0].pr.targets[0];
  const bestPat = ms.flatMap((x) => x.pt.best).sort((a, b) => b.w - a.w)[0];
  const worstPat = ms.flatMap((x) => x.pt.worst).sort((a, b) => a.w - b.w)[0];
  const stretch = ms[0].fw.byType[0];

  return (
    <div className="page scout">
      <MatchNav page="scout" />
      <header className="report-head noprint">
        <div>
          <h1 className="h1">{tr("Scouting report")}</h1>
        </div>
        <div className="cta-row">
          <div className="seg" role="radiogroup" aria-label={tr("Player")}>
            {players.map((n) => <button key={n} role="radio" aria-checked={name === n} onClick={() => setName(n)}>{n}{you && n === mine ? tr(" (you)") : ""}</button>)}
          </div>
          <button className="btn primary" onClick={() => window.print()}>{tr("Save as PDF")}</button>
        </div>
      </header>
      <article className="sheet">
        <header>
          <span className="tag">ShuttleCoach · {tr("scouting report")}</span>
          <h2 className="sheet-title">{name}</h2>
        </header>
        <Stats className="sheet-stats">
          <Stat hero v={Math.round(100 * won / (won + lost))} u="%" l={tr("Points won")} />
          <Stat v={sum((x) => x.pr.winners)} l={tr("Winners")} tone="good" />
          <Stat v={sum((x) => x.pr.errors)} l={tr("Own errors")} tone="bad" />
          <Stat v={Math.round(sum((x) => x.pr.attackShare) / ms.length)} u="%" l={tr("Attacking shots")} />
          <Stat v={(sum((x) => x.pr.avgRally) / ms.length).toFixed(1)} l={tr("Shots per rally")} />
          <Stat v={sum((x) => x.pr.shots)} l={tr("Shots")} />
        </Stats>
        <div className="sheet-grid">
          <section className="plan-first">
            <h2>{tr("Game plan")}</h2>
            <dl className="sc-plan">
              <div><dt>{tr("Attack")}</dt><dd><b>{weak ? zoneName(weak[0]) : tr("rear court")}</b></dd></div>
              <div><dt>{tr("Cover")}</dt><dd><b>{zoneName(target?.[0])}</b></dd></div>
              {worstPat && <div><dt>{tr("Draw into")}</dt><dd><b>{shotName(worstPat.k)}</b><Num v={worstPat.w} u={"% " + tr("won")} /></dd></div>}
              {stretch && <div><dt>{tr("Move with")}</dt><dd><b>{shotName(stretch.t)}</b><Num v={stretch.v.toFixed(1)} u="m/s" /></dd></div>}
              <div><dt>{tr("Short serves")}</dt><dd><Num v={ms[0].pr.serveShort} u="%" /></dd></div>
            </dl>
          </section>
          <section>
            <h2>{tr("Where the shots go")}</h2>
            <CourtMap half="far" heat={heatGrid(land, "far", .55)} heatColor="var(--heat-attack)" label={tr("Landing heat")}
              blink={target ? [{ ...zoneRect(target[0], "far"), c: "var(--sp3)", label: "1" }] : null} />
            <dl className="sc-plan"><div><dt>{tr("Top target")}</dt><dd><b>{zoneName(target?.[0])}</b></dd></div></dl>
          </section>
          <section>
            <h2>{tr("Where they get beaten")}</h2>
            <CourtMap half="near" heat={heatGrid(beaten, "near", .6)} heatColor="var(--heat-defence)" label={tr("Points lost to winners")}
              blink={weak ? [{ ...zoneRect(weak[0], "near"), c: "var(--heat-defence)", label: "!" }] : null} />
            <dl className="sc-plan"><div><dt>{tr("Weakest zone")}</dt><dd><b>{weak ? zoneName(weak[0]) : "–"}</b><Num v={weak?.[1] ?? 0} u={tr("winners")} /></dd></div></dl>
          </section>
          <section>
            <h2>{tr("Shot mix")}</h2>
            <ul className="bars">{mix.map(([t, p]) => <li key={t}><span>{shotName(t)}</span><i style={{ width: `${Math.min(100, (p / mix[0][1]) * 100)}%` }} /><b className="mono">{Math.round(p)}%</b><em /></li>)}</ul>
            <h2>{tr("Patterns")}</h2>
            <dl className="sc-plan">
              <div><dt>{tr("Best")}</dt><dd><b>{shotName(bestPat?.k)}</b><Num v={bestPat?.w} u={"% " + tr("won")} /></dd></div>
              <div><dt>{tr("Worst")}</dt><dd><b>{shotName(worstPat?.k)}</b><Num v={worstPat?.w} u={"% " + tr("won")} /></dd></div>
            </dl>
          </section>
        </div>
      </article>
    </div>
  );
}
