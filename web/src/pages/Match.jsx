import { useEffect, useRef, useState } from "react";
import { loadMatches, scoreFlow, pointStats, patterns, footwork, fatigue, profile, sideOf, ownError, pct, load, onto, scoreAfter, sideScore, gameList, has3D, missingPoints } from "../match/analytics.js";
import { loadSample } from "../data.js";
import { useSide, matchIndex, other, reportLink } from "../match/side.js";
import { matchResult, scoreLine } from "../player/result.js";
import LoadError from "../match/LoadError.jsx";
import { LineChart, Bars } from "../match/charts.jsx";
import { Stats, Stat } from "../components/Stat.jsx";
import { retrieve } from "../memory.js";
import Highlights from "../match/Highlights.jsx";
import RallyClip from "../match/RallyClip.jsx";
import Annotator from "../match/Annotator.jsx";
import CourtMap, { heatGrid } from "../components/CourtMap.jsx";
import { go, MatchNav } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { dataUrl } from "../matchdata.js";
import { scrollBehavior } from "../hooks.js";
import { tr, isZh } from "../lang.js";
import { shotName, reasonName, zoneName, errorKey, flagText } from "../player/terms.js";
import { JOINT, JOINT_QUERY, jointSide } from "../coaches/Briefing.jsx";
import { MissNote } from "../player/ui.jsx";

const TABS = [["flow", "Score flow"], ["points", "Points won & lost"], ["patterns", "Shot sequences"], ["rallies", "Rallies & highlights"], ["reel", "Highlight reel"],
  ["footwork", "Footwork & reads"], ["fatigue", "Fatigue"], ["compare", "Match comparison"]];
const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2);
const hashParam = (k) => new URLSearchParams(location.hash.split("?")[1] || "").get(k);
// how a rally ended, in the data's own words in English ("net", "out") and from the glossary in Chinese
const rsn = (k) => (isZh() ? reasonName(k) : k);
// a player's name as the page says it: "You" for the viewer's own side, the first name otherwise (full: the whole name)
const namer = (m, side, you) => (k, full) => (you && k === side ? tr("You") : full ? m.names[k] : m.names[k].split(" ")[0]);

