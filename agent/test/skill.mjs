// Unit test of the skill rating (src/skill.js) and its API under /api/account/skill (accounts.js), without the rest of
// the gateway: the rating update, a finished match's result from its rallies, a claimed sample match (as either
// side), an upload the analysis could not score (waits for the player to say who won), results the player enters
// (singles and doubles, with checks), the home page's summary, removing a result, and "delete my data".
//   node test/skill.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-skill-"));
process.env.ACCOUNTS_FILE = path.join(dir, "accounts.json");
process.env.STORE_FILE = path.join(dir, "players.json");
process.env.STORE_FLUSH_MS = "0";
process.env.GUARD = "off";
// the data the app ships (the sample's two finished matches), and one upload the analysis could not score
const data = path.join(dir, "data"), sample = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")), "../../web/public/data/matches.json");
fs.mkdirSync(path.join(data, "m", "u-20261201-abc123"), { recursive: true });
fs.copyFileSync(sample, path.join(data, "matches.json"));
fs.writeFileSync(path.join(data, "m", "u-20261201-abc123", "matches.json"), JSON.stringify({ matches: [{ names: { A: "Near player", B: "Far player" }, event: "Uploaded match", rallies: [{ set: 1, code: "1_00_00", score: [0, 0] }] }] }));
process.env.SKILL_DATA = data;
const accounts = await import("../src/accounts.js");
const skill = await import("../src/skill.js");
const store = await import("../src/store.js");
accounts.useSkill(skill);

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => { if (!(await accounts.route(req, res, new URL(req.url, "http://x"), [ORIGIN]))) { res.writeHead(404); res.end("{}"); } }).listen(0);
await new Promise((r) => srv.once("listening", r));
const base = `http://127.0.0.1:${srv.address().port}`;
let jar = "";
async function call(p, body) {
  const r = await fetch(base + p, body === undefined ? { headers: { cookie: jar } } : { method: "POST", headers: { "content-type": "application/json", cookie: jar, origin: ORIGIN }, body: JSON.stringify(body) });
  const sc = r.headers.get("set-cookie"); if (sc) jar = sc.split(";")[0];
  return { status: r.status, body: await r.json() };
}

console.log("the rating update");
let [[a], [b]] = skill.update([[{ mu: 25, sigma: 25 / 3 }], [{ mu: 25, sigma: 25 / 3 }]], [0, 1]);
expect(a.mu > 25 && b.mu < 25 && a.sigma < 25 / 3 && b.sigma < 25 / 3 && Math.abs(a.mu - 25 - (25 - b.mu)) < 1e-9, "the winner goes up, the loser down by as much, both get surer");
const d = skill.update([[{ mu: 25, sigma: 8 }, { mu: 25, sigma: 2 }], [{ mu: 25, sigma: 8 }, { mu: 25, sigma: 8 }]], [0, 1]);
expect(d[0][0].mu - 25 > d[0][1].mu - 25, "in doubles, the less certain partner moves more");
expect(Math.abs(skill.winChance([{ mu: 30, sigma: 2 }], [{ mu: 20, sigma: 2 }]) - 0.86) < 0.05, "a 10-point mu gap is about an 86% win chance");
const ms = skill.matchFile("sample");
expect(skill.resultOf(ms[0])?.winner === "A" && skill.resultOf(ms[0]).score === "21-15, 9-21, 21-15", "the sample match's result is read from its rallies (21-15, 9-21, 21-15)");
expect(skill.resultOf(skill.matchFile("u-20261201-abc123")[0]) === null, "an upload with no score has no result");

