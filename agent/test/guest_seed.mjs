// "Try the demo" as a simulated account (src/agent/agent.js seed, weekplan.js): a fresh guest who picked WANG Po Wei
// gets, from the system's own output, a provisional rating with its history (his two sample losses), the round
// table's 7-day week, one confirmed 約球 game coming up and one from last week waiting for its score. A second visit
// changes nothing; clearing the conversation (a fresh demo) seeds again; another sample player seeds for that player.
// WEEKPLAN=off (the default here) skips the round table's week (it needs the app and the model: run on the station
// with WEEKPLAN=on, which makes it once into a fresh WEEK_FILE).
//   node test/guest_seed.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-seed-"));
const withPlan = process.env.WEEKPLAN === "on";
Object.assign(process.env, { ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), WEEK_FILE: path.join(dir, "weeks.json"), GUARD: "off", AGENT_ROUTE_LLM: "off", WEEKPLAN: withPlan ? "on" : "off" });
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
process.env.SKILL_DATA = path.resolve(here, "../../web/public/data");
const accounts = await import("../src/accounts.js");
accounts.useSkill(await import("../src/skill.js"));
const agent = await import("../src/agent/agent.js");
const weekplan = await import("../src/agent/weekplan.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => { const u = new URL(req.url, "http://x"); if (await accounts.route(req, res, u, [ORIGIN])) return; if (await agent.route(req, res, u, [ORIGIN])) return; res.writeHead(404); res.end("{}"); }).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = () => { const jar = {}; return async (p, body) => {
  const r = await fetch(base + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json", origin: ORIGIN } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body ? JSON.stringify(body) : undefined });
  for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const [k, v] = kv.split("="); jar[k] = v; }
  return r.json(); }; };
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const WANG = { player: "WANG Po Wei", matches: [{ m: "sample", i: 0, side: "B" }, { m: "sample", i: 1, side: "B" }], lang: "zh-TW" };

