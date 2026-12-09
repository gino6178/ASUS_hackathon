// The personal pages' pure modules: the match catalog (src/player/catalog.js), a player's numbers across matches
// (src/player/stats.js) and the badminton terms in both languages (src/player/terms.js), on the sample matches in
// public/data. Not covered here: catalog.loadRef (it fetches), and src/player/me.js and src/match/side.js, which read
// the browser's storage and location and import account.js, whose gateway address comes from Vite
// (import.meta.env.VITE_AGENT_URL), so they only load in the built app.
//   npm test        (node --test "test/*.test.mjs")
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "../src/player/catalog.js";
import { summarize, aggregate, ralliesFor, highlights } from "../src/player/stats.js";
import { shotName, reasonName, zoneName, styleName, errorKey, flagText, gameLabel } from "../src/player/terms.js";
import { load } from "../src/match/analytics.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => JSON.parse(fs.readFileSync(path.resolve(here, "../public/data", f), "utf8"));
const { matches } = read("matches.json");
const sample = read("sample.json");
const shots = { strokes: sample.match.strokes, players: sample.players };

test("the catalog: keys, sample metadata, uploads and their dates", () => {
  assert.equal(C.keyOf({ m: "sample", i: 1 }), "sample~1");
  assert.equal(C.keyOf({ m: "sample" }), "sample~0");
  assert.equal(C.metaOf({ m: "sample" }).year, 2025);
  assert.equal(C.metaOf({ m: "sample", i: 1 }).level, "labels");
  assert.equal(C.metaOf({ m: "nope" }), null);
  assert.equal(C.isUpload({ m: "u-20261201-abc123" }), true);
  assert.equal(C.isUpload({ m: "sample" }), false);
  assert.equal(C.dateOf({ m: "u-20261201-abc123" }), "2026-12-01");
  assert.equal(C.dateOf({ m: "sample", i: 1 }), "2024");
  assert.equal(C.dateOf({ m: "unknown" }), "");
  assert.equal(C.samplePlayer("WANG Po Wei").matches.length, 2);
  assert.equal(C.samplePlayer("nobody"), null);
  // every sample player's matches are in the catalog
  for (const p of C.SAMPLE_PLAYERS) for (const r of p.matches) assert.ok(C.metaOf(r), `${p.name}: ${C.keyOf(r)}`);
});

test("the catalog's links and pictures", () => {
  assert.equal(C.openHref({ m: "sample", i: 1, side: "B" }), "match?m=sample&i=1&p=B");
  assert.equal(C.openHref({ m: "sample" }), "match?m=sample");
  assert.equal(C.rallyHref({ m: "sample", side: "A" }, 5), "match?m=sample&p=A&tab=rallies&rally=5");
  assert.equal(C.thumbOf({ m: "sample" }), "/media/thumbs/match.jpg");
  assert.equal(C.thumbOf({ m: "u-20261201-abc123" }), "/media/thumbs/u-20261201-abc123.jpg");
  assert.equal(C.thumbOf({ m: "sample", i: 1 }), null);
  assert.equal(C.stillOf({ m: "sample" }, 92), "/media/thumbs/longest.jpg");
  assert.equal(C.stillOf({ m: "sample" }, 3), null);
});

test("one match's summary: the result from the player's side and the counts behind it", () => {
  const s = summarize({ ref: { m: "sample", i: 0, side: "B" }, m: matches[0], shots });
  assert.equal(s.me, "WANG Po Wei");
  assert.equal(s.opp, "JEON Hyeok Jin");
  assert.deepEqual(s.games.map((g) => [g.me, g.them]), [[15, 21], [21, 9], [15, 21]]);
  assert.equal(s.gw, 1);
  assert.equal(s.gl, 2);
  assert.equal(s.result, "lost");
  assert.equal(s.complete, true);
  assert.equal(s.rallies, matches[0].rallies.length);
  assert.equal(s.won + s.lost, s.rallies);
  assert.equal(s.date, "2025");
  assert.equal(s.level, "full");
  assert.ok(s.top >= s.smash, "the top shuttle speed is at least the median smash");
  // the same match from the other side
  const a = summarize({ ref: { m: "sample", i: 0, side: "A" }, m: matches[0], shots });
  assert.equal(a.result, "won");
  assert.equal(a.won, s.lost);
  // no side: no summary
  assert.equal(summarize({ ref: { m: "sample", i: 0 }, m: matches[0] }), null);
});

