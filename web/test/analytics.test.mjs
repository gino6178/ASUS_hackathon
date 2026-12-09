// The rally-level analyses (src/match/analytics.js) and where a moment happened (src/match/where.js), on the two
// sample matches shipped in public/data/matches.json and on small made-up rallies. Pure functions: no DOM, no network
// (loadMatches, which fetches, is not called here).
//   npm test        (node --test "test/*.test.mjs")
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as A from "../src/match/analytics.js";
import { hlWhere } from "../src/match/where.js";
import { matchResult } from "../src/player/result.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(fs.readFileSync(path.resolve(here, "../public/data", f), "utf8"));
const { matches } = read("matches.json");
const sample = read("sample.json");
const [jw, cw] = matches;
const t = (o) => o.en;

test("small helpers", () => {
  assert.equal(A.other("A"), "B");
  assert.equal(A.other("B"), "A");
  assert.equal(A.pct(1, 3), 33);
  assert.equal(A.pct(5, 0), 0);
  assert.deepEqual(A.sideScore([3, 7], "A"), [3, 7]);
  assert.deepEqual(A.sideScore([3, 7], "B"), [7, 3]);
  // a point on the far half rotated onto the near half, and one already there left as it is
  assert.deepEqual(A.onto([1, 2], "near").map((v) => +v.toFixed(2)), [5.1, 11.4]);
  assert.deepEqual(A.onto([1, 12], "near"), [1, 12]);
  assert.equal(A.onto(null, "near"), null);
  assert.equal(A.sideOf(jw, "WANG Po Wei"), "B");
  assert.equal(A.sideOf(jw, "nobody"), undefined);
});

test("who lost a rally, and how", () => {
  const r = { winner: "A", reason: "winner" }, e = { winner: "A", reason: "net" };
  assert.equal(A.lostBy(r, "B"), true);
  assert.equal(A.ownWinner(r, "A"), true);
  assert.equal(A.ownError(r, "B"), false);
  assert.equal(A.ownError(e, "B"), true);
  assert.equal(A.ownWinner(e, "A"), false);
});

test("the score after a rally: its code, else its score", () => {
  assert.deepEqual(A.scoreAfter({ code: "2_21_19", score: [20, 19] }), [21, 19]);
  assert.deepEqual(A.scoreAfter({ score: [4, 5] }), [4, 5]);
  assert.deepEqual(A.scoreAfter({ code: "not a code", score: [1, 0] }), [1, 0]);
});

test("the game list agrees with the match result (one official score)", () => {
  for (const m of matches) {
    const games = A.gameList(m), res = matchResult(m.rallies, "A");
    assert.deepEqual(games.map((g) => [g.a, g.b]), res.games);
    assert.equal(games.reduce((n, g) => n + g.rallies.length, 0), m.rallies.length);
    for (const g of games) assert.equal(g.missing, Math.max(0, g.a + g.b - g.rallies.length));
  }
});

test("score flow: the rallies by game and the longest run of points", () => {
  const { sets, runs } = A.scoreFlow(jw);
  assert.deepEqual(Object.keys(sets), ["1", "2", "3"]);
  assert.ok(runs.A >= 1 && runs.B >= 1);
  const { runs: r2 } = A.scoreFlow({ rallies: [{ set: 1, winner: "A" }, { set: 1, winner: "A" }, { set: 1, winner: "B" }, { set: 1, winner: "A" }] });
  assert.deepEqual(r2, { A: 2, B: 1 });
});

test("the 3D rally: found by its clip name, with or without .mp4", () => {
  assert.equal(A.clipId("x.mp4"), "x");
  assert.equal(A.has3D({ clip: "x.mp4" }, "x"), true);
  assert.equal(A.has3D({ clip: "y.mp4" }, "x"), false);
  assert.equal(A.has3D({ clip: null }, "x"), false);
  assert.equal(A.has3D({ clip: "x" }, null), false);
  const f = A.find3D({ matches }, sample.rally.clip);
  assert.ok(f, "the sample's 3D rally is in matches.json");
  assert.equal(f.i, 0);
  assert.equal(f.r, matches[0].rallies[f.k]);
  assert.equal(A.find3D({ matches }, "no-such-clip"), null);
  assert.equal(A.find3D(null, "x"), null);
});

