import { useEffect, useMemo, useRef, useState } from "react";
import { COACHES, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import { tactics, shotQuality, zoneOf } from "../coaches/analysis.js";
import { REGIONS, findings, score, regionName } from "../components/BodyMap.jsx";
import { loadMatches, pointStats, footwork, fatigue, patterns, scoreAfter, sideScore } from "../match/analytics.js";
import { memory, retrieve } from "../memory.js";
import RallyClip from "../match/RallyClip.jsx";
import { agentNotify, agentRoundTable } from "../agent.js";
import { prefersReducedMotion, scrollBehavior } from "../hooks.js";
import Icon from "../components/Icon.jsx";
import { useMe, saveWeek } from "../player/me.js";
import { useLang, pick } from "../i18n.js";
import { tr, isZh } from "../lang.js";
import { shotName } from "../player/terms.js";
import { shotLc, zoneT, listT, noteT, JOINT, JOINT_QUERY } from "../coaches/Briefing.jsx";
import { insightsFor, hitterOf } from "../data.js";
import { useSide, matchIndex, other } from "../match/side.js";
import LoadError from "../match/LoadError.jsx";
import { useAccount } from "../account.js";
import LiveBar from "../roundtable/LiveBar.jsx";

// Round table: the four coach agents and the head coach discuss the match on the local LLM (agent gateway), resolve
// conflicts against the player's memory, and agree a training plan with a weekly schedule. This page computes every
// fact from the analyses and sends them with the memory; each agent speaks from its own facts, the verifier checks
// every number, and the head coach's verdicts shape the ruling table. That takes 15–30 s, so the page opens at once on
// the prepared meeting (buildMeeting below: the same facts, written by code) while the live one runs; the source line
// (roundtable/LiveBar.jsx) labels it, counts the seconds and brings the live meeting in when it arrives. Without the
// gateway the prepared meeting stays, with one short "Coaches unavailable" and a button to meet again.
const HEAD = { id: "head", name: "Head Coach", role: "Chair", kicker: "Chair", role_zh: "主席", kicker_zh: "主席", color: "#C3CACD",
  look: { skin: "#E9BE9A", hair: "#C9CED8", hairStyle: "swept", shirt: "#1F4A3D", prop: "glasses" } };
const C = Object.fromEntries([...COACHES, HEAD].map((c) => [c.id, c]));
const f2 = (v) => v.toFixed(2);

// Evidence: a rally reference with game, score, shot number and the time in its video clip.
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
// The score is the one after the rally (its code), the player's own first (me: their side).
const ref = (me) => (r, k = r.shots.length - 1) => { const [a, b] = sideScore(scoreAfter(r), me); return { r, t: r.shots[k]?.t ?? 0, label: tr("G{set} {a}–{b} · #{k} · {t}", { set: r.set, a, b, k: k + 1, t: clock(r.shots[k]?.t ?? 0) }) }; };
// Verifier: every figure an agent says is recomputed by a second, independent pass over the raw shot labels.
const verify = (checks) => checks.map(([label, said, again]) => ({ label, said, again, ok: Math.abs(said - again) <= Math.max(0.011, Math.abs(said) * 0.005) }));
const flip = (xy) => (xy[1] < 6.7 ? [6.1 - xy[0], 13.4 - xy[1]] : xy);

// me: the player's side (A or B); the meeting is about that player, the other side is the opponent
function buildMeeting(data, m, me) {
  const op = other(me), ref_ = ref(me);
  const t = tactics(data.outcomes, me);
  const q = shotQuality(data.rally).filter((x) => x.s.hitter === hitterOf(me) && x.score != null).sort((a, b) => a.score - b.score);
  const sc = score(findings(insightsFor(data, me), data.rally, hitterOf(me)));
  const muscles = Object.keys(REGIONS).sort((a, b) => sc[b].v - sc[a].v).slice(0, 3);
  const ps = pointStats(m, me), fw = footwork(m, me), fa = fatigue(m, me), pt = patterns(m, me);
  const net = ps.errorReasons.find(([k]) => k === "net")?.[1] ?? 0;
  const errAll = ps.errorReasons.reduce((a, [, n]) => a + n, 0);
  const longNet = m.rallies.filter((r) => r.winner !== me && r.reason === "net" && r.lastBy === me && r.shots.length >= 10).length;
  const hard = fw.byType[0];
  const mem = { joint: retrieve(JOINT_QUERY, 1)[0], routine: retrieve("trains week minutes gym routine", 1)[0], goal: retrieve("goal season", 1)[0] };
  const knee = mem.joint && JOINT.test(mem.joint.m.text);
  const declining = fa.rec.late > fa.rec.early * 1.05 || fa.err.late > fa.err.early * 1.15;
  const opp = m.names[op], player = m.names[me];

  // second pass over the raw labels, for the verifier and the evidence chips
  const beatenR = m.rallies.filter((r) => r.winner === op && r.reason === "winner" && r.lastBy === op);
  const weakR = beatenR.filter((r) => { const l = r.shots[r.shots.length - 1].land; return l && zoneOf(flip(l), "near") === t.weak[0][0]; });
  const netR = m.rallies.filter((r) => r.winner === op && r.reason === "net");
  const errR = m.rallies.filter((r) => r.winner === op && r.reason !== "winner");
  const hardReads = [];
  m.rallies.forEach((r) => r.shots.forEach((x, i) => {
    const y = r.shots[i + 1];
    if (x.p === op && x.type === hard.t && x.opp && y && y.p === me && y.pos && y.t - x.t > 0.15) hardReads.push({ r, i: i + 1, v: Math.hypot(y.pos[0] - x.opp[0], y.pos[1] - x.opp[1]) / (y.t - x.t) });
  }));
  const hardV = hardReads.reduce((a, x) => a + x.v, 0) / Math.max(1, hardReads.length);
  const hardStretch = Math.round((100 * hardReads.filter((x) => x.v > 3.5).length) / Math.max(1, hardReads.length));
  const longNetR = netR.filter((r) => r.shots.length >= 10);

  const memEv = (x) => (x ? [{ mem: x.m.text, label: tr(`Memory · ${x.m.kind}`) }] : []);
  // display text in the interface language (English: the old wording); the briefs and stakes sent to the gateway stay English
  const zh = isZh(), sp = zh ? "" : " ";
  const weakZ = zoneT(t.weak[0][0]), hardT = shotLc(hard.t), regionT = (r) => (zh ? regionName(r) : REGIONS[r].name.toLowerCase());
  const talk = [
    ["head", tr("Round table on {event}. One priority each, backed by the numbers, then we agree the week.", { event: data.event }) + (mem.goal ? sp + tr("The player's stated goal: “{text}”", { text: mem.goal.m.text }) : ""), { ev: memEv(mem.goal) }],
    ["tactics", tr("My priority is defence in the {zone}: {n} of the {conceded} winners {opp} hit landed there. I want two defence blocks this week, feeding smashes and rushes into that corner.", { zone: weakZ, n: t.weak[0][1], conceded: t.conceded, opp }),
      { ev: weakR.map((r) => ref_(r)), checks: verify([[tr("winners into the {zone}", { zone: weakZ }), t.weak[0][1], weakR.length], [tr("winners conceded"), t.conceded, beatenR.length]]) }],
    ["technique", tr("Mine is margin over the net: {net} of the {all} own errors went into the net. In the replayed rally the weakest stroke was the {type} (grade {grade}: {note}).", { net, all: errAll, type: shotLc(q[0].s.type), grade: q[0].grade, note: noteT(q[0].note) }),
      { ev: netR.map((r) => ref_(r)), checks: verify([[tr("net errors"), net, netR.length], [tr("own errors"), errAll, errR.length]]) }],
    ["fitness", tr("Legs and first step: {list} carry the most load.", { list: listT(muscles.map(regionT)) }) + (knee ? sp + tr("But memory says “{text}”, so no jump landings this week.", { text: mem.joint.m.text }) : ""), { ev: memEv(mem.joint) }],
    ["analyst", tr("Footwork data backs Lin: against the {type} {player} needs {v} m/s and is stretched {p}% of the time.", { type: hardT, player, v: f2(hard.v), p: hard.stretched }) + sp + (declining ? tr("Recovery gets worse late in the match, so fitness matters.") : tr("Recovery does not get worse late in the match, so this is about reading, not fatigue.")),
      { ev: hardReads.filter((x) => x.v > 3.5).map((x) => ref_(x.r, x.i)), checks: verify([[tr("m/s against the {type}", { type: hardT }), +f2(hard.v), +f2(hardV)], [tr("% stretched"), hard.stretched, hardStretch]]) }],
    ...(knee ? [["fitness", tr("Lin, smash-defence blocks usually mean split-step jumps. With that knee I'd cap them at 70% pace from a lower base, no jumping."), { ev: memEv(mem.joint), conflict: ["fitness", "tactics"] }],
      ["tactics", tr("Agreed. Half-court defence, fed at 70%, low base, and we judge it by recovery to base rather than intensity."), { resolve: true }]] : []),
    ["technique", tr("Data, are the net errors a late-rally problem?"), {}],
    ["analyst", tr("Partly: {long} of the {net} net errors came in rallies of 10 or more shots. Worst three-shot pattern: {pattern} ({w}% won).", { long: longNet, net, pattern: zh ? shotName(pt.worst[0]?.k) : pt.worst[0]?.k, w: pt.worst[0]?.w }),
      { ev: longNetR.map((r) => ref_(r)), checks: verify([[tr("net errors in 10+ shot rallies"), longNet, longNetR.length], [tr("net errors"), net, netR.length]]) }],
    ["head", tr("Ruling. Health limits from memory are hard constraints; inside them I rank every request by the points it cost us in this match.") + sp + (knee ? tr("Lin's blocks stay at 70% with no jumps; Ren's plyometrics wait until the knee settles.") : tr("No request breaks a health limit, so all four stand.")) + sp + tr("Four goals, one owner each. Building the week now."), { resolve: true, ruling: true }],
  ];

  // the head coach's arbitration: memory constraints first, then points at stake in this match
  // (ask / unit go to the gateway as the stakes, in English; askT / unitT / checkT / verdictT are shown)
  const lostTo = (fn) => m.rallies.filter((r) => r.winner !== me && fn(r)).length;
  const ruling = [
    { owner: "tactics", ask: `Smash-defence blocks into the ${t.weak[0][0]}`, stake: t.weak[0][1], unit: "winners conceded",
      askT: tr("Smash defence: {zone}", { zone: weakZ }), unitT: tr("winners conceded"),
      check: knee ? "Knee: no jumps" : "No conflict", verdict: knee ? "Modified: 70%, low base" : "Kept", tone: knee ? "mod" : "ok" },
    { owner: "technique", ask: "Net-margin work on net shots and lifts", stake: net, unit: "own net errors", askT: tr("Net margin"), unitT: tr("net errors"), check: "No conflict", verdict: "Kept", tone: "ok" },
    { owner: "analyst", ask: `Read-and-react against the ${hard.t.toLowerCase()}`, stake: lostTo((r) => r.lastBy === op && r.lastType === hard.t), unit: `points ended by a ${hard.t.toLowerCase()}`,
      askT: tr("Read the {type}", { type: hardT }), unitT: tr("lost to the {type}", { type: hardT }), check: "No conflict", verdict: "Kept", tone: "ok" },
    { owner: "fitness", ask: knee ? "Plyometric jump training" : `Leg power: ${REGIONS[muscles[0]].name.toLowerCase()}`, stake: lostTo((r) => r.shots.length >= 15), unit: "lost in 15+ shots",
      askT: knee ? tr("Plyometric jump training") : tr("Leg power: {muscle}", { muscle: regionT(muscles[0]) }), unitT: tr("lost in 15+ shots"),
      check: knee ? "Blocked: knee" : "No conflict", verdict: knee ? "Deferred: isometrics" : "Kept", tone: knee ? "off" : "ok" },
  ].map((x) => ({ ...x, checkT: tr(x.check), verdictT: tr(x.verdict) })).sort((a, b) => b.stake - a.stake);

  // goals and the week are shown, saved and sent in the interface language
  const goals = [
    { owner: "tactics", text: tr("{zone}: ≤ {n} winners", { n: Math.max(2, Math.round(t.weak[0][1] / 2)), zone: weakZ }), now: tr("{n} now", { n: t.weak[0][1] }) },
    { owner: "technique", text: tr("Net errors ≤ {n}", { n: Math.max(4, Math.round(net * 0.6)) }), now: tr("{n} now", { n: net }) },
    { owner: "analyst", text: tr("Stretched shots < {p}%", { p: Math.max(5, fw.stretched - 4) }), now: tr("{n} now", { n: `${fw.stretched}%` }) },
    { owner: "fitness", text: knee ? tr("Legs, no jump landings") : tr("{muscle} strength 2× this week", { muscle: regionT(muscles[0]) }), now: knee ? tr("knee sore") : tr("baseline") },
  ];

  const days = [
    { d: "Mon", kind: "court", min: 90, blocks: [["tactics", 30, tr("Half-court defence into the {zone}", { zone: weakZ }) + (knee ? tr(", 70% pace, low base") : "")], ["technique", 25, tr("Net kill and lift, 30 cm margin")], ["analyst", 20, tr("Read-and-react vs {type}", { type: hardT })], ["fitness", 15, tr("Cool-down, calf and quad mobility")]] },
    { d: "Tue", kind: "gym", min: 45, blocks: [["fitness", 45, knee ? tr("Tempo split squats, isometric calf holds, hip thrusts, wrist work") : tr("Split squat jumps, calf raises, hip thrusts, wrist work")]] },
    { d: "Wed", kind: "rest", min: 20, blocks: [["fitness", 20, tr("Mobility and easy bike")]] },
    { d: "Thu", kind: "court", min: 90, blocks: [["analyst", 25, tr("Pattern drill: break {pattern}", { pattern: pt.worst[0]?.k ? (zh ? shotName(pt.worst[0].k) : pt.worst[0].k) : tr("the losing pattern") })], ["tactics", 30, tr("Deep lift to backhand corner")], ["technique", 25, tr("Smash and clear from a high contact")], ["fitness", 10, tr("Cool-down")]] },
    { d: "Fri", kind: "rest", min: 0, blocks: [] },
    { d: "Sat", kind: "match", min: 60, blocks: [["analyst", 60, tr("Recorded practice match")]] },
    { d: "Sun", kind: "rest", min: 20, blocks: [["fitness", 20, tr("Recovery walk and stretching")]] },
  ];
  // what each coach agent may say on the local model: its own facts, and the request it argues for
  const briefs = {
    tactics: { facts: [`${t.weak[0][1]} of the ${t.conceded} winners ${opp} hit landed in the ${t.weak[0][0]}`], ask: `two smash-defence blocks into the ${t.weak[0][0]}, with split-steps and fast lunges` },
    technique: { facts: [`${net} of the ${errAll} own errors went into the net`, `the weakest stroke in the replayed rally was the ${q[0].s.type.toLowerCase()}, grade ${q[0].grade}`], ask: "net kill and net lift aiming for a 30 cm margin over the tape" },
    fitness: { facts: [`the muscles that carry the most load are the ${muscles.map((r) => REGIONS[r].name.toLowerCase()).join(", ")}`], ask: knee ? "low-load leg strength: isometric holds and tempo split squats" : "leg power for the first step" },
    analyst: { facts: [`against the ${hard.t.toLowerCase()} ${player} needs ${f2(hard.v)} m/s and is stretched ${hard.stretched}% of the time`, `${longNet} of the ${net} net errors came in rallies of 10 or more shots`,
      `recovery ${declining ? "gets worse" : "does not get worse"} late in the match`], ask: `read-and-react against the ${hard.t.toLowerCase()}: the coach feeds it, first step on contact` },
  };
  const memTexts = [mem.goal, mem.joint, mem.routine].filter(Boolean).map((x) => x.m.text);
  return { talk, goals, days, mem, ruling, briefs, memTexts, player, opp, side: me };
}

// the meeting written live by the agents: their words, with this page's evidence and checks attached to each coach
function liveMeeting(meet, r) {
  const first = Object.fromEntries(meet.talk.filter(([, , mt]) => mt.checks || mt.ev).reverse().map(([id, , mt]) => [id, mt]));
  const memEv = meet.mem.joint ? [{ mem: meet.mem.joint.m.text, label: tr("Memory · injury") }] : [];
  const talk = r.talk.map(([id, text, mt]) => [id, text, { ...mt, ...(mt.coach ? { ev: first[id]?.ev, checks: first[id]?.checks } : {}), ...(mt.conflict ? { ev: memEv } : {}) }]);
  const challenged = r.talk.find(([, , mt]) => mt.conflict)?.[2].conflict[1];
  const tone = { kept: "ok", modified: "mod", deferred: "off" };
  const ruling = meet.ruling.map((x) => {
    const v = r.verdicts?.[x.owner]; if (!v) return x;
    const word = `${v.verdict[0].toUpperCase()}${v.verdict.slice(1)}`, sep = isZh() ? "：" : ": ";
    const check = challenged === x.owner ? "Challenged: health" : x.check;
    return { ...x, verdict: `${word}${v.note ? `: ${v.note}` : ""}`, verdictT: `${tr(word)}${v.note ? sep + v.note : ""}`, tone: tone[v.verdict] ?? x.tone,
      check, checkT: tr(check) };
  });
  // the facts sheet ([F#]) and the reference documents ([D#]) the coaches cite, for the chips in their words
  const refs = { ...Object.fromEntries((r.facts ?? []).map((f) => [f.id, { kind: "fact", text: f.text }])),
    ...Object.fromEntries((r.documents ?? []).map((d) => [d.id, { kind: "doc", text: d.title ? `${d.title}${d.source ? ` · ${d.source}` : ""}` : d.text, url: d.url }])) };
  // the gateway names the player and titles the plan in the request's language ("未來 7 天 · WANG Po Wei")
  return { ...meet, talk, ruling, refs, player: r.player || meet.player, title: r.title || null, live: true, verified: r.talk.filter(([, , mt]) => mt.verified).length };
}

const SEATS = ["tactics", "technique", "fitness", "analyst", "head"];
const seatXY = (id) => { const a = -Math.PI / 2 + (SEATS.indexOf(id) * 2 * Math.PI) / SEATS.length; return [50 + 41 * Math.cos(a), 50 + 41 * Math.sin(a)]; };

function Evidence({ meta, onPeek }) {
  const [all, setAll] = useState(false);
  if (!meta?.ev?.length && !meta?.checks?.length) return null;
  const ok = meta.checks?.every((c) => c.ok);
  const ev = meta.ev ?? [], shown = all ? ev : ev.slice(0, 4);
  return (
    <div className="rt-ev">
      {meta.checks?.length > 0 && (
        <span className={`rt-verify ${ok ? "ok" : "bad"}`} title={meta.checks.map((c) => tr("{label}: said {said}, recomputed {again}", { label: c.label, said: c.said, again: c.again })).join("\n")}>
          {ok ? "✓" : "⚠"} {ok ? tr("{n} checked", { n: meta.checks.length }) : tr("Mismatch")}
        </span>
      )}
      {shown.map((e, k) => e.mem
        ? <span key={k} className="rt-chip mem" title={e.mem}>{e.label}</span>
        : <button key={k} className="rt-chip" onClick={() => onPeek(e)} title={tr("Play this moment")}>{"▶"} {e.label}</button>)}
      {ev.length > 4 && <button className="rt-chip more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? tr("Show fewer") : tr("+{n} more", { n: ev.length - 4 })}</button>}
    </div>
  );
}

// A coach's words with its citations: [F3] (a fact from this page's facts sheet) and [D1] (a reference document) become
// small chips instead of raw brackets. A chip shows what it cites: a document with a link opens it; a fact (or a
// document without one) shows its text under the message. Without the sheet (the prepared meeting) the text is as is.
const CITE = /\[((?:[FD]\d+)(?:\s*[,，、]\s*[FD]\d+)*)\]/g;
function Said({ text, refs }) {
  const [open, setOpen] = useState(null);
  if (!refs || typeof text !== "string" || !text.match(CITE)) return <p>{text}</p>;
  const parts = text.split(CITE); // odd indexes are the ids inside one pair of brackets
  const chip = (id, k) => {
    const ref = refs[id], label = ref ? (ref.kind === "doc" ? tr("Reference {id}: {text}", { id, text: ref.text }) : tr("Fact {id}: {text}", { id, text: ref.text })) : id;
    return ref?.url
      ? <a key={k} className="rt-cite doc" href={ref.url} target="_blank" rel="noopener noreferrer" title={label} aria-label={label}>{id}</a>
      : <button key={k} type="button" className={`rt-cite ${id[0] === "D" ? "doc" : "fact"}`} title={label} aria-label={label} aria-expanded={open === id} disabled={!ref} onClick={() => setOpen(open === id ? null : id)}>{id}</button>;
  };
  return (
    <>
      <p>{parts.map((x, k) => (k % 2 ? x.split(/\s*[,，、]\s*/).map((id) => chip(id, `${k}-${id}`)) : x.replace(/\s+$/, k + 1 < parts.length ? " " : "")))}</p>
      {open && refs[open] && <p className="rt-cite-note"><b>{open}</b> {refs[open].text}</p>}
    </>
  );
}

function Peek({ e, names, side, onClose }) {
  const clip = useRef(null), box = useRef(null);
  useEffect(() => {
    const v = clip.current?.video; if (!v) return;
    const go = () => { v.currentTime = Math.max(0, e.t - 2); v.play().catch(() => {}); };
    v.readyState >= 1 ? go() : v.addEventListener("loadedmetadata", go, { once: true });
  }, [e]);
  // a modal: focus moves in, Tab stays inside, Escape closes, focus returns to the chip that opened it
  useEffect(() => {
    const back = document.activeElement;
    box.current?.querySelector("button")?.focus();
    const key = (k) => {
      if (k.key === "Escape") onClose();
      if (k.key !== "Tab") return;
      const f = [...box.current.querySelectorAll("button, video, [tabindex]:not([tabindex='-1'])")];
      if (!f.length) return;
      if (k.shiftKey && document.activeElement === f[0]) { k.preventDefault(); f[f.length - 1].focus(); }
      else if (!k.shiftKey && document.activeElement === f[f.length - 1]) { k.preventDefault(); f[0].focus(); }
    };
    addEventListener("keydown", key);
    return () => { removeEventListener("keydown", key); back?.focus?.(); };
  }, []);
  return (
    <div className="rt-peek" onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={tr("Evidence clip, {label}", { label: e.label })} onClick={(x) => x.stopPropagation()}>
        <header><b>{tr("Evidence · {label}", { label: e.label })}</b><button className="btn ghost sm" onClick={onClose}>{tr("Close")}</button></header>
        <RallyClip ref={clip} rally={e.r} names={names} side={side} autoPlay minimap />
      </div>
    </div>
  );
}


export default function RoundTable({ data }) {
  const [m, setM] = useState(null), [err, setErr] = useState(null);
  // sending the plan to every linked Telegram player is a coach's (admin's) action: the gateway refuses it otherwise
  const { user } = useAccount(), admin = user?.admin === true;
  // the meeting is about the player's own side (match/side.js: the link, their matches, the demo guest's side)
  const mi = matchIndex(), { side: mySide } = useSide(mi);
  const [peek, setPeek] = useState(null);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion()); // with reduced motion the transcript appears at once
  const [saved, setSaved] = useState(false);
  const [sent, setSent] = useState("");
  const me = useMe(), l = useLang(), [week, setWeek] = useState(""); // the plan as the player's week on their home page
  const box = useRef(null);
  useEffect(() => { loadMatches().then((d) => setM(d.matches[mi] ?? d.matches[0])).catch(setErr); }, []);
  const base = useMemo(() => (data && m ? buildMeeting(data, m, mySide) : null), [data, m, mySide]);
  // The prepared meeting (base) plays at once; meanwhile the coach agents hold the live one on the local model. run is
  // the latest live run ({ state: asking | done | failed, t0, ms }); view says which meeting is on screen.
  const [live, setLive] = useState(null), [view, setView] = useState("prepared"), [tries, setTries] = useState(0);
  const [run, setRun] = useState(() => ({ state: "asking", t0: Date.now() }));
  // A live meeting that arrives while the visitor has not touched the page (no tap, key, wheel or touch since it opened)
  // takes the prepared one's place at once and plays from the start; after any of those it waits behind "See the live
  // meeting", so nothing changes under someone reading. A run the visitor asked for ("Meet again") always comes in.
  const untouched = useRef(true);
  useEffect(() => {
    const touch = () => { untouched.current = false; }, kinds = ["pointerdown", "keydown", "wheel", "touchstart"];
    kinds.forEach((k) => addEventListener(k, touch, { capture: true, passive: true }));
    return () => kinds.forEach((k) => removeEventListener(k, touch, { capture: true }));
  }, []);
  const showLive = () => { setView("live"); setShown(0); setSaved(false); setWeek(""); setPlaying(!prefersReducedMotion()); };
  const meetAgain = () => setTries((n) => n + 1);
  useEffect(() => {
    if (!base) return;
    let gone = false;
    const t0 = Date.now(), asked = tries > 0;
    setRun({ state: "asking", t0 });
    // after 60 s the prepared meeting stays and the line says the coaches are unavailable; a late answer still comes in
    const timer = setTimeout(() => { if (!gone) setRun((x) => (x.state === "asking" ? { state: "failed" } : x)); }, 60000);
    agentRoundTable({ event: data.event, player: base.player, side: base.side, opponent: base.opp, memory: base.memTexts, briefs: base.briefs, stakes: base.ruling.map(({ owner, ask, stake, unit }) => ({ owner, ask, stake, unit })) })
      .then((r) => {
        if (gone) return;
        const ms = Date.now() - t0;
        setLive({ ...liveMeeting(base, r), ms }); setRun({ state: "done", ms });
        if (asked || untouched.current) showLive();
      })
      .catch(() => { if (!gone) setRun({ state: "failed" }); })
      .finally(() => clearTimeout(timer));
    return () => { gone = true; clearTimeout(timer); };
  }, [base, tries]);
  const meet = view === "live" && live ? live : base;
  // the plan saved as the player's week is the live meeting's once it is on its way: while it runs, the prepared
  // meeting's "Make this my week" waits (the station's weekplan.js reads the week this button saves)
  const waitLive = meet === base && run.state === "asking";
  useEffect(() => { if (meet && !playing && !shown && prefersReducedMotion()) setShown(meet.talk.length); }, [meet]);
  useEffect(() => {
    if (!meet || !playing || shown >= meet.talk.length) return;
    const id = setTimeout(() => setShown((n) => n + 1), shown ? 1900 : 250);
    return () => clearTimeout(id);
  }, [meet, shown, playing]);
  // keep the newest message in view: inside the transcript's own scroll box on a laptop; on a phone the transcript is
  // as tall as it needs, so the page scrolls instead, one message at a time while the meeting plays (not after a skip)
  const prevShown = useRef(0);
  useEffect(() => {
    const b = box.current, step = shown === prevShown.current + 1; prevShown.current = shown;
    if (!b || !shown) return;
    if (b.scrollHeight > b.clientHeight + 4) b.scrollTo({ top: b.scrollHeight, behavior: scrollBehavior() });
    else if (step && playing) [...b.querySelectorAll(".rt-msg:not(.typing)")].pop()?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }, [shown]);
  if (err) return <div className="page roundtable"><LoadError err={err} to="roundtable" /></div>;
  // (only while the match file loads, well under a second: then the prepared meeting is there)
  if (!meet) return (
    <div className="page roundtable"><header className="report-head"><div><h1 className="h1">{tr("Round table")}</h1></div></header>
      <p className="rt-wait" role="status"><span className="dots"><i /><i /><i /></span> {tr("Loading the analysis…")}</p></div>
  );
  // the live meeting asked for from the plan's copy of the line: back up to the table, where it starts playing
  const seeLive = () => { showLive(); scrollTo({ top: 0, behavior: scrollBehavior() }); };
  const bar = (where) => <LiveBar view={meet === base ? "prepared" : "live"} run={run} live={meet === base ? null : live} onShow={seeLive} onRun={meetAgain} where={where} />;
  const speaking = meet.talk[Math.max(0, shown - 1)]?.[0];
  const done = shown >= meet.talk.length;
  const seats = SEATS;
  // conflict state: the latest conflict raised and whether a later message resolved it
  const said = meet.talk.slice(0, shown);
  const ci = said.map((x) => x[2]?.conflict).lastIndexOf(said.map((x) => x[2]?.conflict).filter(Boolean).pop());
  const conflict = ci >= 0 ? said[ci][2].conflict : null;
  const resolved = conflict && said.slice(ci + 1).some((x) => x[2]?.resolve);
  const state = done ? [tr("Plan agreed"), tr("four goals, seven days"), "good"]
    : conflict && !resolved ? [tr("Conflict"), tr("health vs a request"), "bad"]
    : conflict ? [tr("Resolved"), tr("health comes first"), "good"] : [tr("Round table"), playing ? tr("in session") : tr("paused"), ""];
  const restart = () => { setShown(0); setSaved(false); setPlaying(true); };

  return (
    <div className="page roundtable">
      <header className="report-head noprint">
        <div>
          <span className="tag">{data.event}</span>
          <h1 className="h1">{tr("Round table")}</h1>
        </div>
        <div className="cta-row">
          <button className="btn primary" disabled={!done} onClick={() => window.print()}>{tr("Save plan as PDF")}</button>
        </div>
      </header>
      {bar("top")}

      <div className="rt-grid noprint">
        <div className="rt-table">
          {conflict && !done && (() => {
            const [a, b] = conflict.map(seatXY);
            return (
              <svg className={`rt-conflict ${resolved ? "resolved" : ""}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} vectorEffect="non-scaling-stroke" />
              </svg>
            );
          })()}
          <svg viewBox="0 0 400 400" className="rt-svg" aria-hidden="true">
            <ellipse cx="200" cy="200" rx="120" ry="120" fill="#0A1014" stroke="#2A343A" strokeWidth="2" />
            <ellipse cx="200" cy="200" rx="84" ry="84" fill="none" stroke="#1F6B54" strokeWidth="2" strokeDasharray="4 6" />
            <text x="200" y="196" textAnchor="middle" className={`rt-center ${state[2]}`}>{state[0]}</text>
            <text x="200" y="220" textAnchor="middle" className="rt-center sub">{state[1]}</text>
          </svg>
          {seats.map((id) => {
            const [x, y] = seatXY(id);
            return (
              <div key={id} className={`rt-seat ${speaking === id && !done ? "speaking" : ""}`} style={{ left: `${x}%`, top: `${y}%`, "--cc": C[id].color }}>
                <Avatar coach={C[id]} size={72} talking={speaking === id && !done} />
                <b>{C[id].name}</b><span>{coachText(C[id], "kicker")}</span>
              </div>
            );
          })}
        </div>
        <div className="rt-side">
          <div className="rt-strip" aria-hidden="true">
            {seats.map((id) => (
              <div key={id} className={speaking === id && !done ? "speaking" : ""} style={{ "--cc": C[id].color }}>
                <Avatar coach={C[id]} size={48} /><span>{C[id].name.replace("Coach ", "")}</span>
              </div>
            ))}
          </div>
          <div className="rt-ctl">
            {!done && <button className="btn ghost sm" onClick={() => setPlaying(!playing)}><Icon name={playing ? "pause" : "play"} size={16} />{playing ? tr("Pause") : shown ? tr("Resume") : tr("Play meeting")}</button>}
            {!done && <button className="btn ghost sm" onClick={() => setShown(meet.talk.length)}>{tr("Skip to the plan")}</button>}
            {done && <button className="btn ghost sm" onClick={restart}>{tr("Replay meeting")}</button>}
            <span className={`rt-status ${state[2]}`} role="status">{state[0]} · {Math.min(shown, meet.talk.length)}/{meet.talk.length}</span>
          </div>
          <div className="rt-chat" ref={box} aria-live="polite" aria-relevant="additions">
            {meet.talk.slice(0, shown).map(([id, text, meta], k) => (
              <div key={k} className={`rt-msg ${meta?.conflict ? "conflict" : ""} ${meta?.resolve ? "resolve" : ""}`} style={{ "--cc": C[id].color }}>
                <Avatar coach={C[id]} size={34} />
                <div>
                  <b>{C[id].name}{meta?.conflict && <em className="rt-tag bad">{"⚡"} {tr("challenges {name}", { name: C[meta.conflict[1]].name })}</em>}{meta?.resolve && <em className="rt-tag ok">{"✓"} {meta.ruling ? tr("ruling") : tr("resolved")}</em>}</b>
                  <Said text={text} refs={meet.refs} />
                  <Evidence meta={meta} onPeek={setPeek} />
                </div>
              </div>
            ))}
            {!done && playing && <div className="rt-msg typing" aria-hidden="true" style={{ "--cc": C[meet.talk[shown][0]].color }}><Avatar coach={C[meet.talk[shown][0]]} size={34} /><p className="dots"><i /><i /><i /></p></div>}
          </div>
        </div>
      </div>

      {peek && <Peek e={peek} names={m.names} side={mySide} onClose={() => setPeek(null)} />}
      {done && (
        <section className="panel ruling">
          <h2 className="panel-h">{tr("Ruling")}</h2>
          <div className="tscroll">
            <table className="ptable stack">
              <thead><tr><th>{tr("Request")}</th><th>{tr("Coach")}</th><th className="r">{tr("Points at stake")}</th><th>{tr("Memory check")}</th><th>{tr("Ruling")}</th></tr></thead>
              <tbody>
                {meet.ruling.map((r) => (
                  <tr key={r.owner}>
                    <td>{r.askT ?? r.ask}</td>
                    <td data-label={tr("Coach")} style={{ color: C[r.owner].color }}>{C[r.owner].name}</td>
                    <td className="r stake" data-label={tr("At stake")}><b>{r.stake}</b> <span className="rt-unit">{r.unitT ?? r.unit}</span></td>
                    <td data-label={tr("Memory")} className={r.check === "No conflict" ? "muted" : "bad"}>{r.checkT ?? r.check}</td>
                    <td><span className={`verdict ${r.tone}`}>{r.verdictT ?? r.verdict}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {done && (
        <article className="sheet plan-sheet">
          <header>
            <h2 className="plan-h">{meet.title || tr("Next 7 days · {name}", { name: meet.player })}</h2>
            {meet === base && bar("plan")}
          </header>
          <div className="goal-grid">
            {meet.goals.map((g) => (
              <div key={g.owner} style={{ "--cc": C[g.owner].color }}>
                <Avatar coach={C[g.owner]} size={36} />
                <div><b>{g.text}</b><span>{C[g.owner].name} · {g.now}</span></div>
              </div>
            ))}
          </div>
          <div className="week" style={{ gridTemplateColumns: meet.days.map((d) => (d.blocks.length ? "minmax(0, 1.3fr)" : "minmax(0, .55fr)")).join(" ") }}>
            {meet.days.map((d) => (
              <div key={d.d} className={`day ${d.kind}`}>
                <header><b>{tr(d.d)}</b><span>{d.kind === "rest" && !d.min ? tr("Rest") : `${tr(d.kind[0].toUpperCase() + d.kind.slice(1))} · ${tr("{n} min", { n: d.min })}`}</span></header>
                {d.blocks.map(([who, min, text], k) => (
                  <div key={k} className="blk" style={{ "--cc": C[who].color }}>
                    <span className="mono">{min}′</span><p>{text}</p><em>{C[who].name}</em>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="plan-foot noprint">
            <button className="btn ghost" disabled={saved} onClick={() => { memory.add(tr("Round-table plan ({event}): {goals}.", { event: data.event, goals: meet.goals.map((g) => g.text).join(isZh() ? "；" : "; ") }), "goal", "round table"); setSaved(true); }}>
              {saved ? tr("Saved to memory") : tr("Save goals to memory")}
            </button>
            <button className="btn primary" disabled={week === "saved" || week === "busy" || waitLive} aria-busy={week === "busy"} onClick={() => {
              setWeek("busy");
              saveWeek({ event: data.event, goals: meet.goals.map((g) => ({ owner: g.owner, text: g.text })), days: meet.days }, me.mode === "user")
                .then(() => setWeek("saved")).catch((e) => setWeek("!" + e.message));
            }}><Icon name="home" size={18} />{week === "saved" ? pick({ en: "Saved as your week · see Home", zh: "已設為本週計畫 · 到首頁查看" }, l) : pick({ en: "Make this my week", zh: "設為我的本週計畫" }, l)}</button>
            {waitLive && week === "" && <span className="rtl-hint">{pick({ en: "Ready when the live meeting is in", zh: "即時會議開完後就能設定" }, l)}</span>}
            {week.startsWith("!") && <span className="rt-err" role="alert">{tr("Not saved")}</span>}
            {admin && <button className="btn ghost" disabled={!!sent && !sent.startsWith("!")} onClick={() => agentNotify({ event: data.event, goals: meet.goals.map((g) => g.text), days: meet.days })
              .then((r) => setSent(r.sent.length ? tr("Sent to {n} player(s) on Telegram", { n: r.sent.length }) : "!" + tr("No player linked yet: send /start to the bot")))
              .catch(() => setSent("!" + tr("Coaches unavailable")))}>{sent && !sent.startsWith("!") ? sent : tr("Send to players on Telegram")}</button>}
            {sent.startsWith("!") && <span className="rt-err" role="alert">{sent.slice(1)}</span>}
          </div>
        </article>
      )}
    </div>
  );
}