export default function Match() {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState(() => hashParam("tab") || "flow");
  // voice commands and links (the demo gallery: ?tab=rallies&rally=N) can switch tabs while the page is open
  useEffect(() => {
    const on = () => { const t = hashParam("tab"); if (t) setTab(t); };
    addEventListener("hashchange", on); return () => removeEventListener("hashchange", on);
  }, []);
  // the page is written from the player's own side (match/side.js: ?p=A|B, their list of matches, the demo guest's
  // side); the per-player tabs can switch to the other player. ?i=: a match other than the file's first.
  const mi = matchIndex(), { side, you } = useSide(mi);
  const [picked, setWho] = useState(null), who = picked ?? side;
  const [err, setErr] = useState(null), [clip3d, setClip3d] = useState(null);
  const tabs = useRef(null);
  useEffect(() => {
    loadMatches().then(setD).catch(setErr);
    // the one rally with a 3D reconstruction, for the 3D links on the rally list
    loadSample().then((s) => setClip3d(s.rally?.strokes?.length ? s.rally.clip : null)).catch(() => {});
  }, []);
  if (err) return <div className="page match"><MatchNav page="match" /><LoadError err={err} to="match" /></div>;
  if (!d) return <div className="page"><p className="muted">{tr("Loading the match…")}</p></div>;
  // an ?i= that is not in the file: say so, and show the first match
  const rawI = hashParam("i"), badI = rawI != null && (!/^\d+$/.test(rawI) || !d.matches[mi]);
  const m = (badI ? null : d.matches[mi]) ?? d.matches[0], i = badI ? 0 : mi;
  // arrow keys move between tabs, as in any tab strip
  const key = (e) => {
    const k = TABS.findIndex(([t]) => t === tab), n = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === "Home" || e.key === "End" || n) {
      e.preventDefault();
      const j = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (k + n + TABS.length) % TABS.length;
      setTab(TABS[j][0]); tabs.current?.children[j]?.focus();
    }
  };
  const perPlayer = ["points", "patterns", "reel", "footwork", "fatigue"].includes(tab);
  const closeMenu = (e) => { e.currentTarget.closest("details").open = false; };
  return (
    <div className="page match">
      <MatchNav page="match" />
      <header className="report-head">
        <div>
          <span className="tag">{m.event}</span>
          <h1 className="h1">{m.names.A} <span className="vs">vs</span> {m.names.B}</h1>
        </div>
        <div className="cta-row">
          <button className="btn primary" onClick={() => go("live/replay")} title={tr("Watch this match as a broadcast replay, with the analysis on screen")}><Icon name="replay" size={18} />{tr("Replay")}</button>
          <details className="export-menu">
            <summary className="btn ghost"><Icon name="download" size={18} />{tr("Export")}</summary>
            <div className="menu-pop" role="menu">
              <button role="menuitem" onClick={(e) => { exportShots(m, "csv"); closeMenu(e); }}><span><b>{tr("Shots as CSV")}</b></span></button>
              <button role="menuitem" onClick={(e) => { exportShots(m, "json"); closeMenu(e); }}><span><b>{tr("Shots as JSON")}</b></span></button>
            </div>
          </details>
        </div>
      </header>
      {badI && <p className="notice" role="note">{tr("There is no match {n} in this file; showing the first match.", { n: rawI })}</p>}
      <Decided m={m} side={side} you={you} />
      <div className="tabs-wrap">
        <div className="tabs" role="tablist" aria-label={tr("Match analysis")} ref={tabs} onKeyDown={key}>
          {TABS.map(([k, l]) => <button key={k} id={"tab-" + k} role="tab" aria-selected={tab === k} aria-controls="match-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{tr(l)}</button>)}
        </div>
      </div>
      <div id="match-panel" role="tabpanel" aria-labelledby={"tab-" + tab}>
        {perPlayer && (
          <div className="match-tools">
            <div className="seg" role="radiogroup" aria-label={tr("Player")}>
              {["A", "B"].map((k) => <button key={k} role="radio" aria-checked={who === k} onClick={() => setWho(k)}>{m.names[k]}{you && k === side ? tr(" (you)") : ""}</button>)}
            </div>
          </div>
        )}
        {tab === "flow" && <Flow m={m} side={side} you={you} />}
        {tab === "points" && <Points m={m} p={who} />}
        {tab === "patterns" && <Patterns m={m} p={who} />}
        {tab === "rallies" && <Rallies m={m} i={i} side={side} you={you} clip3d={clip3d} />}
        {tab === "reel" && <Highlights m={m} p={who} />}
        {tab === "footwork" && <Footwork m={m} p={who} />}
        {tab === "fatigue" && <Fatigue m={m} p={who} />}
        {tab === "compare" && <Compare d={d} name={m.names[side]} />}
      </div>
    </div>
  );
}

// what decided the match, as tiles, from the player's own side: the result from the official score (each game's last
// rally code, player/result.js) and the same point labels as the tabs below
function Decided({ m, side, you }) {
  if (m.rallies.some((r) => r.reason === "not judged")) return null; // an automatic analysis without a court: no points judged
  const res = matchResult(m.rallies, side), o = other(side);
  const g = res.games.reduce((a, [x, y], k) => (res.done[k] ? [a[0] + (x > y), a[1] + (y > x)] : a), [0, 0]);
  const v = { name: m.names[side], opp: m.names[o], a: g[0], b: g[1] };
  const head = !res.final ? tr("Games {a}–{b}", v)
    : you ? tr(res.won ? "You beat {opp} {a}–{b}" : "You lost {a}–{b} to {opp}", v) : tr(res.won ? "{name} beat {opp} {a}–{b}" : "{name} lost {a}–{b} to {opp}", v);
  const s = pointStats(m, side), sum = (a) => a.reduce((x, [, n]) => x + n, 0);
  return (
    <section className="decided" aria-label={tr("What decided this match")}>
      <b>{head} <span className="mono decided-games">{scoreLine(res.games)}</span></b>
      <Stats label={m.names[side]}>
        <Stat v={s.won} l={tr("Won")} tone="good" />
        <Stat v={s.lost} l={tr("Lost")} tone="bad" />
        <Stat v={sum(s.oppErrors)} l={tr(you ? "Opp. errors" : "Opponent errors")} />
        <Stat v={sum(s.winners)} l={tr(you ? "Your winners" : "Own winners")} tone="good" />
        <Stat v={sum(s.errorReasons)} l={tr(you ? "Your errors" : "Own errors")} tone="bad" />
      </Stats>
      {/* won + lost is less than the games add up to when the video lacks points: the same footnote as the score flow */}
      {missingPoints(m) > 0 && <p className="pts-miss"><MissNote n={missingPoints(m)} /></p>}
    </section>
  );
}

// Score flow, one chart per game, from the player's side: the title is the official score (the last rally's code), and
// a game whose video has fewer rallies than that score says how many points are missing from the video.
function Flow({ m, side, you }) {
  const { runs } = scoreFlow(m), o = other(side), nm = namer(m, side, you);
  const COLOR = { A: "var(--near)", B: "var(--far)" };
  const at18 = (k) => pointStats(m, k).clutchWin;
  return (
    <section className="mgrid">
      {gameList(m).map((g) => {
        const [x, y] = sideScore([g.a, g.b], side), rs = g.rallies;
        return (
          <div key={g.set} className="panel">
            <h3 className="panel-h">{tr("Game {n}", { n: g.set })} · <span className="mono">{x}–{y}</span>
              {g.missing > 0 && <span className="flow-miss" title={tr("The official score has {n} more points than the rallies in the video (cut from the broadcast).", { n: g.missing })}>{tr(g.missing === 1 ? "Video is missing 1 point" : "Video is missing {n} points", { n: g.missing })}</span>}</h3>
            <LineChart n={rs.length} label={tr("Score difference in game {n}", { n: g.set })} zero={0} yFmt={(v) => (v > 0 ? "+" : "") + v.toFixed(0)} xTitle={tr("Rallies in this game, in order")}
              series={[{ label: "diff", color: "var(--accent)", values: rs.map((r) => { const [a, b] = sideScore(scoreAfter(r), side); return a - b; }), dots: true, dotColor: (i) => COLOR[rs[i].winner] ?? "var(--ink-3)", dotRing: (i) => rs[i].winner !== side }]} height={200} />
            <p className="chart-key"><span>{you ? tr("↑ You ahead") : tr("↑ {name} ahead", { name: nm(side) })}</span><span><i style={{ background: COLOR[side] }} />{you ? tr("Your point") : tr("Point {name}", { name: nm(side) })}</span><span><i className="ring" style={{ borderColor: COLOR[o] }} />{tr("Point {name}", { name: nm(o) })}</span></p>
          </div>
        );
      })}
      <div className="panel">
        <h3 className="panel-h">{tr("Momentum")}</h3>
        <Stats>
          <Stat v={runs[side]} l={you ? tr("Your longest run") : tr("{name} best run", { name: nm(side) })} tone={side === "A" ? "near" : "far"} /><Stat v={runs[o]} l={tr("{name} best run", { name: nm(o) })} tone={o === "A" ? "near" : "far"} />
          <Stat v={at18(side)} u="%" l={you ? tr("You won at 18+") : tr("{name} won at 18+", { name: nm(side) })} tone={side === "A" ? "near" : "far"} /><Stat v={at18(o)} u="%" l={tr("{name} won at 18+", { name: nm(o) })} tone={o === "A" ? "near" : "far"} />
        </Stats>
        <p className="muted flow-note">{tr("Run: points won in a row. 18+: the share of points won once either player had 18 or more.")}</p>
      </div>
    </section>
  );
}

function Points({ m, p }) {
  const s = pointStats(m, p), o = p === "A" ? "B" : "A";
  return (
    <section className="mgrid">
      <div className="panel span2">
        <Stats label={m.names[p]}>
          <Stat v={s.won} l={tr("Won")} tone="good" /><Stat v={s.lost} l={tr("Lost")} tone="bad" />
          <Stat v={s.winners.reduce((a, [, n]) => a + n, 0)} l={tr("Winners hit")} /><Stat v={s.errorReasons.reduce((a, [, n]) => a + n, 0)} l={tr("Own errors")} tone="bad" />
          <Stat v={s.oppErrors.reduce((a, [, n]) => a + n, 0)} l={tr("{name} errors", { name: m.names[o].split(" ")[0] })} />
          <Stat v={s.serveWin} u="%" l={tr("On serve")} /><Stat v={s.recvWin} u="%" l={tr("On receive")} />
        </Stats>
      </div>
      <div className="panel"><h3 className="panel-h">{tr("How points were won")}</h3>
        <Bars rows={[...s.winners.map(([k, v]) => ({ k: tr("{shot} winner", { shot: shotName(k) }), v, c: "var(--good)" })), ...s.oppErrors.map(([k, v]) => ({ k: tr("Opp. {reason}", { reason: rsn(k) }), v }))]} /></div>
      <div className="panel"><h3 className="panel-h">{tr("How points were lost")}</h3>
        <Bars rows={[...s.oppWinners.map(([k, v]) => ({ k: tr("Opp. {shot}", { shot: shotName(k) }), v, c: "var(--bad)" })), ...s.errors.slice(0, 6).map(([k, v]) => ({ k: isZh() ? errorKey(k) : k, v, c: "var(--bad-2)" }))]} /></div>
      <div className="panel span2"><h3 className="panel-h">{tr("Win rate by rally length")}</h3>
        <Bars rows={s.byLen.map((b) => ({ k: tr(b.b), v: b.w, note: tr("{n} rallies", { n: b.n }) }))} max={100} fmt={(v) => v + "%"} /></div>
    </section>
  );
}

function Patterns({ m, p }) {
  const t = patterns(m, p);
  const table = (rows, title) => (
    <div className="panel"><h3 className="panel-h">{title}</h3>
      <div className="tscroll"><table className="ptable"><thead><tr><th>{tr("Sequence")}</th><th className="r">{tr("Times")}</th><th className="r">{tr("Rally won")}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.k}><td>{shotName(r.k)}</td><td className="mono">{r.n}</td><td className={`mono ${r.w >= 60 ? "good" : r.w <= 40 ? "bad" : ""}`}>{r.w}%{r.w >= 60 ? " ▲" : r.w <= 40 ? " ▼" : ""}</td></tr>)}</tbody></table></div></div>
  );
  return (
    <section className="mgrid">
      {table(t.pairs, tr("Shot → reply"))}
      <div className="stack">
        {table(t.best, tr("Winning patterns"))}
        {table(t.worst, tr("Losing patterns"))}
      </div>
    </section>
  );
}

