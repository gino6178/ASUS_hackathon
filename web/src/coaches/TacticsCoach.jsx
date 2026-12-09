import { useMemo } from "react";
import CourtMap, { heatGrid } from "../components/CourtMap.jsx";
import { tactics, zoneRect } from "./analysis.js";
import Briefing, { useTyping, shotLc, zoneT, counted, listT } from "./Briefing.jsx";
import { tr } from "../lang.js";
import { Stats, Stat } from "../components/Stat.jsx";
import { useSide, other } from "../match/side.js";

export default function TacticsCoach({ coach, data, hits, runKey, onReplay, onTyping }) {
  // the player's own side (match/side.js: the link, their matches, the demo guest's side); outcomes are per player,
  // each seen from that player's own half
  const { side: me } = useSide(), names = data.names, opp = names[other(me)];
  const o = data.outcomes[me], op = data.outcomes[other(me)];
  const t = useMemo(() => tactics(data.outcomes, me), [data, me]);
  const defHeat = useMemo(() => heatGrid(o.beaten.map((p) => p.xy), "near", .6), [o]);
  const attHeat = useMemo(() => heatGrid(o.winners.map((p) => p.xy), "far", .6), [o]);
  const goal = hits.find((h) => h.m.kind === "goal") || hits[0];
  const points = o.winners.length + op.errors.length + op.winners.length + o.errors.length;
  const zoneBlink = (zs, half, c) => zs.map(([z, n]) => ({ ...zoneRect(z, half), c, label: `${n}` }));

  const z = (i) => zoneT(t.weak[i][0]);
  const messages = useMemo(() => [
    { text: tr("You won mostly on {opp}'s errors.", { opp }), act: {} },
    { title: tr("Your biggest leak"), text: tr("{zone}: {n} of {conceded} winners conceded.", { n: t.weak[0][1], conceded: t.conceded, zone: z(0) }), act: { def: [t.weak[0]] } },
    { title: tr("Next two"), text: `${counted(z(1), t.weak[1][1])} · ${counted(z(2), t.weak[2][1])}. ${tr("Beaten by {list}.", { list: listT(t.beatenBy.map(([k, n]) => counted(shotLc(k), n))) })}`, act: { def: t.weak } },
    { title: tr("Where you hurt {opp}", { opp }), text: listT(t.myWinZones.map(([zz, n]) => counted(zoneT(zz), n)), true), act: { att: t.myWinZones } },
    ...(goal ? [{ title: tr("Against your goal"), text: tr("Plan built around “{text}”", { text: goal.m.text }), act: { def: t.weak.slice(0, 2) } }] : []),
    { title: tr("Game plan"), text: tr("1) Recover half a step to the forehand after each clear. 2) Lift deep to the backhand corner. 3) Attack the {target} on short replies.", { target: zoneT(t.myWinZones[0][0]) }), act: { def: [t.weak[0]], att: [t.myWinZones[0]] } },
  ], [t, goal, opp]);

  const [shown] = useTyping(messages, runKey);
  const act = messages[Math.max(0, shown - 1)].act;

  return (
    <>
    <Stats className="coach-stats" label={tr("Match")}>
      <Stat v={points} l={tr("Points")} hero />
      <Stat v={t.won} l={tr("Your winners")} tone="good" />
      <Stat v={t.conceded} l={tr("Winners conceded")} tone="bad" />
      <Stat v={t.oppErrors} l={tr("Opp. errors")} tone="good" />
      <Stat v={t.errors} l={tr("Your errors")} tone="bad" />
    </Stats>
    <div className="coach-body">
      <Briefing coach={coach} messages={messages} shown={shown} memoryHits={hits} onTyping={onTyping} onReplay={onReplay} />
      <div className="coach-visual two-maps">
        <div className="panel">
          <h3>{tr("Where {opp} beat you", { opp })}</h3>
          <CourtMap half="near" heat={defHeat} heatColor="var(--heat-defence)" points={o.beaten.map((p) => ({ xy: p.xy, c: "#ffd0c9", r: 3.2, o: .85 }))}
            blink={act.def ? zoneBlink(act.def, "near", "var(--heat-defence)") : null} label={tr("Points lost to the opponent's winners")} />
        </div>
        <div className="panel">
          <h3>{tr("Where your winners land")}</h3>
          <CourtMap half="far" heat={attHeat} heatColor="var(--heat-attack)" points={o.winners.map((p) => ({ xy: p.xy, c: "var(--accent)", ring: true, r: 6 }))}
            blink={act.att ? zoneBlink(act.att, "far", "var(--sp3)") : null} label={tr("Your winners on the opponent's half")} />
        </div>
      </div>
    </div>
    </>
  );
}