test("a summary reads the gateway's result when the list came from it", () => {
  const s = summarize({ ref: { m: "sample", i: 1, side: "B", result: { games: [[18, 21], [21, 15], [19, 21]], won: false, final: true } }, m: matches[1] });
  assert.equal(s.result, "lost");
  assert.deepEqual(s.games.map((g) => g.done), [true, true, true]);
  // an unfinished result from the gateway: no won or lost
  const u = summarize({ ref: { m: "sample", i: 1, side: "B", result: { games: [[18, 21], [5, 3]], won: null, final: false } }, m: matches[1] });
  assert.equal(u.result, null);
  assert.equal(u.gl, 1);
});

test("all matches together, and the rallies behind a number", () => {
  const list = [
    summarize({ ref: { m: "sample", i: 0, side: "B" }, m: matches[0], shots }),
    summarize({ ref: { m: "sample", i: 1, side: "B" }, m: matches[1] }),
  ];
  const all = aggregate(list);
  assert.equal(all.n, 2);
  assert.equal(all.matchesLost, 2);
  assert.equal(all.matchesWon, 0);
  assert.equal(all.rallies, matches[0].rallies.length + matches[1].rallies.length);
  assert.equal(all.won + all.lost, all.rallies);
  assert.deepEqual(all.trend.map((s) => s.date), ["2024", "2025"]);
  assert.equal(ralliesFor(list, "all").length, all.rallies);
  const won = ralliesFor(list, "won"), errors = ralliesFor(list, "error");
  assert.equal(won.length, all.nWinners);
  assert.equal(errors.length, all.nErrors);
  assert.ok(won.every((x) => x.won) && errors.every((x) => !x.won));
  const longest = ralliesFor(list, "longest");
  assert.ok(longest.length <= 12);
  for (let i = 1; i < longest.length; i++) assert.ok(longest[i - 1].shots >= longest[i].shots);
  // the load ranking reads the same load numbers as match/analytics.js
  const top = ralliesFor(list, "load")[0];
  assert.equal(top.load, Math.max(...list.flatMap((s) => load(s.m, s.p).series.map((x) => x.load))));
  const h = highlights(list);
  assert.ok(h.length > 0 && h.length <= 8);
  assert.equal(new Set(h.map((x) => x.s.key + x.idx)).size, h.length, "no rally twice");
});

test("terms in English pass through; in Traditional Chinese they are translated", () => {
  assert.equal(shotName("Net shot", "en"), "Net shot");
  assert.equal(shotName("Net shot", "zh-TW"), "網前小球");
  assert.equal(shotName("Lift → Smash", "zh-TW"), "挑球 → 殺球");
  assert.equal(shotName("Something new", "zh-TW"), "Something new");
  assert.equal(shotName(null, "zh-TW"), null);
  assert.equal(reasonName("net", "en"), "Into the net");
  assert.equal(reasonName("net", "zh-TW"), "掛網");
  assert.equal(reasonName("other", "zh-TW"), "other");
  assert.equal(zoneName("rear backhand", "zh-TW"), "後場反手區");
  assert.equal(zoneName("mid-center", "zh-TW"), "中場中路");
  assert.equal(zoneName("mid center", "en"), "mid middle");
  assert.equal(zoneName("odd zone", "zh-TW"), "odd zone");
  assert.equal(styleName("attacker", "zh-TW"), "進攻型");
  assert.equal(styleName("attacker", "en"), "attacker");
  assert.equal(errorKey("Clear · out", "zh-TW"), "高遠球 · 出界");
  assert.equal(errorKey("Clear", "zh-TW"), "高遠球");
  assert.equal(gameLabel("Game 3, 16-12", "zh-TW"), "第 3 局 · 16-12");
  assert.equal(gameLabel("Game 3 · 16–12", "en"), "Game 3 · 16–12");
});

test("every load flag analytics.js writes has a Chinese version", () => {
  const flags = [
    "Game 2, rally 14: 31 shots, 58 m, 4 lunges and 3 sharp cuts in one point.",
    "Game 1, rally 3: 12 shots, 20 m, 1 lunge and 1 sharp cut in one point.",
    "Load per rally is 22% higher in the last third of the match than in the first.",
    "Front-court lunges per rally rose from 0.8 in game 1 to 1.4 in game 3: the knee takes most of that load.",
  ];
  for (const f of flags) {
    assert.equal(flagText(f, "en"), f);
    assert.notEqual(flagText(f, "zh-TW"), f, f);
  }
  // and the flags of the sample matches themselves
  for (const m of matches) for (const p of ["A", "B"]) for (const f of load(m, p).flags) assert.notEqual(flagText(f.t, "zh-TW"), f.t, f.t);
  assert.equal(flagText("Something else.", "zh-TW"), "Something else.");
});
