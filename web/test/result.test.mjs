// The match-result rule (src/player/result.js), the one rule the web pages and the gateway share: edge cases on
// small made-up matches, and the gateway's own reading of it (agent/src/skill.js imports this same file) giving the
// same result on both sample matches from both sides.
//   npm test        (node --test "test/*.test.mjs")
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gameDone, gamesOf, settle, matchResult, fromGateway, scoreLine } from "../src/player/result.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(here, "../public/data");
const matches = JSON.parse(fs.readFileSync(path.join(DATA, "matches.json"), "utf8")).matches;
const R = (set, score, winner, code) => ({ set, score, winner, ...(code ? { code } : {}) });

test("a game is over at 21 by two, or at 30", () => {
  assert.equal(gameDone(21, 19), true);
  assert.equal(gameDone(21, 20), false);
  assert.equal(gameDone(22, 20), true);
  assert.equal(gameDone(29, 28), false);
  assert.equal(gameDone(30, 29), true);
  assert.equal(gameDone(15, 21), true);
  assert.equal(gameDone(0, 0), false);
});

test("the sample matches: each game's score from its last rally's code, from either side", () => {
  const [jw, cw] = matches;
  assert.deepEqual(matchResult(jw.rallies, "A"), { games: [[21, 15], [9, 21], [21, 15]], done: [true, true, true], final: true, won: true });
  assert.deepEqual(matchResult(jw.rallies, "B"), { games: [[15, 21], [21, 9], [15, 21]], done: [true, true, true], final: true, won: false });
  // the codes end game 3 at 21-19; the shown score lags them
  assert.deepEqual(matchResult(cw.rallies, "A"), { games: [[21, 18], [15, 21], [21, 19]], done: [true, true, true], final: true, won: true });
  assert.deepEqual(matchResult(cw.rallies, "B"), { games: [[18, 21], [21, 15], [19, 21]], done: [true, true, true], final: true, won: false });
});

test("no side given reads from side A", () => {
  assert.deepEqual(matchResult(matches[0].rallies), matchResult(matches[0].rallies, "A"));
});

test("a code wins over a lagging score", () => {
  const rs = [R(1, [20, 18], "A", "1_21_18"), R(2, [0, 21], "B", "2_0_21"), R(3, [20, 5], "A", "3_21_5")];
  assert.deepEqual(settle(rs, "A").games, [[21, 18], [0, 21], [21, 5]]);
});

test("a missed final point is inferred from the last rally's winner", () => {
  const rs = [R(1, [20, 15], "A"), R(2, [9, 20], "B"), R(3, [20, 14], "A")];
  const r = settle(rs, "B");
  assert.deepEqual(r.games, [[15, 21], [21, 9], [14, 21]]);
  assert.equal(r.won, false);
  assert.equal(r.final, true);
  assert.equal(r.inferred, true);
  assert.deepEqual(matchResult(rs, "B"), { games: [[15, 21], [21, 9], [14, 21]], done: [true, true, true], final: true, won: false });
});

test("a point is not inferred when one more point would not end the game", () => {
  const g = gamesOf([R(1, [19, 18], "A")]);
  assert.deepEqual(g, [{ a: 19, b: 18, final: false, inferred: false, winner: null }]);
});

test("an unfinished game: no winner, not final", () => {
  const rs = [R(1, [21, 18], "A"), R(2, [15, 21], "B"), R(3, [19, 19], "A")];
  const r = settle(rs, "A");
  assert.equal(r.won, null);
  assert.equal(r.final, false);
  assert.deepEqual(r.unfinished, [3]);
  assert.deepEqual(matchResult(rs, "A"), { games: [[21, 18], [15, 21], [19, 19]], done: [true, true, false], final: false, won: null });
});

test("games are read in game order, whatever order the rallies come in", () => {
  const rs = [R(2, [10, 21], "B"), R(1, [21, 10], "A"), R(3, [21, 3], "A")];
  assert.deepEqual(settle(rs, "A").games, [[21, 10], [10, 21], [21, 3]]);
});

test("rallies with no game number, or no code and no score, do not count", () => {
  assert.equal(settle([{ winner: "A", score: [21, 0] }]), null);
  assert.equal(settle([{ set: 1, winner: "A" }]), null);
  assert.equal(settle([]), null);
  assert.equal(settle(undefined), null);
  assert.deepEqual(matchResult([]), { games: [], done: [], final: false, won: null });
});

test("the gateway's result in the web pages' shape", () => {
  assert.deepEqual(fromGateway({ games: [[21, 15], [9, 21], [21, 15]], won: true, final: true }), { games: [[21, 15], [9, 21], [21, 15]], done: [true, true, true], final: true, won: true });
  assert.deepEqual(fromGateway({ games: [[21, 15], [5, 3]], won: null, final: false }), { games: [[21, 15], [5, 3]], done: [true, false], final: false, won: null });
  // won is only read when the match is final
  assert.equal(fromGateway({ games: [], won: true, final: false }).won, null);
  assert.deepEqual(fromGateway({}), { games: [], done: [], final: false, won: null });
});

test("the score line", () => {
  assert.equal(scoreLine([[21, 15], [9, 21]]), "21–15 · 9–21");
  assert.equal(scoreLine([[21, 15], [9, 21]], ", "), "21–15, 9–21");
  assert.equal(scoreLine(undefined), "");
});

test("the gateway (agent/src/skill.js) gives the same result: both sample matches, from both sides", async () => {
  // skill.js opens the player store when it loads: point it at an empty temporary file, and at this checkout's data
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-webtest-"));
  Object.assign(process.env, { STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", SKILL_DATA: DATA });
  const skill = await import("../../agent/src/skill.js");
  const fromFile = skill.matchFile("sample");
  assert.equal(fromFile.length, matches.length);
  for (const [i, m] of matches.entries()) {
    for (const side of ["A", "B"]) {
      const gw = skill.matchResult(m, side);
      assert.deepEqual(gw, settle(m.rallies, side), `match ${i}, side ${side}: the same rule`);
      assert.deepEqual(fromGateway(gw), matchResult(m.rallies, side), `match ${i}, side ${side}: the gateway's result read by the web pages`);
    }
    const r = skill.resultOf(m), a = matchResult(m.rallies, "A");
    assert.equal(r.winner, a.won ? "A" : "B", `match ${i}: resultOf's winner`);
    assert.equal(r.score, scoreLine(a.games, ", ").replace(/–/g, "-"), `match ${i}: resultOf's score`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
