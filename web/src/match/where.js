// Where a moment happened in its match, said the same way on every list: "Game 1 · 2–1 · rally 2" / 「第 1 局 · 2–1 ·
// 第 2 回合」. The game and the score come from the rally's code (game_A_B, the score after the rally); `score` lags in
// places, so it is only the fallback. side: the player's own side, whose score is said first (A–B when not given).
// t: the page's pick({ en, zh }) helper.
import { scoreAfter, sideScore } from "./analytics.js";

export function hlWhere(h, t, side = "A") {
  const r = h?.rally || {};
  const code = /^(\d+)_\d+_\d+$/.exec(r.code || "");
  const game = code ? +code[1] : Number.isFinite(r.set) ? r.set : null;
  const xy = r.code || Array.isArray(r.score) ? scoreAfter(r) : null;
  const sc = Array.isArray(xy) ? sideScore(xy, side).join("–") : null;
  const n = Number.isFinite(r.i) ? r.i + 1 : null;
  return [game && t({ en: `Game ${game}`, zh: `第 ${game} 局` }), sc, n && t({ en: `rally ${n}`, zh: `第 ${n} 回合` })].filter(Boolean).join(" · ");
}
