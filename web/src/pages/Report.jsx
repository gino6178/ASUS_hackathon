import { useRef, useState } from "react";
import RallyPlayer from "../components/RallyPlayer.jsx";
import Court3D from "../components/Court3D.jsx";
import SpeedChart from "../components/SpeedChart.jsx";
import CourtMap from "../components/CourtMap.jsx";
import Sparring from "../components/Sparring.jsx";
import { speedColor } from "../data.js";
import { tr } from "../lang.js";
import { shotName, zoneName } from "../player/terms.js";
import { go, MatchNav } from "../App.jsx";
import { rallySrc } from "../matchdata.js";
import { Stats, Stat, Num } from "../components/Stat.jsx";

const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function Report({ data, video }) {
  const [frame, setFrame] = useState(0);
  const [hl, setHl] = useState(null); // highlighted stroke ids on the landing map
  const seek = useRef(null);

  if (!data) return <div className="page"><p className="muted">{tr("Loading the analysis…")}</p></div>;
  const { rally, match, insights: ins } = data;
  if (!rally.strokes.length) return ( // an automatic analysis whose camera could not be calibrated: no 3D
    <div className="page report"><MatchNav page="report" />
      <div className="notice" role="note"><b>{tr("No 3D for this match.")}</b></div>
      <RallyPlayer rally={rally} src={rallySrc(rally)} names={{ near: data.names.A, far: data.names.B }} />
    </div>
  );
  const cur = rally.strokes.filter((s) => s.f0 <= frame).pop() ?? rally.strokes[0];
  const sp = rally.speed[frame];
  const smashes = match.strokes.filter((s) => /Smash/.test(s.type));
  const maxType = match.types[0];

  const mapPts = (hl ? match.strokes.filter((s) => hl.includes(s.id)) : ins.oppSmash).map((s) => ({
    xy: s.land, c: hl ? "var(--accent)" : "var(--far)", r: hl ? 5 : 3.4, o: hl ? .95 : .55,
  }));

  return (
    <div className="page report">
      <MatchNav page="report" />
      {video && !video.file && (
        <div className="notice" role="note"><b>{tr("Sample match")}</b></div>
      )}
      <header className="report-head">
        <div>
          <span className="tag">{tr("Rally 3D")} · {data.event}</span>
          <h1 className="h1">{data.players.near} <span className="vs">{tr("vs")}</span> {data.players.far}</h1>
        </div>
        <div className="cta-row"><button className="btn primary" onClick={() => go("coaches")}>{tr("Talk to your coaches")}</button><button className="btn ghost" onClick={() => go("analyze")}>{tr("Analyze another video")}</button></div>
      </header>

      <section id="replay" className="block">
        <div className="replay-grid">
          <RallyPlayer rally={rally} src={rallySrc(rally)} onFrame={setFrame} seekRef={seek} names={{ near: data.names.A, far: data.names.B }} />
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
                <span className="who">{s.hitter === "near" ? tr("Near") : tr("Far")} · <span className="mono">{fmtT(s.t0)}</span></span>
                <b>{shotName(s.type)}</b>
                <span className="mono" style={{ color: speedColor(s.v0) }}><Num v={Math.round(s.v0)} u="km/h" /></span>
              </button>
            </li>
          ))}
        </ol>
        <p className="legend rp-legend"><span><i className="lg near" />{tr("Near")}</span><span><i className="lg far" />{tr("Far")}</span></p>
      </section>

      <section id="patterns" className="block">
        <header className="sec-head"><h2>{tr("Patterns")}</h2></header>
        <Stats>
          <Stat v={match.n} l={tr("Shots")} />
          <Stat v={smashes.length} l={tr("Smashes")} />
          <Stat v={ins.oppSmash.length} l={tr("Smashes at you")} tone="far" />
          <Stat v={Math.round((100 * ins.short.length) / ins.lifts.length)} u="%" l={tr("Short lifts")} tone="bad" />
        </Stats>
        <div className="pattern-grid">
          <div className="panel">
            <h3 className="panel-h">{hl ? tr("Cited strokes ({n})", { n: hl.length }) : tr("Smashes at you")}</h3>
            <CourtMap half="near" points={mapPts} label={tr("Landing points on your half")} />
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