const FILTERS = { set: "Game", res: "Result", len: "Rally length", end: "How it ended" };

function Rallies({ m, i, side, you, clip3d }) {
  const [f, setF] = useState({ set: 0, res: "all", len: "all", end: "all" });
  const [cur, setCur] = useState(() => (m.rallies[+hashParam("rally")] ? +hashParam("rally") : 0));
  // a ?rally= that is not in this match: say so instead of opening another rally without a word
  const [badRally, setBad] = useState(() => { const k = hashParam("rally"); return k != null && !m.rallies[+k] ? k : null; });
  const [queue, setQueue] = useState(null);
  const [annot, setAnnot] = useState(false);
  useEffect(() => {
    const on = () => { const k = hashParam("rally"); if (k == null) return; if (m.rallies[+k]) { setQueue(null); setCur(+k); setBad(null); } else setBad(k); };
    addEventListener("hashchange", on); return () => removeEventListener("hashchange", on);
  }, [m]);
  const clip = useRef(null), stage = useRef(null);
  // opened at one rally (a playlist, a highlight): bring its video into view, so it plays under the thumb
  useEffect(() => {
    if (hashParam("rally") == null) return;
    const id = setTimeout(() => stage.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" }), 300);
    return () => clearTimeout(id);
  }, [cur]);
  const rs = m.rallies.filter((r) => (!f.set || r.set === f.set) && (f.res === "all" || (f.res === "won" ? r.winner === side : r.winner === other(side)))
    && (f.len === "all" || (f.len === "short" ? r.shots.length <= 4 : f.len === "long" ? r.shots.length >= 10 : r.shots.length > 4 && r.shots.length < 10))
    && (f.end === "all" || (f.end === "winner" ? r.reason === "winner" : r.reason !== "winner")));
  const r = m.rallies[cur];
  const next = () => { if (!queue) return; const q = queue.slice(1); setQueue(q.length ? q : null); if (q.length) setCur(q[0]); };
  const seg = (k, opts) => (
    <div className="seg" role="radiogroup" aria-label={tr(FILTERS[k])}>{opts.map(([v, l]) => <button key={l} role="radio" aria-checked={f[k] === v} onClick={() => setF({ ...f, [k]: v })}>{l}</button>)}</div>
  );
  const nm = namer(m, side, you), a = nm(side);
  const sc = (x) => sideScore(scoreAfter(x), side);
  const in3d = (x) => has3D(x, clip3d);
  return (
    <section className="rallies">
      {badRally != null && <p className="notice" role="note">{tr("There is no rally {n} in this match ({total} rallies); showing rally 1.", { n: badRally, total: m.rallies.length })}</p>}
      <div className="rfilters">
        {seg("set", [[0, tr("All games")], [1, tr("Game {n}", { n: 1 })], [2, tr("Game {n}", { n: 2 })], [3, tr("Game {n}", { n: 3 })]])}
        {seg("res", [["all", tr("All")], ["won", you ? tr("Points you won") : tr("{name} won", { name: a })], ["lost", you ? tr("Points you lost") : tr("{name} lost", { name: a })]])}
        {seg("len", [["all", tr("Any length")], ["short", "1–4"], ["mid", "5–9"], ["long", "10+"]])}
        {seg("end", [["all", tr("Any end")], ["winner", tr("Winners")], ["error", tr("Errors")]])}
        <button className="btn primary" disabled={!rs.length} onClick={() => { setQueue(rs.map((x) => x.i)); setCur(rs[0].i); }}>{tr("▶ Play reel ({n})", { n: rs.length })}</button>
      </div>
      <div className="rgrid">
        <div ref={stage} className="rstage">
          <RallyClip ref={clip} rally={r} names={m.names} side={side} onEnded={next} minimap>
            {annot && <Annotator clip={r.clip} videoRef={clip} onClose={() => setAnnot(false)} />}
          </RallyClip>
          <div className="rclip-actions">
            {queue && <span className="tag">{tr("Reel · {n} left", { n: queue.length })}</span>}
            {in3d(r) && <a className="btn ghost sm" href={reportLink(i, r.i, side)}>{tr("Open in 3D")}</a>}
            <button className="btn ghost sm" onClick={() => setAnnot(true)} disabled={annot}>{tr("✎ Annotate frame")}</button>
          </div>
        </div>
        <ol className="rlist">
          {rs.map((x) => (
            <li key={x.i} className={in3d(x) ? "has3d" : undefined}><button className={`${x.i === cur ? "on" : ""} ${x.winner === side ? "w" : "l"}`} aria-current={x.i === cur ? "true" : undefined} onClick={() => { setQueue(null); setCur(x.i); }}
              aria-label={tr(x.winner === side ? "Game {set}, {a}–{b}, won by {name}, {n} shots" : "Game {set}, {a}–{b}, lost by {name}, {n} shots", { set: x.set, a: sc(x)[0], b: sc(x)[1], name: nm(side, true), n: x.shots.length })}>
              <span className="wl" aria-hidden="true">{x.winner === side ? tr("W") : x.winner ? tr("L") : "?"}</span>
              <span className="mono">{tr("G{n}", { n: x.set })} · {sc(x)[0]}–{sc(x)[1]}</span>
              <b>{tr("{n} shots", { n: x.shots.length })}</b>
              <span>{x.reason === "winner" ? tr("{shot} winner", { shot: shotName(x.lastType) }) : tr("{shot} {reason}", { shot: shotName(x.lastType), reason: rsn(x.reason) })} · {nm(x.lastBy)}</span>
            </button>{in3d(x) && <a className="r3d" href={reportLink(i, x.i, side)} aria-label={tr("Open game {set}, rally {n} in 3D", { set: x.set, n: x.rally })}>3D</a>}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Footwork({ m, p }) {
  const fw = footwork(m, p);
  const reads = fw.reads.filter((r) => r.v > 3.5);
  return (
    <section className="mgrid">
      <div className="panel span2">
        <Stats label={m.names[p]}>
          <Stat v={(fw.totalMove / 1000).toFixed(2)} u="km" l={tr("Covered")} hero /><Stat v={f2(fw.perShot)} u="m" l={tr("Per shot")} />
          <Stat v={f2(fw.recovery)} u="m" l={tr("From base")} /><Stat v={f2(fw.reqSpeed)} u="m/s" l={tr("Speed needed")} />
          <Stat v={fw.stretched} u="%" l={tr("Over 3.5 m/s")} tone={fw.stretched > 20 ? "bad" : null} />
        </Stats>
      </div>
      <div className="panel">
        <h3 className="panel-h">{tr("Hardest to reach")}</h3>
        <div className="tscroll"><table className="ptable"><thead><tr><th>{tr("Opponent shot")}</th><th className="r">{tr("Time")}</th><th className="r">{tr("Distance")}</th><th className="r">{tr("Needed")}</th><th className="r">{tr("0.4 s early")}</th></tr></thead>
          <tbody>{fw.byType.map((r) => <tr key={r.t}><td>{shotName(r.t)}</td><td className="mono">{f2(r.dt)} s</td><td className="mono">{f2(r.d)} m</td>
            <td className={`mono ${r.v > 3 ? "bad" : ""}`}>{f2(r.v)} m/s</td><td className="mono good">{f2(r.vEarly)} m/s</td></tr>)}</tbody></table></div>
      </div>
      <div className="panel">
        <h3 className="panel-h">{tr("Stretched from")}</h3>
        <CourtMap half="near" label={tr("Stretched from")}
          heat={heatGrid(reads.map((r) => r.from), "near", .5)} heatColor="var(--heat-defence)" />
      </div>
      <Positions m={m} p={p} />
    </section>
  );
}
// where a player stands: every position at their own contacts (heat) or each one as a dot (scatter), on their own half
function Positions({ m, p }) {
  const [mode, setMode] = useState("heat");
  const pts = m.rallies.flatMap((r) => r.shots.filter((s) => s.p === p && s.pos).map((s) => onto(s.pos, "near")));
  return (
    <div className="panel span2">
      <h3 className="panel-h">{tr("Hit positions")} · {pts.length}</h3>
      <div className="seg" role="radiogroup" aria-label={tr("View")}>
        {[["heat", "Heat map"], ["scatter", "Scatter"]].map(([k, l]) => <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)}>{tr(l)}</button>)}
      </div>
      <div className="pos-map">
        <CourtMap half="near" label={tr("{name} contact positions", { name: m.names[p] })} heat={mode === "heat" ? heatGrid(pts, "near", .45) : null} heatColor="var(--near)"
          points={mode === "scatter" ? pts.map((xy) => ({ xy, c: "var(--near)", r: 2.6, o: .5 })) : []} />
      </div>
    </div>
  );
}

// every labelled shot as CSV (spreadsheet) or JSON, saved on this device (column names and values stay English: a data file)
function exportShots(m, fmt) {
  const rows = m.rallies.flatMap((r) => r.shots.map((s, k) => ({ game: r.set, rally: r.rally, score: `${r.score[0]}-${r.score[1]}`, shot: k + 1, time_s: s.t,
    player: m.names[s.p], type: s.type, land_x: s.land?.[0] ?? "", land_y: s.land?.[1] ?? "", pos_x: s.pos?.[0] ?? "", pos_y: s.pos?.[1] ?? "",
    opp_x: s.opp?.[0] ?? "", opp_y: s.opp?.[1] ?? "", rally_winner: m.names[r.winner], end: r.reason })));
  const body = fmt === "csv"
    ? [Object.keys(rows[0]).join(","), ...rows.map((r) => Object.values(r).map((v) => (/[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(","))].join("\n")
    : JSON.stringify({ match: `${m.names.A} vs ${m.names.B}`, event: m.event, units: "metres, full court 6.1 x 13.4, y from the far baseline", shots: rows }, null, 1);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: fmt === "csv" ? "text/csv" : "application/json" }));
  a.download = `shuttlecoach_shots.${fmt}`; a.click();
}

// knee bend at every hit of the replayed rally, from the pose skeleton (image-plane angles, one camera)
function PoseCheck({ pose, joint }) {
  const ev = pose.events.filter((e) => e.side === "near");
  const deep = ev.filter((e) => e.flex >= 90);
  const right = ev.filter((e) => e.leg === "right").length, left = ev.filter((e) => e.leg === "left").length;
  const sore = joint && jointSide(joint.m.text);
  const onSore = sore ? ev.filter((e) => e.leg === sore).length : 0;
  const bend = (e) => tr(e.leg === "right" ? "{shot} {deg}° R" : "{shot} {deg}° L", { shot: isZh() ? shotName(e.type) : e.type.toLowerCase(), deg: Math.round(e.flex) });
  return (
    <div className={`risk ${sore && onSore > ev.length / 2 ? "high" : "watch"}`}>
      <b>{tr("Pose check · replayed rally")}</b>
      <Stats>
        <Stat v={deep.length} l={tr("Past 90°")} tone={deep.length ? "bad" : null} />
        <Stat v={right} u={`/${ev.length}`} l={tr(sore === "right" ? "Right leg (sore)" : "Right leg")} tone={sore === "right" ? "bad" : null} />
        <Stat v={left} u={`/${ev.length}`} l={tr(sore === "left" ? "Left leg (sore)" : "Left leg")} tone={sore === "left" ? "bad" : null} />
      </Stats>
      <p className="pose-bends">{ev.map(bend).join(" · ")}</p>
      {sore && onSore > ev.length / 2 && <p>{tr("Shorter lunge step; load the other side in the gym.")}</p>}
    </div>
  );
}

// a status chip; on a phone only its symbol shows, the word stays for screen readers
const Verdict = ({ c, t }) => { const [sym, ...w] = t.split(" "); return <span className={`verdict ${c}`} title={t}>{sym}<span className="vw"> {w.join(" ")}</span></span>; };

function Fatigue({ m, p }) {
  const fa = fatigue(m, p), ld = load(m, p);
  const [pose, setPose] = useState(null);
  useEffect(() => { fetch(dataUrl("pose.json")).then((r) => (r.ok ? r.json() : null)).then(setPose).catch(() => {}); }, []);
  const joint = retrieve(JOINT_QUERY, 1).find((h) => JOINT.test(h.m.text));
  const marks = fa.series.map((x, i) => (i && x.set !== fa.series[i - 1].set ? { i, label: tr("Game {n}", { n: x.set }) } : null)).filter(Boolean);
  const change = (o, lowerIsBetter = true) => {
    const d = (o.late - o.early) / (o.early || 1) * 100;
    const bad = lowerIsBetter ? d > 5 : d < -5;
    return <span className={bad ? "bad" : Math.abs(d) <= 5 ? "" : "good"}>{d > 0 ? "+" : ""}{d.toFixed(0)}%</span>;
  };
  // the watch list: each knee-loading measure against the player's own baseline, with the same thresholds as Ren's flags
  const g1 = ld.bySet[0], gl = ld.bySet[ld.bySet.length - 1], per = (g, k) => g[k] / g.n;
  const LVL = { high: ["off", "▲ Warning"], watch: ["mod", "● Watch"], ok: ["ok", "✓ OK"] };
  const row = (k, a, b, fmt, warn, watch) => {
    const d = ((b - a) / (a || 1)) * 100, lvl = d > warn ? "high" : d > watch ? "watch" : "ok";
    return { k, a: fmt(a), b: fmt(b), d: `${d > 0 ? "+" : ""}${d.toFixed(0)}%`, lvl };
  };
  const heavy = ld.peak.filter((x) => x.load > ld.early * 2.2);
  const watchList = [
    row(tr("Load per rally"), ld.early, ld.late, f1, 15, 5),
    ...(g1 && gl && gl !== g1 ? [
      row(tr("Lunges per rally"), per(g1, "lunges"), per(gl, "lunges"), f2, 30, 10),
      row(tr("Sharp cuts per rally"), per(g1, "cuts"), per(gl, "cuts"), f2, 30, 10),
      row(tr("Metres per rally"), per(g1, "metres"), per(gl, "metres"), f1, 20, 8),
    ] : []),
    { k: tr("Very heavy rallies"), a: "–", b: String(heavy.length), d: "–", lvl: heavy.length ? "watch" : "ok" },
  ];
  // early → late: the late value is the number, the opening value and the change ride below it
  const tile = (o, u, l, lowerIsBetter, fmt = f2) => <Stat v={fmt(o.late)} u={u} l={l} sub={<>{tr("from {v}", { v: fmt(o.early) })} {change(o, lowerIsBetter)}</>} />;
  return (
    <section className="mgrid">
      <div className="panel span2">
        <h3 className="panel-h">{tr("Early vs late")}</h3>
        <Stats label={m.names[p]}>
          {tile(fa.rec, "m", tr("From base"))}
          {tile(fa.req, "m/s", tr("Speed needed"))}
          {tile(fa.tempo, "s", tr("Time between shots"), false)}
          <Stat v={pct(fa.err.late * 100, 100)} u="%" l={tr("Own-error rate")} sub={tr("from {v}", { v: pct(fa.err.early * 100, 100) + "%" })} />
        </Stats>
      </div>
      <div className="panel span2 riskwatch">
        <h3 className="panel-h">{tr("Injury-risk watch")}</h3>
        <div className="risk-grid">
          <div>
            <h4>{tr("Watch list")}</h4>
            <div className="tscroll"><table className="ptable watch-list"><thead><tr><th>{tr("Measure")}</th><th className="r">{tr("Start")}</th><th className="r">{tr("Late")}</th><th className="r">{tr("Change")}</th><th>{tr("Status")}</th></tr></thead>
              <tbody>{watchList.map((w) => <tr key={w.k}><td>{w.k}</td><td className="mono">{w.a}</td><td className="mono">{w.b}</td><td className="mono">{w.d}</td><td><Verdict c={LVL[w.lvl][0]} t={tr(LVL[w.lvl][1])} /></td></tr>)}</tbody></table></div>
            <h4>{tr("Per rally, by game")}</h4>
            <div className="tscroll"><table className="ptable"><thead><tr><th>{tr("Game")}</th><th className="r">{tr("Metres")}</th><th className="r">{tr("Lunges")}</th><th className="r">{tr("Sharp cuts")}</th></tr></thead>
              <tbody>{ld.bySet.map((g) => <tr key={g.s}><td>{tr("Game {n}", { n: g.s })}</td><td className="mono">{f1(g.metres / g.n)}</td><td className="mono">{f2(g.lunges / g.n)}</td><td className="mono">{f2(g.cuts / g.n)}</td></tr>)}</tbody></table></div>
            <h4>{tr("Movement load")}</h4>
            <LineChart n={ld.series.length} marks={marks} xTitle={tr("Rallies in the match, in order")} label={tr("Movement load")} series={[{ label: "load", color: "var(--far)", values: ld.roll }]} yFmt={f1} />
          </div>
          <div className="risk-feed">
            {joint && <div className="risk mem"><b>{tr("Memory")}</b><p>“{joint.m.text}”</p></div>}
            {ld.flags.map((f, k) => <div key={k} className={`risk ${f.lvl}`}><b>{tr(f.lvl === "high" ? "▲ Warning" : "● Watch")}</b><p>{flagText(f.t)}</p></div>)}
            {!ld.flags.length && <div className="risk ok"><b>{tr("✓ No warning")}</b></div>}
            {pose && p === "A" && <PoseCheck pose={pose} joint={joint} />}
          </div>
        </div>
      </div>
      <div className="panel"><h3 className="panel-h">{tr("From base (m)")}</h3>
        <LineChart n={fa.series.length} marks={marks} xTitle={tr("Rallies in the match, in order")} label={tr("Recovery distance")} series={[{ label: "rec", color: "var(--near)", values: fa.rollRec }]} yFmt={f2} /></div>
      <div className="panel"><h3 className="panel-h">{tr("Speed needed (m/s)")}</h3>
        <LineChart n={fa.series.length} marks={marks} xTitle={tr("Rallies in the match, in order")} label={tr("Required speed")} series={[{ label: "req", color: "var(--far)", values: fa.rollReq }]} yFmt={f2} /></div>
      <div className="panel"><h3 className="panel-h">{tr("Own-error rate")}</h3>
        <LineChart n={fa.series.length} marks={marks} xTitle={tr("Rallies in the match, in order")} label={tr("Error rate")} series={[{ label: "err", color: "var(--bad)", values: fa.rollErr.map((v) => v * 100) }]} yFmt={(v) => v.toFixed(0) + "%"} yMin={0} /></div>
      <div className="panel"><h3 className="panel-h">{tr("Time between shots (s)")}</h3>
        <LineChart n={fa.series.length} marks={marks} xTitle={tr("Rallies in the match, in order")} label={tr("Tempo")} series={[{ label: "tempo", color: "var(--accent)", values: fa.rollTempo }]} yFmt={f2} /></div>
      <div className="panel span2"><h3 className="panel-h">{tr("By game")}</h3>
        <div className="tscroll"><table className="ptable"><thead><tr><th>{tr("Game")}</th><th className="r">{tr("From base (m)")}</th><th className="r">{tr("Speed needed (m/s)")}</th><th className="r">{tr("Own errors")}</th><th className="r">{tr("Tempo (s)")}</th><th className="r">{tr("Shots")}</th></tr></thead>
          <tbody>{fa.bySet.map((s) => <tr key={s.s}><td>{tr("Game {n}", { n: s.s })}</td><td className="mono">{f2(s.rec)}</td><td className="mono">{f2(s.req)}</td><td className="mono">{s.err}%</td><td className="mono">{f2(s.tempo)}</td><td className="mono">{f1(s.shots)}</td></tr>)}</tbody></table></div></div>
    </section>
  );
}

// the player's matches in this file side by side (the player of the page: their own side)
function Compare({ d, name }) {
  const cols = d.matches.filter((m) => sideOf(m, name)).map((m) => ({ m, p: sideOf(m, name), opp: m.names[sideOf(m, name) === "A" ? "B" : "A"] })).map((c) => ({ ...c, pr: profile(c.m, c.p) }));
  const rows = [["Points won", (x) => `${x.winPct}%`], ["Winners hit", (x) => x.winners], ["Own errors", (x) => x.errors], ["Smash share", (x) => `${x.smashShare}%`],
    ["Attacking shots", (x) => `${x.attackShare}%`], ["Shots per rally", (x) => f1(x.avgRally)], ["Speed needed to reach", (x) => `${f2(x.reqSpeed)} m/s`],
    ["Distance from base", (x) => `${f2(x.recovery)} m`], ["Short serves", (x) => `${x.serveShort}%`], ["Top target", (x) => zoneName(x.targets[0]?.[0]) ?? "–"], ["Weakest zone", (x) => zoneName(x.weak[0]?.[0]) ?? "–"]];
  return (
    <section className="mgrid">
      <div className="panel span2" style={{ maxWidth: 820 }}>
        <h3 className="panel-h">{tr("{n} matches", { n: cols.length })}</h3>
        <div className="tscroll"><table className="ptable cmp"><thead><tr><th />{cols.map((c) => <th key={c.m.video}>{c.m.event}<br /><span className="muted">{tr("vs {name}", { name: c.opp.split(" ")[0] })}</span></th>)}</tr></thead>
          <tbody>{rows.map(([l, fn]) => <tr key={l}><td>{tr(l)}</td>{cols.map((c) => <td key={c.m.video} className="mono">{fn(c.pr)}</td>)}</tr>)}</tbody></table></div>
      </div>
      {cols.map((c) => (
        <div key={c.m.video} className="panel">
          <span className="tag">{c.m.event}</span>
          <h3 className="panel-h">{tr("Landing heat")}</h3>
          <CourtMap half="far" heat={heatGrid(c.pr.land.map((x) => x.xy), "far", .55)} heatColor="var(--heat-attack)" label={tr("Landing heat")} />
        </div>
      ))}
    </section>
  );
}
