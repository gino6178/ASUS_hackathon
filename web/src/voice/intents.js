import { pointStats, footwork, load, ownError, ownWinner } from "../match/analytics.js";
import { tactics } from "../coaches/analysis.js";
import { tr, isZh } from "../lang.js";
import { shotName, reasonName, zoneName, flagText } from "../player/terms.js";

// Turns a transcribed question into an answer from the match database plus the view that shows it.
// Rules, not a language model: every number comes from the same analytics the pages use.
// Understands English and Chinese questions (typed, or English speech) and answers in the interface language.
const NUM = { one: 1, two: 2, three: 3, first: 1, second: 2, third: 3, "1": 1, "2": 2, "3": 3, "一": 1, "二": 2, "三": 3 };

function who(text, m) {
  const t = text.toLowerCase();
  const last = (n) => n.split(" ")[0].toLowerCase();
  if (t.includes(last(m.names.B)) || /\b(opponent|they|their|them)\b|對手|對方/.test(t)) return "B";
  return "A"; // "my", "I", the coached player by default
}

function game(text) {
  const g = text.toLowerCase().match(/\b(?:game|set)\s+(one|two|three|first|second|third|[123])\b|\b(first|second|third)\s+(?:game|set)\b|第\s*([一二三123])\s*局/);
  return g ? NUM[g[1] || g[2] || g[3]] : null;
}

const sub = (m, g) => (g ? { ...m, rallies: m.rallies.filter((r) => r.set === g) } : m);

export const EXAMPLES = ["How many net errors did I make in game three?", "Where is my opponent beating me?", "Show my highlights",
  "Am I getting tired?", "What was the fastest smash?", "Plan my training week"];
// the examples in the interface language (each Chinese one is understood by answer() too)
export const examples = () => EXAMPLES.map((x) => tr(x));
const lc = (t) => (isZh() ? shotName(t) : t?.toLowerCase());

export function answer(raw, { m, data }) {
  const text = raw.toLowerCase().replace(/[.,!?。，！？]/g, " ");
  const p = who(text, m), g = game(text), mm = sub(m, g), name = m.names[p], where = g ? tr(" in game {g}", { g }) : "";
  const has = (re) => re.test(text);

  if (has(/next point|what should i do|between points|right now|next rally|下一分|現在該|該怎麼打/)) {
    const b = typeof window !== "undefined" && window.__liveBrief; // set by live mode after every rally
    return b ? { say: b.lines.map((l) => l.t).join(" "), go: null } : { say: tr("Start live mode and I will brief you between points."), go: "live/replay" };
  }
  if ((has(/\bnet\b/) && has(/error|mistake|fault|miss/)) || has(/掛網/)) {
    const net = mm.rallies.filter((r) => ownError(r, p) && r.reason === "net").length;
    const lost = mm.rallies.filter((r) => r.winner !== p).length;
    return { say: tr("{name} hit {net} net errors{where}, out of {lost} points lost.", { name, net, where, lost }), go: "match?tab=points" };
  }
  if (has(/error|mistake|失誤/)) {
    const ps = pointStats(mm, p);
    const list = isZh() ? ps.errorReasons.map(([k, n]) => `${reasonName(k)} ${n} 次`).join("、") : ps.errorReasons.map(([k, n]) => `${n} ${k}`).join(", ");
    return { say: tr("{name}'s own errors{where}: {list}.", { name, where, list: list || tr("none") }), go: "match?tab=points" };
  }
  if (has(/score|who won|result|比分|誰贏|結果/)) {
    const sets = [1, 2, 3].map((s) => m.rallies.filter((r) => r.set === s).pop()).filter(Boolean);
    return { say: tr("{a} against {b}: {scores}.", { a: m.names.A, b: m.names.B, scores: sets.map((r) => `${r.score[0]}–${r.score[1]}`).join(", ") }), go: "match?tab=flow" };
  }
  if (has(/highlight|best (rallies|points|shots)|reel|top five|精華|集錦|最精彩/)) return { say: tr("Opening the top five rallies for {name}. You can export them as a vertical video.", { name }), go: "match?tab=reel" };
  if (has(/tired|fatigue|injur|knee|ankle|load|累|疲勞|體力|受傷|膝|腳踝|負荷/)) {
    const ld = load(m, p);
    return { say: ld.flags[0]?.t ? flagText(ld.flags[0].t) : tr("No load warning: {name}'s load per rally stayed close to the opening level.", { name }), go: "match?tab=fatigue" };
  }
  if (has(/footwork|reach|stretch|slow|late|步法|跑動|來不及|追不到|慢/)) {
    const fw = footwork(mm, p);
    return { say: tr("{name} needed more than 3.5 metres per second on {p}% of shots{where}; the hardest to reach was the {type}.", { name, p: fw.stretched, where, type: lc(fw.byType[0]?.t) }), go: "match?tab=footwork" };
  }
  if (has(/smash|fastest|speed|殺球|最快|球速|速度/)) {
    const s = [...data.rally.strokes].sort((a, b) => b.v0 - a.v0)[0];
    return { say: tr("The fastest shot in the replayed rally was a {type} at {v} kilometres per hour, from the 3D track.", { type: lc(s.type), v: Math.round(s.v0) }), go: "report" };
  }
  if (has(/heat ?map|beat|beating|losing|defen[cs]e|weak|熱區|熱圖|打穿|輸在|失分|弱點|防守/)) {
    const t = tactics(data.outcomes, "A");
    return { say: tr("{opp}'s winners land most in your {zone}: {n} of {total}. Coach Lin is flashing it on the map.", { opp: m.names.B, zone: isZh() ? zoneName(t.weak[0][0]) : t.weak[0][0], n: t.weak[0][1], total: t.conceded }), go: "coach/tactics" };
  }
  if (has(/round ?table|training|plan|schedule|week|圓桌|訓練|計畫|計劃|課表|這週|本週/)) return { say: tr("Calling the round table. The coaches will agree your week."), go: "roundtable" };
  if (has(/muscle|gym|strength|fitness|body|肌肉|重訓|力量|體能|身體/)) return { say: tr("Coach Ren will show the muscles to train on the 3D body."), go: "coach/fitness" };
  if (has(/habit|pattern|scout|opponent|習慣|套路|球探|對手/)) return { say: tr("Opening the scouting report on {opp}.", { opp: m.names.B }), go: "scout" };
  if (has(/\blive\b|court ?side|即時|場邊/)) return { say: tr("Switching to live mode."), go: "live/replay" };
  if (has(/memory|remember|記憶|記住/)) return { say: tr("Opening your player memory."), go: "memory" };
  return { say: tr("I heard “{raw}”. Try: {ex}", { raw, ex: examples().slice(0, 3).join(" · ") }), go: null };
}

export { ownWinner };
