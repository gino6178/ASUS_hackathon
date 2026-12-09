// A match's result, one rule for the chat's match card, the skill rating and the account's match list
// (skill.matchResult): each game's score after its last rally (the rally code), a missed final point inferred, an
// unfinished game left unfinished, best of three, and always from the viewing player's side. Both sample matches,
// from both sides, through the chat (a guest's picked player) and through /api/account/matches.
//   node test/match_result.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-result-"));
Object.assign(process.env, { ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), GUARD: "off", AGENT_ROUTE_LLM: "off" });
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
process.env.SKILL_DATA = path.resolve(here, "../../web/public/data");
const skill = await import("../src/skill.js");
const accounts = await import("../src/accounts.js");
accounts.useSkill(skill);
const agent = await import("../src/agent/agent.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log("The rule:");
const [jw, cw] = skill.matchFile("sample");
expect(same(skill.matchResult(jw, "B"), { games: [[15, 21], [21, 9], [15, 21]], won: false, final: true }), "JEON vs WANG, from WANG: 15-21, 21-9, 15-21, a loss");
expect(same(skill.matchResult(jw, "A"), { games: [[21, 15], [9, 21], [21, 15]], won: true, final: true }), "JEON vs WANG, from JEON: 21-15, 9-21, 21-15, a win");
// the rally codes (the score after each rally) end games 1-3 at 21-18, 15-21, 21-19; the shown score lags them
expect(same(skill.matchResult(cw, "B"), { games: [[18, 21], [21, 15], [19, 21]], won: false, final: true }), "CHOU vs WANG, from WANG: 18-21, 21-15, 19-21, a loss (the codes end game 3 at 21-19)");
expect(same(skill.matchResult(cw, "A"), { games: [[21, 18], [15, 21], [21, 19]], won: true, final: true }), "CHOU vs WANG, from CHOU: a win");
expect(skill.resultOf(jw)?.score === "21-15, 9-21, 21-15" && skill.resultOf(jw).winner === "A", "resultOf (the rating) reads the same rule, from side A");
// no codes: the shown score, a missed final point inferred, an unfinished game left so
const R = (set, score, winner) => ({ set, score, winner });
const missed = { rallies: [R(1, [20, 15], "A"), R(2, [9, 20], "B"), R(3, [20, 14], "A")] };
const m1 = skill.matchResult(missed, "B");
expect(same(m1.games, [[15, 21], [21, 9], [14, 21]]) && m1.won === false && m1.final && m1.inferred, "a game's missed final point is added when its last winner was one point from the end (inferred)");
const open = { rallies: [R(1, [21, 18], "A"), R(2, [15, 21], "B"), R(3, [19, 19], "A")] };
const m2 = skill.matchResult(open, "A");
expect(same(m2.games, [[21, 18], [15, 21], [19, 19]]) && m2.won === null && m2.final === false && same(m2.unfinished, [3]), "a game at 19-19 is unfinished: no winner, final false");
expect(skill.resultOf(open) === null, "an unsettled match gives the rating no result");
expect(skill.matchResult({ rallies: [] }) === null, "no scored rally: no result");

const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => { const u = new URL(req.url, "http://x"); if (await accounts.route(req, res, u, [ORIGIN])) return; if (await agent.route(req, res, u, [ORIGIN])) return; res.writeHead(404); res.end("{}"); }).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = () => { const jar = {}; return async (p, body) => {
  const r = await fetch(base + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json", origin: ORIGIN } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body ? JSON.stringify(body) : undefined });
  for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const [k, v] = kv.split("="); jar[k] = v; }
  return r.json(); }; };
try {
  console.log("\nThe chat's match card:");
  const g = browser();
  let r = await g("/api/agent/message", { text: "我上一場打得怎樣？", lang: "zh-TW" });
  let mc = r.reply.cards[0];
  expect(mc.type === "match" && mc.score === "15-21, 21-9, 15-21" && mc.won === false && same(mc.result, { games: [[15, 21], [21, 9], [15, 21]], won: false, final: true }) && /^.*輸 15-21, 21-9, 15-21/.test(r.reply.text),
    "a guest (the demo player is WANG, side B): 輸 15-21, 21-9, 15-21");
  r = await g("/api/agent/message", { text: "How did my last match go?", lang: "en", side: "A" });
  mc = r.reply.cards[0];
  expect(mc.score === "21-15, 9-21, 21-15" && mc.won === true && /Won 21-15/.test(r.reply.text), "a guest who picked JEON (side: A): won 21-15, 9-21, 21-15");
  r = await g("/api/agent/message", { text: "how did I play" });
  expect(r.reply.cards[0].won === true, "the picked side is kept on the guest's thread");

  console.log("\nThe account's match list:");
  const a = browser();
  await a("/api/account/signup", { username: "wangfan", password: "a-long-password", name: "Fan" });
  let l = await a("/api/account/matches", { matches: [{ m: "sample", i: 0, side: "B" }, { m: "sample", i: 1, side: "A" }] });
  l = await a("/api/account/matches");
  const m0 = l.matches.find((x) => x.m === "sample" && x.i === 0);
  expect(m0 && same(m0.result, { games: [[15, 21], [21, 9], [15, 21]], won: false, final: true }), "/api/account/matches: the claimed match carries result from the claimed side (B: a loss)");
  const home = await a("/api/account/home");
  expect(home.matches.find((x) => x.m === "sample" && x.i === 0)?.result?.won === false, "/api/account/home lists the same result");
  r = await a("/api/agent/message", { text: "我上一場打得怎樣？" });
  // "the last match" is the newest by its date (cards.js lastMatch), not the last one claimed
  const byDate = (o) => String(skill.matchDateOf(o.m, skill.matchFile(o.m)?.[o.i ?? 0]) ?? "");
  const last = [...l.matches].sort((a, b) => byDate(b).localeCompare(byDate(a)))[0];
  expect(same(r.reply.cards[0].result, skill.matchResult(skill.matchFile(last.m)[last.i], last.side || "A")), "the chat's card and the account's list agree for a signed-in player");
} finally { srv.close(); }
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
