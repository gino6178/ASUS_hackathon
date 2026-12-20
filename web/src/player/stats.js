// A player's numbers across their matches: one summary per match (from the same analyses the match pages use,
// match/analytics.js), the totals and trends over all of them, and the rallies behind every number, so each figure on
// the personal pages opens the rallies it counts.
import { pointStats, footwork, load, pct, other, ownError, ownWinner, missingPoints } from "../match/analytics.js";
import { keyOf, dateOf, metaOf, isUpload } from "./catalog.js";
import { matchResult, fromGateway } from "./result.js";

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const tally = (pairs) => { const o = {}; pairs.forEach(([k, n]) => (o[k] = (o[k] || 0) + n)); return Object.entries(o).sort((a, b) => b[1] - a[1]); };

export function summarize({ ref, m, shots }) {
  const p = ref.side;
  if (p !== "A" && p !== "B") return null;
  const o = other(p), R = m.rallies;
  // the result: the gateway's when the list came from it (an account), else the same rule on the sample's rally codes
  const res = ref.result ? fromGateway(ref.result) : matchResult(R, p);
  const games = res.games.map(([me, them], k) => ({ s: k + 1, me, them, done: res.done[k] }));
  const gw = games.filter((g) => g.done && g.me > g.them).length, gl = games.filter((g) => g.done && g.me < g.them).length;
  const complete = !m.auto && res.final;
  // an automatic 2D analysis knows the rallies but not who won them
  const points = R.some((r) => r.winner === "A" || r.winner === "B");
  const ps0 = pointStats(m, p), fw = footwork(m, p), ld = load(m, p);
  const ps = points ? ps0 : { ...ps0, won: 0, lost: 0, total: 0, winners: [], oppErrors: [], errorReasons: [], oppWinners: [] };
  const mine = R.flatMap((r) => r.shots.filter((s) => s.p === p));
  const mix = tally(mine.map((s) => [s.type, 1]));
  // shuttle speed from the shot table (km/h), when this match has one
  let smash = null, top = null;
  if (shots) {
    const me = shots.strokes.filter((s) => shots.players[s.side] === m.names[p] && Number.isFinite(s.vh));
    smash = median(me.filter((s) => /Smash/.test(s.type)).map((s) => s.vh));
    top = me.length ? Math.max(...me.map((s) => s.vh)) : null;
  }
  const sum = (a) => a.reduce((x, [, n]) => x + n, 0);
  const longest = R.reduce((b, r, k) => (r.shots.length > (b?.n ?? -1) ? { k, n: r.shots.length } : b), null);
  return {
    ref, key: keyOf(ref), m, p, me: m.names[p], opp: m.names[o], event: m.event, date: dateOf(ref), level: m.auto ? (m.auto.shots3d ? "auto" : "auto2d") : metaOf(ref)?.level ?? (isUpload(ref) ? "auto" : "full"),
    auto: !!m.auto, games, gw, gl, complete, result: complete ? (res.won ? "won" : "lost") : null, points,
    rallies: R.length, won: ps.won, lost: ps.lost, winPct: pct(ps.won, ps.total),
    // points the official score has and the video does not: won + lost is that much less than the games add up to
    missing: points && !m.auto ? missingPoints(m) : 0,
    winners: ps.winners, oppErrors: ps.oppErrors, errorReasons: ps.errorReasons, oppWinners: ps.oppWinners,
    nWinners: sum(ps.winners), nErrors: sum(ps.errorReasons), errPer10: points && R.length ? (10 * sum(ps.errorReasons)) / R.length : null,
    mix, nShots: mine.length,
    reads: fw.reads.length, reqSpeed: fw.reqSpeed, recovery: fw.recovery, stretched: fw.stretched,
    metres: ld.series.reduce((a, x) => a + x.metres, 0), lunges: ld.series.reduce((a, x) => a + x.lunges, 0), cuts: ld.series.reduce((a, x) => a + x.cuts, 0),
    loadPerRally: mean(ld.series.map((x) => x.load)), flags: ld.flags, loadSeries: ld.series, hasPositions: fw.reads.length > 0,
    smash, top, longest,
  };
}

