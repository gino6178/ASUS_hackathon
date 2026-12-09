import { useMemo, useState } from "react";
import CourtMap, { heatGrid } from "../components/CourtMap.jsx";
import { habits, zoneRect } from "./analysis.js";
import Briefing, { useTyping, shotLc, zoneT, counted, listT } from "./Briefing.jsx";
import { tr } from "../lang.js";
import { shotName } from "../player/terms.js";
import { Stats, Stat } from "../components/Stat.jsx";
import { useSide, other } from "../match/side.js";

export default function AnalystCoach({ coach, data, hits, runKey, onReplay, onTyping }) {
  // opens on the opponent's habits (a scouting report); "you" is the player's own side (match/side.js)
  const { side: me } = useSide();
  const [picked, setWho] = useState(null), who = picked ?? other(me);
  const name = data.names[who];
  const h = useMemo(() => habits(data.outcomes, who), [data, who]);
  const shots = data.outcomes[who].shots;
  const landHeat = useMemo(() => heatGrid(shots.filter((s) => s.land).map((s) => s.land), "far", .55), [shots]);
  const posHeat = useMemo(() => heatGrid(shots.filter((s) => s.pos).map((s) => s.pos), "near", .45), [shots]);
  const blinkOf = (zs, half, c) => zs.map(([z, n]) => ({ ...zoneRect(z, half), c, label: `${n}` }));
  const list = (arr) => listT(arr.map((x) => `${shotLc(x.t)} ${x.p}%`));

  const messages = useMemo(() => [
    { text: who !== me ? tr("Scouting report: {name}.", { name }) : tr("Your profile."), act: {} },
    { title: tr("Shot mix"), text: tr("Most used: {list}.", { list: list(h.mix.slice(0, 4)) }), act: { tab: "mix" } },
    { title: tr("Attacking style"), text: `${list(h.attackMix)}. ${tr("Winners: {winners}.", { winners: listT(h.winnerTypes.map(([t, n]) => counted(shotLc(t), n))) })}`, act: { tab: "attack" } },
    { title: tr("Favourite targets"), text: listT(h.landZones.map(([z, n]) => counted(zoneT(z), n))), act: { land: h.landZones } },
    { title: tr("Where they play from"), text: listT(h.posZones.map(([z, n]) => counted(zoneT(z), n))), act: { pos: h.posZones } },
    { title: tr("Habits under pressure"), text: `${tr("vs lift/clear ({n})", { n: h.liftN })}: ${list(h.replyToLift)}. ${tr("vs net shot ({n})", { n: h.netN })}: ${list(h.replyToNet)}.`, act: { tab: "reply" } },
    { title: tr("Serve"), text: tr("{p}% short serves out of {n}.", { p: h.shortServe, n: h.serves }), act: { tab: "mix" } },
  ], [h, who, name, me]);

  const [shown] = useTyping(messages, runKey + who);
  const act = messages[Math.max(0, shown - 1)].act;
  const tab = act.tab;

  return (
    <div className="coach-body">
      <div>
        <div className="seg" role="radiogroup" aria-label={tr("Player")}>
          {Object.entries(data.names).map(([k, n]) => (
            <button key={k} role="radio" aria-checked={who === k} onClick={() => setWho(k)}>{n}{k === me ? tr(" (you)") : ""}</button>
          ))}
        </div>
        <Stats className="coach-stats" label={name}>
          <Stat v={h.n} l={tr("Shots")} />
          <Stat v={h.attacks} l={tr("Attacks")} />
          <Stat v={h.shortServe} u="%" l={tr("Short serves")} />
        </Stats>
        <Briefing coach={coach} messages={messages} shown={shown} memoryHits={hits} onTyping={onTyping} onReplay={onReplay} />
      </div>
      <div className="coach-visual">
        <div className="two-maps">
          <div className="panel">
            <h3>{tr("Where {name}'s shots land", { name })}</h3>
            <CourtMap half="far" heat={landHeat} heatColor="var(--heat-attack)" blink={act.land ? blinkOf(act.land, "far", "var(--sp3)") : null} label={tr("Shot landing density")} />
          </div>
          <div className="panel">
            <h3>{tr("Where {name} hits from", { name })}</h3>
            <CourtMap half="near" heat={posHeat} heatColor="var(--near)" blink={act.pos ? blinkOf(act.pos, "near", "var(--near)") : null} label={tr("Hitting position density")} />
          </div>
        </div>
        <div className="panel habit-bars">
          {[["mix", tr("Shot mix"), h.mix], ["attack", tr("Attack types"), h.attackMix], ["reply", tr("Reply to a lift or clear"), h.replyToLift]].map(([k, title, rows]) => (
            <div key={k} className={tab === k ? "on" : ""}>
              <h4 className="panel-h">{title}</h4>
              <ul className="bars">
                {rows.map((r) => <li key={r.t}><span>{shotName(r.t)}</span><i style={{ width: `${r.p}%` }} /><b className="mono">{r.p}%</b></li>)}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
