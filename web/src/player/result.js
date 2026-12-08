// A match's result for the static sample list, the one place with no gateway to ask (everywhere else the gateway's
// `result` is read as it comes). Same rule as the gateway:
// - each game's score is its last rally's `code` ("set_A_B", the score after that rally); `score` lags, so it is only
//   used when a rally has no code, and then a winner one point from the end gets that final point;
// - always from the viewing player's side ([me, opp] per game);
// - final only when every game is finished and someone has won two; then `won`, otherwise no W/L.
// Pure: no language or DOM, so it runs anywhere.
export const gameDone = (a, b) => Math.max(a, b) === 30 || (Math.max(a, b) >= 21 && Math.abs(a - b) >= 2);

export function matchResult(rallies, side) {
  const bySet = new Map();
  for (const r of rallies || []) { if (!bySet.has(r.set)) bySet.set(r.set, []); bySet.get(r.set).push(r); }
  const games = [];
  for (const rs of bySet.values()) {
    const last = rs[rs.length - 1], code = /^\d+_(\d+)_(\d+)$/.exec(last.code || "");
    let [a, b] = code ? [+code[1], +code[2]] : last.score || [0, 0];
    if (!code && !gameDone(a, b) && (last.winner === "A" || last.winner === "B")) {
      const na = a + (last.winner === "A" ? 1 : 0), nb = b + (last.winner === "B" ? 1 : 0);
      if (gameDone(na, nb)) [a, b] = [na, nb];
    }
    games.push(side === "B" ? [b, a] : [a, b]);
  }
  const done = games.map(([m, o]) => gameDone(m, o));
  const mine = games.filter(([m, o], k) => done[k] && m > o).length, theirs = games.filter(([m, o], k) => done[k] && o > m).length;
  const final = games.length > 0 && done.every(Boolean) && (mine >= 2 || theirs >= 2);
  return { games, done, final, won: final ? mine > theirs : null };
}

// the gateway's result ({ games, won, final }) in the same shape
export const fromGateway = (r) => ({ games: r.games || [], done: (r.games || []).map(([m, o]) => gameDone(m, o)), final: !!r.final, won: r.final ? !!r.won : null });

// "21–15 · 9–21" for a result's games
export const scoreLine = (games, sep = " · ") => (games || []).map(([m, o]) => `${m}–${o}`).join(sep);
