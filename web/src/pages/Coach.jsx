import { useMemo, useState } from "react";
import { coachById, COACHES, coachText } from "../coaches/personas.js";
import { tr } from "../lang.js";
import Avatar from "../coaches/Avatar.jsx";
import FitnessCoach from "../coaches/FitnessCoach.jsx";
import TacticsCoach from "../coaches/TacticsCoach.jsx";
import TechniqueCoach from "../coaches/TechniqueCoach.jsx";
import AnalystCoach from "../coaches/AnalystCoach.jsx";
import { retrieve } from "../memory.js";
import { go } from "../App.jsx";
import CoachChat from "../coaches/CoachChat.jsx";

const VIEWS = { fitness: FitnessCoach, tactics: TacticsCoach, technique: TechniqueCoach, analyst: AnalystCoach };

export default function Coach({ id, data }) {
  const coach = coachById(id) || COACHES[0];
  const [run, setRun] = useState(0);
  const hits = useMemo(() => retrieve(coach.query, 2), [coach, run]);
  // the coach's portrait glows while the briefing plays, then rests (a glow that never stops repaints the page forever)
  const [talking, setTalking] = useState(true);
  if (!data) return <div className="page"><p className="muted">{tr("Loading the analysis…")}</p></div>;
  const View = VIEWS[coach.id];

  return (
    <div className="page coach-page" style={{ "--cc": coach.color }}>
      <header className="coach-head">
        <Avatar coach={coach} size={88} talking={talking} />
        <div>
          <span className="tag">{coachText(coach, "kicker")}</span>
          <h1 className="h1">{coach.name}</h1>
          <p className="ai-cap">{tr("Portraits are AI-generated; the coaches are fictional.")}</p>
        </div>
        <nav className="coach-switch" aria-label={tr("Other coaches")}>
          {COACHES.filter((c) => c.id !== coach.id).map((c) => (
            <button key={c.id} onClick={() => go(`coach/${c.id}`)} title={`${c.name} · ${coachText(c, "role")}`} aria-label={tr("Open {name}, {role}", { name: c.name, role: coachText(c, "role") })}><Avatar coach={c} size={44} /></button>
          ))}
          <button className="btn ghost sm" onClick={() => go("roundtable")}>{tr("Round table")}</button>
        </nav>
      </header>
      <View key={coach.id} coach={coach} data={data} hits={hits} runKey={coach.id + run} onReplay={() => setRun((r) => r + 1)} onTyping={setTalking} />
      <CoachChat key={"chat-" + coach.id} coach={coach} onRemember={() => setRun((r) => r + 1)} />
    </div>
  );
}
