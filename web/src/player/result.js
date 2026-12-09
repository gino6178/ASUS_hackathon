// A match's result from its rallies: the one rule for the whole project. The web app reads it here for the static
// sample list (the one place with no gateway to ask; everywhere else the gateway's `result` is read as it comes), and
// the gateway imports this same file (agent/src/skill.js: the chat's match card, the skill rating and the account's
// match list), so the two can never disagree.
//   1. a game's score is its last rally's score after the rally: the rally code ("3_21_19": game 3, 21-19) when there
//      is one, else its `score` (which lags in places, so it is only the fallback). A game no side has legally ended
//      (21 by two, or 30) whose last rally's winner is one point from the end gets that point (inferred: annotations
//      sometimes miss a game's final rally); otherwise the game is unfinished
//   2. the match: best of three finished games; when that does not settle it, no winner (won: null, final: false)
//   3. always from the viewing player's side: games: [[me, opp], ...], won
// Pure: no language, DOM, Vite or Node imports, so it runs in the browser, in the gateway and under `node --test`.

// a game is over at 21 by two, or at 30
export const gameDone = (a, b) => Math.max(a, b) === 30 || (Math.max(a, b) >= 21 && Math.abs(a - b) >= 2);

// Each game of a match, in game order, from side A's side: { a, b, final, inferred, winner: "A" | "B" | null }.
// Only rallies with a game number and a code or a score count.
export function gamesOf(rallies) {
  const last = {};
  for (const r of rallies || []) {
    const c = /^\d+_(\d+)_(\d+)$/.exec(r.code || "");
    if (r.set && (c || Array.isArray(r.score))) last[r.set] = { s: c ? [+c[1], +c[2]] : [...r.score], winner: r.winner };
  }
  return Object.keys(last).sort((a, b) => a - b).map((k) => {
    let [a, b] = last[k].s, inferred = false;
    if (!gameDone(a, b)) {
      const w = last[k].winner;
      if (w === "A" && gameDone(a + 1, b)) { a++; inferred = true; } else if (w === "B" && gameDone(a, b + 1)) { b++; inferred = true; }
    }
    const final = gameDone(a, b);
    return { a, b, final, inferred, winner: final ? (a > b ? "A" : "B") : null };
  });
}

// The rule as the gateway returns it: { games: [[me, opp], ...], won, final, inferred?, unfinished? } (unfinished: the
// game numbers no side has ended), or null when the match has no scored rally. side: "B" or anything else for A.
export function settle(rallies, side = "A") {
  const gs = gamesOf(rallies);
  if (!gs.length) return null;
  const nA = gs.filter((g) => g.winner === "A").length, nB = gs.filter((g) => g.winner === "B").length;
  const winner = nA >= 2 && nA > nB ? "A" : nB >= 2 && nB > nA ? "B" : null;
  const me = side === "B" ? "B" : "A";
  return { games: gs.map((g) => (me === "A" ? [g.a, g.b] : [g.b, g.a])), won: winner ? winner === me : null, final: !!winner,
    ...(gs.some((g) => g.inferred) ? { inferred: true } : {}), ...(gs.some((g) => !g.final) ? { unfinished: gs.map((g, i) => (g.final ? null : i + 1)).filter(Boolean) } : {}) };
}

// The gateway's result ({ games, won, final }) in the shape the web pages read: { games, done, final, won }, where
// done[k] says whether game k is over and won is null until the match is final.
export const fromGateway = (r) => ({ games: r.games || [], done: (r.games || []).map(([m, o]) => gameDone(m, o)), final: !!r.final, won: r.final ? !!r.won : null });

// The same rule straight from a match's rallies, in the web pages' shape (no scored rally: no games, not final).
export const matchResult = (rallies, side) => fromGateway(settle(rallies, side) || {});

// "21–15 · 9–21" for a result's games
export const scoreLine = (games, sep = " · ") => (games || []).map(([m, o]) => `${m}–${o}`).join(sep);