try {
  console.log("A fresh demo guest (WANG Po Wei):");
  const g = browser();
  await g("/api/agent/thread");
  let h = await g("/api/agent/home", WANG);
  const r = h.skill?.rating;
  expect(h.guest === true && h.player?.name === "WANG Po Wei" && h.matches.length === 2, "the guest plays as the sample player: his two matches");
  expect(r && r.display === +r.mu.toFixed(1) && typeof r.ordinal === "number" && typeof r.ordinalRaw === "number" && r.provisional === true && r.games === 2 && r.wins === 0 && r.losses === 2,
    `a provisional rating from his sample results: shown ${r?.display} (= mu to one decimal; ordinal ${r?.ordinal}, raw ${r?.ordinalRaw} kept), 0-2`);
  expect(h.skill.history.length === 2 && h.skill.history.every((x) => x.won === false && x.display === +x.mu.toFixed(1)) && h.skill.history[0].display === r.display && h.skill.recent.length === 2,
    "history[] for the trend: his two losses (CHOU, JEON), each with display = mu, the newest equal to the header");
  expect(JSON.stringify(h.skill.history.map((x) => [x.matchDate, x.opponents[0], /\d{4}/.exec(x.event)?.[0]])) === JSON.stringify([["2025", "JEON Hyeok Jin", "2025"], ["2024", "CHOU Tien Chen", "2024"]]),
    "history[] is ordered by the matches' own dates (newest first), each with matchDate, event and opponents: vs JEON · 2025, vs CHOU · 2024");
  expect(h.matches.every((x) => x.result?.won === false && x.result.final), "his matches carry their results (both lost)");
  const games = h.games, future = games.filter((x) => x.date >= today), past = games.filter((x) => x.date < today);
  expect(games.length === 2 && games.every((x) => x.status === "confirmed"), "two 約球 games, both confirmed");
  expect(future.length === 1 && future[0].players.length >= 2 && future[0].players.find((p) => p.host)?.provisional === true, `one coming up: ${future[0]?.date} ${future[0]?.start} at ${future[0]?.venue}`);
  expect(past.length === 1 && !past[0].result, `one from last week waiting for its score: ${past[0]?.date} ${past[0]?.start}`);
  expect(games.every((x) => x.players.filter((p) => !p.host && !p.friend).every((p) => p.id.startsWith("club:"))), "the other players are the simulated club's members");
  expect(past[0]?.awaitingResult === true && future[0]?.awaitingResult === false && games.every((x) => x.seeded === true), "awaitingResult marks the one to ask 「輸入比分」 for; both are marked seeded");
  expect(same(h.seeded?.games?.slice().sort(), games.map((x) => x.id).sort()), "the seed lists its games");
  if (withPlan) {
    console.log("  (the round table's week: one real run, then cached)");
    const t0 = Date.now(), week = await weekplan.waitFor("WANG Po Wei", "zh-TW");
    console.log(`  round table run: ${Math.round((Date.now() - t0) / 1000)} s, ${JSON.stringify(weekplan.stats)}`);
    h = await g("/api/agent/home", WANG);
    expect(week && h.plan?.days?.length === 7 && h.plan.days.every((d) => d.d && d.kind && Array.isArray(d.blocks)) && h.plan.goals?.length && !h.planPending, "a 7-day week from the round table, with its goals");
    const g2 = browser(); await g2("/api/agent/thread");
    const runs = weekplan.stats.runs, h2 = await g2("/api/agent/home", WANG);
    expect(h2.plan?.days?.length === 7 && weekplan.stats.runs === runs && JSON.stringify(h2.plan) === JSON.stringify(h.plan), "another guest gets the cached week: no second run");
  } else expect(h.plan === null && h.planPending === true, "without the round table here: plan null, planPending true");

  console.log("\nA second visit, the same guest:");
  const again = await g("/api/agent/home", WANG);
  expect(same(again.games.map((x) => x.id).sort(), games.map((x) => x.id).sort()) && again.seeded.at === h.seeded.at, "nothing is seeded twice: the same two games, the same seed");
  const read = await g("/api/agent/home");
  expect(read.games.length === 2 && read.skill.rating.games === 2, "GET /api/agent/home reads the same without seeding");
  expect((await g("/api/play/games")).games.length === 2, "/api/play/games lists the two games");

  console.log("\nThe score for last week's game:");
  const said = await g("/api/agent/message", { text: "我們贏了 21-18 21-17", lang: "zh-TW" });
  const played = (await g("/api/play/games")).games;
  expect(said.intent === "result" && played.find((x) => x.id === past[0].id)?.status === "played" && played.find((x) => x.id === future[0].id)?.status === "confirmed",
    "「我們贏了 21-18 21-17」 in the chat scores last week's game, not the coming one");
  const after = await g("/api/agent/home");
  expect(after.skill.rating.games === 3 && after.skill.history.length === 3 && after.skill.rating.wins === 1, "the rating counts it: 3 games, 1 win");

  console.log("\nA fresh demo (the conversation cleared):");
  await g("/api/agent/thread/clear", {});
  const fresh = await g("/api/agent/home", WANG);
  expect(fresh.games.length === 2 && fresh.games.every((x) => !games.some((y) => y.id === x.id)) && fresh.seeded.at > h.seeded.at, "seeded again: two new games, the old ones gone");

  console.log("\nAnother sample player:");
  const j = browser(); await j("/api/agent/thread");
  const jh = await j("/api/agent/home", { player: "JEON Hyeok Jin", matches: [{ m: "sample", i: 0, side: "A" }], lang: "en" });
  expect(jh.skill.rating.wins === 1 && jh.skill.rating.provisional && jh.games.length === 2, `JEON: 1-0, provisional (shown ${jh.skill.rating.display}), two games`);
  const sw = await g("/api/agent/home", { player: "JEON Hyeok Jin", matches: [{ m: "sample", i: 0, side: "A" }], lang: "en" });
  expect(sw.player.name === "JEON Hyeok Jin" && sw.games.length === 2 && sw.games.every((x) => !fresh.games.some((y) => y.id === x.id)), "a guest who switches player is seeded for the new one");
  const bad = await j("/api/agent/home", { player: "X", matches: [{ m: "../etc", i: 0 }] });
  expect(bad.player?.name === "JEON Hyeok Jin", "a request with no real match seeds nothing new");
  const acc = browser(); await acc("/api/account/signup", { username: "seedacct", password: "a-long-password" });
  expect((await acc("/api/agent/home", WANG)).guest === false, "a signed-in account is not seeded (its home is /api/account/home)");
} finally { srv.close(); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
