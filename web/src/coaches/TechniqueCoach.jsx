import { useMemo, useState } from "react";
import Court3D from "../components/Court3D.jsx";
import { speedColor, hitterOf } from "../data.js";
import { useSide } from "../match/side.js";
import { shotQuality } from "./analysis.js";
import { mentions } from "../memory.js";
import Briefing, { useTyping, shotLc, noteT } from "./Briefing.jsx";
import { tr, isZh } from "../lang.js";
import { shotName } from "../player/terms.js";
import { Num } from "../components/Stat.jsx";

const ADVICE = {
  Smash: { A: "Steep and fast. Keep taking it this early.", B: "Make contact higher and further in front to steepen it.", C: "Too flat or too slow: contact is late and low. Get behind the shuttle first." },
  Clear: { A: "Deep and high; it buys you recovery time.", B: "A touch more height or depth would push the opponent further back.", C: "Short clear: it invites the smash. Finish the swing up and through." },
  Lift: { A: "Deep and high enough to recover.", B: "Lift a little deeper to the back tramlines.", C: "Short lift: the attack comes straight back. Open the racket face and push through." },
  "Net shot": { A: "Tight to the tape. Good pressure.", B: "Slightly high over the net; soften the grip.", C: "Too high: it can be rushed. Meet the shuttle earlier, closer to the tape." },
  Drop: { A: "Lands short and tight.", B: "Land it nearer the service line.", C: "Floats too deep; slice it and keep it falling." },
  Drive: { A: "Flat and quick.", B: "Keep it flatter over the tape.", C: "Too high and slow for a drive." },
  "Short serve": { A: "Low over the tape.", B: "Slightly high; keep the swing shorter.", C: "High serve: easy to attack." },
};

export default function TechniqueCoach({ coach, data, hits, runKey, onReplay, onTyping }) {
  const rally = data.rally;
  const q = useMemo(() => shotQuality(rally), [rally]);
  // the player's own strokes in the replayed rally: the near player is side A (match/side.js says which side is theirs)
  const { side } = useSide(), me = hitterOf(side);
  const mine = q.filter((x) => x.s.hitter === me);
  const smashFocus = mentions(hits, /smash/i);

  const messages = useMemo(() => {
    const sp = isZh() ? "" : " ";
    const msgs = [{ text: tr("{n} shots graded.", { n: mine.length }), act: { i: mine[0].s.i } }];
    mine.forEach((x) => msgs.push({
      title: tr("Shot {n} · {type} · grade {grade}", { n: x.s.i + 1, type: shotName(x.s.type), grade: x.grade }),
      text: tr("{note}. {advice}", { note: noteT(x.note), advice: ADVICE[x.s.type]?.[x.grade] ? tr(ADVICE[x.s.type][x.grade]) : "" }),
      act: { i: x.s.i },
    }));
    const best = [...mine].filter((x) => x.score != null).sort((a, b) => b.score - a.score);
    const opSmash = q.find((x) => x.s.type === "Smash" && x.s.hitter !== me);
    msgs.push({
      title: tr("Ball quality summary"),
      text: tr("Strongest: {best} ({g1}). To work on: {worst} ({g2}).", { best: shotLc(best[0].s.type), g1: best[0].grade, worst: shotLc(best[best.length - 1].s.type), g2: best[best.length - 1].grade }) +
        (opSmash ? sp + tr("Opponent's smash: {v} km/h.", { v: Math.round(opSmash.s.v0) }) : "") +
        (smashFocus ? sp + tr("Smash is first on next session's list.") : ""),
      act: { i: best[best.length - 1].s.i },
    });
    return msgs;
  }, [q, smashFocus, me]);

  const [shown] = useTyping(messages, runKey);
  const act = messages[Math.max(0, shown - 1)].act;
  const [manual, setManual] = useState(null);
  const cur = q[manual ?? act.i];

  return (
    <div className="coach-body">
      <Briefing coach={coach} messages={messages} shown={shown} memoryHits={hits} onTyping={onTyping} onReplay={() => { setManual(null); onReplay(); }} />
      <div className="coach-visual">
        <div className="tech-court">
          <Court3D rally={rally} loop range={[cur.s.f0, cur.s.f1]} interactive />
          <div className="tech-badge">
            <span className={`grade g${cur.grade}`}>{cur.grade}</span>
            <div><b>{tr("Shot {n} · {type}", { n: cur.s.i + 1, type: shotName(cur.s.type) })}</b><span className="tech-who">{cur.s.hitter === me ? tr("you") : tr("opponent")}</span></div>
          </div>
        </div>
        <dl className="tech-metrics">
          <div><dt>{tr("Launch")}</dt><dd className="mono" style={{ color: speedColor(cur.s.v0) }}><Num v={Math.round(cur.s.v0)} u="km/h" /></dd></div>
          <div><dt>{tr("Apex")}</dt><dd className="mono"><Num v={cur.m.apex.toFixed(2)} u="m" /></dd></div>
          <div><dt>{tr("Contact")}</dt><dd className="mono"><Num v={cur.m.contactH.toFixed(2)} u="m" /></dd></div>
          <div><dt>{tr("Over the net")}</dt><dd className="mono"><Num v={cur.m.clear != null ? (cur.m.clear * 100).toFixed(0) : "–"} u="cm" /></dd></div>
          <div><dt>{tr("From baseline")}</dt><dd className="mono"><Num v={cur.m.depth.toFixed(1)} u="m" /></dd></div>
          <div><dt>{tr("Flight")}</dt><dd className="mono"><Num v={cur.s.flight} u="s" /></dd></div>
        </dl>
        <ol className="tech-list">
          {q.map((x) => (
            <li key={x.s.i}>
              <button className={`stroke ${x.s.hitter} ${x.s.i === cur.s.i ? "on" : ""}`} onClick={() => setManual(x.s.i)}>
                <span className="who">{x.s.hitter === me ? tr("You") : tr("Opp")} · #{x.s.i + 1}</span><b>{shotName(x.s.type)}</b><span className={`grade-sm g${x.grade}`}>{x.grade}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
