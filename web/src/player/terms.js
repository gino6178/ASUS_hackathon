// Badminton terms in the match data (shot types, how a rally ended, court zones, styles), in English and
// Traditional Chinese as used in Taiwan. The data files stay English; every page maps them here when it shows them,
// so each term has one translation across the app.
import { pick, getLang } from "../i18n.js";

// shot types as labelled in matches.json / sample.json
const TYPES = {
  "Smash": "殺球", "Wrist smash": "點殺", "Drop": "吊球", "Transition drop": "過渡吊球", "Clear": "高遠球", "Lift": "挑球",
  "Defensive lift": "防守挑球", "Push": "推球", "Rush": "撲球", "Block": "擋網", "Drive": "平抽", "Defensive drive": "防守平抽",
  "Rear-court drive": "後場平抽", "Net shot": "網前小球", "Cross-court net": "斜線網前小球", "Short serve": "發短球", "Long serve": "發長球",
  "Serve": "發球", "Shot": "擊球", "Net kill": "網前撲殺", "Unknown": "未分類",
};
const REASONS = {
  net: { en: "Into the net", zh: "掛網" }, out: { en: "Out", zh: "出界" }, "short of the net": { en: "Short of the net", zh: "未過網" },
  misjudged: { en: "Misjudged (left it, landed in)", zh: "判斷失誤（放球落地）" }, "not judged": { en: "Ending not labelled", zh: "未標註結果" },
  winner: { en: "Winner", zh: "致勝球" },
};
const ROWS = { front: "前場", mid: "中場", rear: "後場" };
const COLS = { backhand: "反手", forehand: "正手", middle: "中路", center: "中路" };
const STYLES = { attacker: "進攻型", "Attacker": "進攻型", netcontrol: "控網型", "Net controller": "控網型", retriever: "防守型", "Retriever": "防守型" };

const zh = (l) => (l ?? getLang()) === "zh-TW";
// "Net shot" -> 網前小球; a sequence "Lift → Smash" is mapped part by part
export const shotName = (t, l) => (!zh(l) || t == null ? t : String(t).split(" → ").map((x) => TYPES[x] ?? x).join(" → "));
export const reasonName = (k, l) => pick(REASONS[k] ?? { en: k, zh: k }, l ?? getLang());
// "rear backhand", "rear-backhand", "mid middle", "mid center" -> 後場反手區 / 中場中路
export function zoneName(k, l) {
  if (k == null) return k;
  const [row, col] = String(k).split(/[- ]/);
  if (!zh(l)) return `${row} ${col === "center" ? "middle" : col}`;
  return ROWS[row] && COLS[col] ? `${ROWS[row]}${COLS[col]}${col === "middle" || col === "center" ? "" : "區"}` : k;
}
export const styleName = (k, l) => (zh(l) ? STYLES[k] ?? k : k);
// "Rear-court drive · net" style keys (type · reason) from pointStats().errors
export const errorKey = (k, l) => { const [t, r] = String(k).split(" · "); return r ? `${shotName(t, l)} · ${reasonName(r, l)}` : shotName(t, l); };

// the load flags from match/analytics.js load(), which are written in English
const FLAGS = [
  [/^Game (\d+), rally (\d+): (\d+) shots, (\d+) m, (\d+) lunges? and (\d+) sharp cuts? in one point\.$/, "第 $1 局第 $2 分：一分之內 $3 拍、移動 $4 公尺、$5 次弓箭步、$6 次急轉。"],
  [/^Load per rally is (\d+)% higher in the last third of the match than in the first\.$/, "比賽最後三分之一的每回合負荷，比前三分之一高 $1%。"],
  [/^Front-court lunges per rally rose from ([\d.]+) in game 1 to ([\d.]+) in game (\d+): the knee takes most of that load\.$/, "每回合網前弓箭步從第 1 局的 $1 次增加到第 $3 局的 $2 次，膝蓋承受了大部分負荷。"],
];
export function flagText(t, l) {
  if (!zh(l)) return t;
  for (const [re, s] of FLAGS) if (re.test(t)) return t.replace(re, s);
  return t;
}

// "Game 3, 16-12" / "Game 3 · 16–12" (a rally's place in the match, as the data files write it)
export const gameLabel = (t, l) => (!zh(l) || t == null ? t : String(t).replace(/^Game (\d+)(,| ·)\s*/, "第 $1 局 · "));
