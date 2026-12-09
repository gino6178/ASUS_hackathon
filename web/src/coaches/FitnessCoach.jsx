import { useEffect, useMemo, useState } from "react";
import Body3D from "../components/Body3D.jsx";
import { REGIONS, DRILLS, findings, score, regionName, muscleName, drillText, prioName } from "../components/BodyMap.jsx";
import { mentions } from "../memory.js";
import Briefing, { useTyping, listT, JOINT } from "./Briefing.jsx";
import { tr, isZh } from "../lang.js";
import { insightsFor, hitterOf } from "../data.js";
import { useSide } from "../match/side.js";

// Low-impact swaps used when memory reports a knee or ankle problem.
const LOW_IMPACT = {
  "Split squat jumps, 3 × 6 per side": "Tempo split squats (3 s down), 3 × 8 per side",
  "Pogo hops, 3 × 20 s": "Isometric calf holds on a step, 3 × 30 s",
  "Split-step reaction drill, 6 × 20 s": "Reaction lunges without the hop, 6 × 20 s",
};

// region names, findings, drills and priorities in the interface language come from BodyMap (English: the old wording);
// drillText also covers the low-impact swaps above, whose Chinese is in i18n/zh-coaches.js
const regionLc = (r) => (isZh() ? regionName(r) : REGIONS[r].name.toLowerCase());

export default function FitnessCoach({ coach, data, hits, runKey, onReplay, onTyping }) {
  // the player's own side's load (match/side.js; data.js insightsFor turns the far player's shots around)
  const { side } = useSide();
  const ins = insightsFor(data, side), rally = data.rally;
  const scores = useMemo(() => score(findings(ins, rally, hitterOf(side))), [ins, rally, side]);
  const ranked = Object.keys(REGIONS).sort((a, b) => scores[b].v - scores[a].v).filter((k) => scores[k].level !== "low");
  const top = ranked.slice(0, 4);
  const joint = mentions(hits, JOINT);
  const drills = (r) => DRILLS[r].map((d) => (joint && LOW_IMPACT[d]) || d);

  const messages = useMemo(() => {
    const msgs = [{
      text: tr("Most loaded: {list}.", { list: listT(top.map(regionLc)) }),
      act: { pulse: top, sel: top[0], view: "front" },
    }];
    top.slice(0, 3).forEach((r) => {
      const p = scores[r].parts[0];
      msgs.push({
        title: <>{regionName(r)} <span className={`prio ${scores[r].level}`}>{prioName(scores[r].level)}</span></>,
        text: `${p.f.tTitle ?? p.f.title}${isZh() ? "：" : ": "}${p.f.tFact ?? p.f.fact}${isZh() ? "。" : "."}`,
        act: { pulse: [r], sel: r, view: REGIONS[r].view },
      });
    });
    if (joint) msgs.push({
      title: tr("Adjusted for you"),
      text: tr("Jump drills swapped for low-impact ones."),
      act: { pulse: ["quads", "calves"], sel: "calves", view: "back" },
    });
    msgs.push({
      title: tr("This week's gym block"),
      text: tr("2 × 45 min: legs and first step ({a}, {b}); forearm and trunk rotation.", { a: regionLc(top[0]), b: top[1] ? regionLc(top[1]) : tr("calves") }),
      act: { pulse: top, sel: top[0], view: "side" },
    });
    return msgs;
  }, [scores, joint]);

  const [shown] = useTyping(messages, runKey);
  const act = messages[Math.max(0, shown - 1)].act;
  const [manual, setManual] = useState(null);
  const sel = manual ?? act.sel;
  // The muscles pulse while the coach is talking and for a few seconds after a region is picked; then the body holds
  // still, so an idle page draws nothing (Body3D renders every frame only while something pulses).
  const [calm, setCalm] = useState(false);
  const talking = shown < messages.length;
  useEffect(() => {
    setCalm(false);
    if (talking) return;
    const id = setTimeout(() => setCalm(true), 4000);
    return () => clearTimeout(id);
  }, [talking, manual, runKey]);
  const pulse = calm ? [] : manual ? [manual] : act.pulse;

  return (
    <div className="coach-body">
      <Briefing coach={coach} messages={messages} shown={shown} memoryHits={hits} onTyping={onTyping} onReplay={() => { setManual(null); onReplay(); }} />
      <div className="coach-visual">
        <Body3D scores={scores} sel={sel} onSel={setManual} view={act.view} pulse={pulse} height={560} />
        <div className="fit-card panel">
          <span className={`prio ${scores[sel].level}`}>{prioName(scores[sel].level)}</span>
          <h3>{regionName(sel)}</h3>
          <p className="fit-muscles">{REGIONS[sel].muscles.map(muscleName).join(" · ")}</p>
          <ul className="drills">{drills(sel).map((d) => <li key={d}>{drillText(d)}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