// every match together; trends in date order
export function aggregate(list) {
  const S = list.filter(Boolean), P = S.filter((s) => s.points);
  const rallies = P.reduce((a, s) => a + s.rallies, 0), won = P.reduce((a, s) => a + s.won, 0);
  const moved = S.filter((s) => s.hasPositions), reads = moved.reduce((a, s) => a + s.reads, 0);
  const wmean = (k) => (reads ? moved.reduce((a, s) => a + s[k] * s.reads, 0) / reads : null);
  const mix = tally(S.flatMap((s) => s.mix.filter(([t]) => t !== "Shot"))), nShots = mix.reduce((a, [, n]) => a + n, 0);
  const withSpeed = S.filter((s) => s.top != null);
  return {
    n: S.length, nPoints: P.length, allRallies: S.reduce((a, s) => a + s.rallies, 0), rallies, won, lost: rallies - won, winPct: pct(won, rallies),
    missing: P.reduce((a, s) => a + (s.missing || 0), 0),
    matchesWon: S.filter((s) => s.result === "won").length, matchesLost: S.filter((s) => s.result === "lost").length,
    mix: mix.map(([t, n]) => ({ t, n, p: pct(n, nShots) })), nShots,
    winBy: [...tally(S.flatMap((s) => s.winners)).map(([k, n]) => ({ kind: "won", k, n })), ...tally(S.flatMap((s) => s.oppErrors)).map(([k, n]) => ({ kind: "gift", k, n }))].sort((a, b) => b.n - a.n),
    loseBy: [...tally(S.flatMap((s) => s.errorReasons)).map(([k, n]) => ({ kind: "error", k, n })), ...tally(S.flatMap((s) => s.oppWinners)).map(([k, n]) => ({ kind: "beaten", k, n }))].sort((a, b) => b.n - a.n),
    nWinners: S.reduce((a, s) => a + s.nWinners, 0), nErrors: S.reduce((a, s) => a + s.nErrors, 0),
    reqSpeed: wmean("reqSpeed"), recovery: wmean("recovery"), stretched: reads ? Math.round(wmean("stretched")) : null,
    metresPerRally: moved.length ? moved.reduce((a, s) => a + s.metres, 0) / moved.reduce((a, s) => a + s.rallies, 0) : null,
    lungesPerRally: moved.length ? moved.reduce((a, s) => a + s.lunges, 0) / moved.reduce((a, s) => a + s.rallies, 0) : null,
    loadPerRally: moved.length ? moved.reduce((a, s) => a + s.loadPerRally * s.rallies, 0) / moved.reduce((a, s) => a + s.rallies, 0) : null,
    flags: S.flatMap((s) => s.flags.map((f) => ({ ...f, s }))),
    top: withSpeed.length ? Math.max(...withSpeed.map((s) => s.top)) : null,
    smash: withSpeed.some((s) => s.smash != null) ? mean(withSpeed.filter((s) => s.smash != null).map((s) => s.smash)) : null,
    trend: [...S].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

// The rallies behind a number. kind: won (own winners, k = last shot), gift (opponent errors, k = how), error (own
// errors, k = how), beaten (opponent winners, k = last shot), longest, load (hardest on the body), all.
export function ralliesFor(list, kind, k) {
  const out = [];
  for (const s of list.filter(Boolean)) {
    const p = s.p, o = other(p);
    s.m.rallies.forEach((r, idx) => {
      if (!s.points && kind !== "longest" && kind !== "load" && kind !== "all") return;
      const hit = kind === "won" ? ownWinner(r, p) && (!k || r.lastType === k)
        : kind === "gift" ? ownError(r, o) && (!k || r.reason === k)
          : kind === "error" ? ownError(r, p) && (!k || r.reason === k)
            : kind === "beaten" ? ownWinner(r, o) && (!k || r.lastType === k)
              : kind === "longest" || kind === "load" || kind === "all";
      if (hit) out.push({ s, idx, r, won: r.winner === p, shots: r.shots.length, load: s.loadSeries[idx]?.load ?? 0 });
    });
  }
  if (kind === "longest") return out.sort((a, b) => b.shots - a.shots).slice(0, 12);
  if (kind === "load") return out.sort((a, b) => b.load - a.load).slice(0, 12);
  return out;
}

// a few rallies worth watching first: the longest, the best winners, the costliest errors
export function highlights(list) {
  const L = list.filter(Boolean), seen = new Set(), out = [];
  const add = (x, why) => { if (!x) return; const id = x.s.key + x.idx; if (seen.has(id)) return; seen.add(id); out.push({ ...x, why }); };
  ralliesFor(L, "longest").slice(0, 2).forEach((x) => add(x, "longest"));
  ralliesFor(L, "won", "Smash").sort((a, b) => b.shots - a.shots).slice(0, 2).forEach((x) => add(x, "smash"));
  ralliesFor(L, "won").filter((x) => x.r.lastType !== "Smash").sort((a, b) => b.shots - a.shots).slice(0, 1).forEach((x) => add(x, "winner"));
  ralliesFor(L, "error").filter((x) => Math.max(...(x.r.score || [0])) >= 18).slice(0, 2).forEach((x) => add(x, "clutch"));
  ralliesFor(L, "error").sort((a, b) => b.shots - a.shots).slice(0, 1).forEach((x) => add(x, "error"));
  return out.slice(0, 8);
}
