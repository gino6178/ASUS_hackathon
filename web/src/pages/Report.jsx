import { useEffect, useRef, useState } from "react";
import RallyPlayer from "../components/RallyPlayer.jsx";
import Court3D from "../components/Court3D.jsx";
import SpeedChart from "../components/SpeedChart.jsx";
import CourtMap from "../components/CourtMap.jsx";
import Sparring from "../components/Sparring.jsx";
import { speedColor, loadSample, insightsFor, hitterOf } from "../data.js";
import { loadMatches, find3D, has3D } from "../match/analytics.js";
import { useSide, matchIndex, reportLink } from "../match/side.js";
import RallyClip from "../match/RallyClip.jsx";
import LoadError from "../match/LoadError.jsx";
import { tr } from "../lang.js";
import { shotName, zoneName } from "../player/terms.js";
import { go, MatchNav } from "../App.jsx";
import { rallySrc, currentMatch } from "../matchdata.js";
import { Stats, Stat, Num } from "../components/Stat.jsx";

const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hashParam = (k) => new URLSearchParams(location.hash.split("?")[1] || "").get(k);

// Rally 3D. Each analysed match has one rally with a 3D reconstruction (sample.json). ?m=&i=&r= asks for a rally of
// the match (r: its index, as on the rally list and in the agent's links): the 3D rally itself opens in 3D; any other
// rally opens with its video and 2D court, a line saying it has no 3D and a link to the rally that has. ?p= (or the
// player's own side, match/side.js) decides who "you" is.
export default function Report({ data, video }) {
  const [frame, setFrame] = useState(0);
  const [hl, setHl] = useState(null); // highlighted stroke ids on the landing map
  const seek = useRef(null);
  const [own, setOwn] = useState(null), [md, setMd] = useState(null), [err, setErr] = useState(null);
  // the rally asked for can change while the page is open (the agent, the 3D links): read the link again
  const [, bump] = useState(0);
  useEffect(() => { const on = () => bump((n) => n + 1); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  // App loads the 3D rally; when that failed (a match that does not exist) this page asks again and shows the error
  useEffect(() => { if (!data) loadSample().then(setOwn).catch(setErr); }, [data]);
  useEffect(() => { loadMatches().then(setMd).catch(() => setMd({ matches: [] })); }, []);
  const mi = matchIndex(), { side, you } = useSide(mi);

  if (err) return <div className="page report"><MatchNav page="report" /><LoadError err={err} to="report" /></div>;
  const d = data ?? own, rq = hashParam("r");
  if (!d || (rq != null && !md)) return <div className="page"><p className="muted">{tr("Loading the analysis…")}</p></div>;
  const { rally, match } = d;
  const ins = insightsFor(d, side), mine = hitterOf(side);
  const nameOf = (h) => (h === mine && you ? tr("You") : (h === "near" ? d.names.A : d.names.B).split(" ")[0]);

  // where the 3D rally is in the match's rally list, and the rally the link asks for
  const at = rally.strokes.length ? find3D(md, rally.clip) : null;
  const where = (r, k) => tr("game {set}, rally {n}", { set: r.set ?? 1, n: r.rally ?? k + 1 });
  let notice = null, asked = null;
  if (rq != null) {
    const rawI = hashParam("i"), m = rawI != null && (!/^\d+$/.test(rawI) || !md.matches[mi]) ? null : md.matches[mi];
    const r = /^\d+$/.test(rq) ? m?.rallies[+rq] : null;
    if (!m) notice = tr("There is no match {n} in this file.", { n: rawI });
    else if (!r) notice = tr("There is no rally {n} in this match ({total} rallies).", { n: rq, total: m.rallies.length });
    else if (!has3D(r, rally.clip)) asked = { m, r, k: +rq };
  }
  const to3D = at && <a className="link" href={reportLink(at.i, at.k, side)}>{tr("Open {where} in 3D", { where: where(at.r, at.k) })} ›</a>;

  // a rally without 3D: its video and the 2D court as it plays, and the way to the one that has 3D
  if (asked) return (
    <div className="page report">
      <MatchNav page="report" />
      <header className="report-head">
        <div>
          <span className="tag">{asked.m.event}</span>
          <h1 className="h1">{tr("Game {set}, rally {n}", { set: asked.r.set, n: asked.r.rally ?? asked.k + 1 })}</h1>
        </div>
      </header>
      <div className="notice no3d" role="note">
        <b>{at ? tr("This rally has no 3D reconstruction. The 3D example is {where}.", { where: where(at.r, at.k) }) : tr("This match has no 3D reconstruction.")}</b>
        {" "}{to3D}
      </div>
      <RallyClip rally={asked.r} names={asked.m.names} side={side} minimap />
      <p className="no3d-more"><a className="link" href={`#/match?${new URLSearchParams({ m: currentMatch() || "sample", i: String(mi), p: side, tab: "rallies", rally: String(asked.k) })}`}>{tr("See it in the rally list")} ›</a></p>
    </div>
  );

  if (!rally.strokes.length) return ( // an automatic analysis whose camera could not be calibrated: no 3D
    <div className="page report"><MatchNav page="report" />
      {notice && <div className="notice" role="note"><b>{notice}</b></div>}
      <div className="notice" role="note"><b>{tr("No 3D for this match.")}</b></div>
      <RallyPlayer rally={rally} src={rallySrc(rally)} names={{ near: d.names.A, far: d.names.B }} />
    </div>
  );
  const cur = rally.strokes.filter((s) => s.f0 <= frame).pop() ?? rally.strokes[0];
  const sp = rally.speed[frame];
  const smashes = match.strokes.filter((s) => /Smash/.test(s.type));
  const maxType = match.types[0];

  const mapPts = (hl ? match.strokes.filter((s) => hl.includes(s.id)) : ins.oppSmash).map((s) => ({
    xy: s.land, c: hl ? "var(--accent)" : "var(--far)", r: hl ? 5 : 3.4, o: hl ? .95 : .55,
  }));
  const atYou = you ? tr("Smashes at you") : tr("Smashes at {name}", { name: nameOf(mine) });

  return (
    <div className="page report">
      <MatchNav page="report" />
      {notice && <div className="notice" role="note"><b>{notice}</b> {tr("Showing the rally that has 3D.")}</div>}
      {video && !video.file && (
        <div className="notice" role="note"><b>{tr("Sample match")}</b></div>
      )}
      <header className="report-head">
        <div>
          <span className="tag">{tr("Rally 3D")} · {d.event}{at ? ` · ${where(at.r, at.k)}` : ""}</span>
          <h1 className="h1">{d.players.near} <span className="vs">{tr("vs")}</span> {d.players.far}</h1>
        </div>
        <div className="cta-row"><button className="btn primary" onClick={() => go("coaches")}>{tr("Talk to your coaches")}</button><button className="btn ghost" onClick={() => go("analyze")}>{tr("Analyze another video")}</button></div>
      </header>

      <section id="replay" className="block">
        <div className="replay-grid">
          <RallyPlayer rally={rally} src={rallySrc(rally)} onFrame={setFrame} seekRef={seek} names={{ near: d.names.A, far: d.names.B }} />
          <div className="court-wrap">
            <Court3D rally={rally} frame={frame} interactive />
          </div>
        </div>
        <div className="telemetry">
          <div><span>{tr("Shot")}</span><b><Num v={cur.i + 1} u={`/${rally.strokes.length}`} /></b></div>
          <div><span>{tr("Stroke")}</span><b className={cur.hitter}>{shotName(cur.type)}</b></div>
          <div><span>{tr("Shuttle now")}</span><b className="mono" style={{ color: sp != null ? speedColor(sp) : undefined }}><Num v={sp != null ? Math.round(sp) : "–"} u="km/h" /></b></div>
          <div><span>{tr("Launch")}</span><b className="mono"><Num v={Math.round(cur.v0)} u="km/h" /></b></div>
          <div><span>{tr("Apex")}</span><b className="mono"><Num v={cur.apex} u="m" /></b></div>
          <div><span>{tr("Contact")}</span><b className="mono"><Num v={cur.contact[2]} u="m" /></b></div>
          <div><span>{tr("Flight")}</span><b className="mono"><Num v={cur.flight} u="s" /></b></div>
        </div>
        <div className="speed-wrap"><SpeedChart rally={rally} frame={frame} shot={cur.i} onSeek={(f) => seek.current?.(f)} /></div>
        <ol className="strip">
          {rally.strokes.map((s) => (
            <li key={s.i}>
              <button className={`stroke ${s.hitter} ${s.i === cur.i ? "on" : ""}`} onClick={() => seek.current?.(s.f0)}>
                <span className="who">{nameOf(s.hitter)} · <span className="mono">{fmtT(s.t0)}</span></span>
                <b>{shotName(s.type)}</b>
                <span className="mono" style={{ color: speedColor(s.v0) }}><Num v={Math.round(s.v0)} u="km/h" /></span>
              </button>
            </li>
          ))}
        </ol>
        <p className="legend rp-legend"><span><i className="lg near" />{nameOf("near")}</span><span><i className="lg far" />{nameOf("far")}</span></p>
      </section>

      <section id="patterns" className="block">
        <header className="sec-head"><h2>{tr("Patterns")}</h2></header>
        <Stats>
          <Stat v={match.n} l={tr("Shots")} />
          <Stat v={smashes.length} l={tr("Smashes")} />
          <Stat v={ins.oppSmash.length} l={atYou} tone="far" />
          <Stat v={Math.round((100 * ins.short.length) / Math.max(1, ins.lifts.length))} u="%" l={tr("Short lifts")} tone="bad" />
        </Stats>
        <div className="pattern-grid">
          <div className="panel">
            <h3 className="panel-h">{hl ? tr("Cited strokes ({n})", { n: hl.length }) : atYou}</h3>
            <CourtMap half="near" points={mapPts} label={you ? tr("Landing points on your half") : tr("Landing points on {name}'s half", { name: nameOf(mine) })} />
            {hl ? <button className="btn ghost sm" onClick={() => setHl(null)}>{tr("Show all")}</button>
              : <Stats className="rp-top"><Stat v={ins.topZone.n} u={`/${ins.oppSmash.length}`} l={zoneName(ins.topZone.key)} tone="far" /></Stats>}
          </div>
          <div className="panel">
            <h3 className="panel-h">{tr("Stroke mix")}</h3>
            <ul className="bars">
              {match.types.slice(0, 9).map((t) => (
                <li key={t.type}>
                  <span>{shotName(t.type)}</span>
                  <i style={{ width: `${(t.n / maxType.n) * 100}%` }} />
                  <b className="mono">{t.n}</b>
                  <em className="mono"><Num v={Math.round(t.vh_med)} u="km/h" /></em>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section id="sparring" className="block">
        <header className="sec-head"><h2>{tr("Sparring simulator")}</h2></header>
        <Sparring shots={ins.oppAttack} start={ins.base} />
      </section>
    </div>
  );
}