test("point stats: what one side wins is what the other loses", () => {
  for (const m of matches) {
    const a = A.pointStats(m, "A"), b = A.pointStats(m, "B");
    assert.equal(a.total, m.rallies.length);
    assert.equal(a.won + a.lost, a.total);
    assert.equal(a.won, b.lost);
    assert.equal(a.lost, b.won);
    const sum = (l) => l.reduce((x, [, n]) => x + n, 0);
    // a rally A lost ended in A's error or B's winner
    assert.equal(sum(a.errorReasons) + sum(a.oppWinners), a.lost);
    assert.equal(sum(a.winners) + sum(a.oppErrors), a.won);
    assert.deepEqual(a.winners, b.oppWinners);
    assert.equal(a.byLen.reduce((x, y) => x + y.n, 0), a.total);
    for (const v of [a.serveWin, a.recvWin, a.clutchWin]) assert.ok(v >= 0 && v <= 100);
  }
});

test("shot patterns: counts and win shares in range, most frequent first", () => {
  const p = A.patterns(jw, "A");
  assert.ok(p.pairs.length > 0 && p.pairs.length <= 8);
  for (let i = 1; i < p.pairs.length; i++) assert.ok(p.pairs[i - 1].n >= p.pairs[i].n);
  for (const x of [...p.pairs, ...p.best, ...p.worst]) assert.ok(x.w >= 0 && x.w <= 100 && / → /.test(x.k));
  for (const x of p.pairs) assert.ok(x.n >= 5);
});

test("footwork, fatigue and load: one entry per rally, numbers that make sense", () => {
  for (const p of ["A", "B"]) {
    const fw = A.footwork(jw, p);
    assert.ok(fw.reads.length > 0);
    for (const r of fw.reads) assert.ok(r.dt > 0.15 && r.d >= 0 && Number.isFinite(r.v));
    assert.ok(fw.stretched >= 0 && fw.stretched <= 100);
    const fa = A.fatigue(jw, p);
    assert.equal(fa.series.length, jw.rallies.length);
    assert.equal(fa.rollRec.length, jw.rallies.length);
    assert.deepEqual(fa.bySet.map((x) => x.s), [1, 2, 3]);
    const ld = A.load(jw, p);
    assert.equal(ld.series.length, jw.rallies.length);
    for (const x of ld.series) assert.ok(x.metres >= 0 && x.load >= x.metres);
    assert.ok(ld.peak.length <= 3);
    for (const f of ld.flags) assert.ok(["high", "watch"].includes(f.lvl) && typeof f.t === "string");
  }
});

test("a rally with no positions has no load", () => {
  const ld = A.load({ rallies: [{ i: 0, set: 1, rally: 1, shots: [{ p: "A", t: 0 }, { p: "B", t: 1 }] }] }, "A");
  assert.deepEqual(ld.series[0], { i: 0, set: 1, rally: 1, metres: 0, lunges: 0, cuts: 0, load: 0, shots: 2 });
});

test("the profile used for comparison and scouting", () => {
  const pr = A.profile(cw, "B");
  assert.equal(pr.rallies, cw.rallies.length);
  assert.equal(pr.won + pr.lost, pr.rallies);
  assert.ok(pr.shots > 0);
  for (const v of [pr.winPct, pr.smashShare, pr.attackShare, pr.serveShort]) assert.ok(v >= 0 && v <= 100);
  assert.ok(pr.mix.length <= 6 && pr.targets.length <= 3 && pr.weak.length <= 3);
});

test("where a moment happened: game, score from the player's side, rally", () => {
  assert.equal(hlWhere({ rally: { code: "1_02_01", i: 1 } }, t), "Game 1 · 2–1 · rally 2");
  assert.equal(hlWhere({ rally: { code: "1_02_01", i: 1 } }, t, "B"), "Game 1 · 1–2 · rally 2");
  assert.equal(hlWhere({ rally: { code: "3_21_19", i: 40 } }, (o) => o.zh), "第 3 局 · 21–19 · 第 41 回合");
  // no code: the game number and the score as written
  assert.equal(hlWhere({ rally: { set: 2, score: [5, 4], i: 0 } }, t), "Game 2 · 5–4 · rally 1");
  assert.equal(hlWhere({ rally: {} }, t), "");
  assert.equal(hlWhere(null, t), "");
});