console.log("an account's rating");
let r = await call("/api/account/signup", { username: `s${Date.now().toString(36)}`, password: "fixture-" + Math.random().toString(36).slice(2, 10) });
expect(r.status === 201, "signed up");
r = await call("/api/account/skill");
expect(r.status === 200 && r.body.rating.games === 0 && r.body.rating.mu === 25 && r.body.rating.display === 25 && r.body.rating.provisional, "a new player starts at mu 25 (shown: display 25), provisional");
expect(r.body.reference.some((x) => x.name === "WANG Po Wei" && x.games === 2) && r.body.reference.at(-1).name === "WANG Po Wei", "the sample's pros are rated from its matches (WANG lost both: last)");
await call("/api/account/matches", { m: "sample", i: 0, side: "B" });
r = await call("/api/account/skill");
let h = r.body.history[0];
expect(r.body.rating.games === 1 && h.won === false && h.opponents[0] === "JEON Hyeok Jin" && h.score === "15-21, 21-9, 15-21", "a claimed sample match counts as side B: a loss to JEON, the score from B's side");
expect(r.body.reference.find((x) => x.name === "JEON Hyeok Jin").games === 1, "the claimed match is rated once, with the player in it");
await call("/api/account/matches", { m: "u-20261201-abc123", i: 0, side: "A", title: "Club night" });
r = await call("/api/account/skill");
expect(r.body.waiting.length === 1 && r.body.waiting[0].m === "u-20261201-abc123" && /enter who won/.test(r.body.waiting[0].why), "an upload with no score waits for the player to say who won");
r = await call("/api/account/skill/result", { m: "u-20261201-abc123", i: 0, won: true, score: "21-17, 21-19" });
expect(r.status === 201 && r.body.waiting.length === 0 && r.body.rating.games === 2 && r.body.history[0].opponents[0] === "unknown opponent", "after the player says they won, it counts (an unknown opponent)");
r = await call("/api/account/skill/result", { m: "sample", i: 1, won: true });
expect(r.status === 404, "a match that is not theirs is refused");

console.log("results the player enters");
r = await call("/api/account/skill/result", { opponent: "Amy", won: true, score: "21-15, 21-18", date: "2026-11-20" });
expect(r.status === 201 && r.body.rating.games === 3 && r.body.results.some((x) => x.opponents?.[0] === "Amy"), "a singles result is added");
const before = r.body.rating.mu;
r = await call("/api/account/skill/result", { opponents: ["Amy", "Ben"], partner: "Cleo", won: false, score: "18-21, 19-21" });
expect(r.status === 201 && r.body.rating.mu < before && r.body.history[0].partner === "Cleo", "a doubles loss lowers mu");
expect(r.body.history.filter((x) => x.source === "entered").every((x) => /^\d{4}-\d\d-\d\d$/.test(x.matchDate) && x.event === null) && r.body.history.filter((x) => x.m === "sample").every((x) => x.matchDate === "2025" && /2025/.test(x.event)),
  "history entries carry matchDate (an entered result: its day; a sample match: its event's year) and event");
expect(r.body.rating.display === +r.body.rating.mu.toFixed(1) && r.body.history.every((x) => x.display === +x.mu.toFixed(1)) && r.body.history[0].display === r.body.rating.display, "the shown rating (display) is mu to one decimal, in the header and every history entry");
expect((await call("/api/account/skill/result", { opponent: "Amy", won: "yes" })).status === 400, "won must be true or false");
expect((await call("/api/account/skill/result", { opponent: "Amy", won: true, score: "lots" })).status === 400, "a score must look like 21-15");
expect((await call("/api/account/skill/result", { opponents: ["Amy", "Ben"], won: true })).status === 400, "doubles needs a partner");
expect((await call("/api/account/skill/result", { won: true })).status === 400, "an opponent is needed");
expect((await call("/api/account/skill/result", { opponent: "Amy", won: true, date: "2099-01-01" })).status === 400, "a date in the future is refused");
r = await call("/api/account/home");
expect(r.status === 200 && r.body.skill?.rating.games === 4 && r.body.skill.recent.length === 4, "the home page has the rating and the latest games");
const amy = (await call("/api/account/skill")).body.results.find((x) => x.opponents?.[0] === "Amy" && !x.partner);
r = await call("/api/account/skill/result/remove", { id: amy.id });
expect(r.status === 200 && r.body.rating.games === 3, "a result can be removed");
expect((await call("/api/account/skill/result/remove", { id: "nope" })).status === 404, "an unknown result is 404");

console.log("delete my data");
const me = (await call("/api/account")).body.user;
expect(store.get(me.player)?.results?.length === 2, "the entered results live on the player in the store");
await call("/api/account/delete", { password: "wrong" });
const acc = JSON.parse(fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8"));
const u = Object.values(acc.users).find((x) => x.player === me.player);
accounts.remove(u);
expect(!store.get(me.player), "deleting the account deletes its results");
jar = "";
expect((await call("/api/account/skill")).status === 401, "signed out: 401");

srv.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
