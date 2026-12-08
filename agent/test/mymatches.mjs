// The personal home's API (src/accounts.js): a player's own matches, this week's plan, court bookings, the extra
// profile fields, and the upload hook that adds a video uploaded while signed in to that account's matches.
// Its own data files; no model, no Telegram, no perception worker (a stub answers the upload).
//   node test/mymatches.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-mymatches-"));
process.env.ACCOUNTS_FILE = path.join(dir, "accounts.json");
process.env.STORE_FILE = path.join(dir, "players.json");
process.env.STORE_FLUSH_MS = "0";
const accounts = await import("../src/accounts.js");
const store = await import("../src/store.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const held = [];
accounts.useBookings((ids) => held.filter((b) => ids.includes(b.by)));
// the gateway's order: accounts, then the upload hook, then a stand-in for the perception route
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (await accounts.route(req, res, u, [ORIGIN])) return;
  accounts.watchUpload(req, res, u);
  if (u.pathname === "/api/perception" && req.method === "POST") {
    req.resume(); req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "u-20261208-abc123", position: 1 })); });
    return;
  }
  res.writeHead(404); res.end("{}");
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;

// test values only, generated for this run (fixture, not a real password)
const USER = `m${Date.now().toString(36)}`, PASS = "fixture-" + Math.random().toString(36).slice(2, 10);
let jar = "";
async function call(p, body, { raw } = {}) {
  const r = await fetch(base + p, body === undefined && !raw ? { headers: { cookie: jar } } :
    { method: "POST", headers: { "content-type": raw ? "video/mp4" : "application/json", cookie: jar, origin: ORIGIN }, body: raw ?? JSON.stringify(body) });
  const sc = r.headers.get("set-cookie");
  if (sc) jar = sc.split(";")[0].endsWith("=") ? "" : sc.split(";")[0];
  return { status: r.status, body: await r.json() };
}

console.log("signed out");
let r = await call("/api/account/home");
expect(r.status === 401, "the personal home needs a session");
r = await call("/api/perception?name=guest.mp4", undefined, { raw: Buffer.alloc(2000) });
expect(r.status === 200 && r.body.id, "a guest upload still goes through (nothing to link it to)");

console.log("matches");
r = await call("/api/account/signup", { username: USER, password: PASS, name: "Home Test", lang: "zh-TW" });
expect(r.status === 201 && r.body.user.matches === 0, "new account has no matches");
expect(r.body.user.lang === "zh-TW", "the account starts in the language the page was in");
r = await call("/api/account/home");
expect(r.status === 200 && Array.isArray(r.body.matches) && !r.body.matches.length && r.body.plan === null && Array.isArray(r.body.bookings), "home: no matches, no plan, a bookings list");
r = await call("/api/account/matches", { matches: [{ m: "sample", i: 0, side: "B" }, { m: "sample", i: 1, side: "B" }] });
expect(r.status === 200 && r.body.matches.length === 2 && r.body.matches.every((x) => x.side === "B"), "two sample matches claimed as side B");
r = await call("/api/account/matches", { m: "sample", i: 0, side: "A" });
expect(r.body.matches.length === 2 && r.body.matches.find((x) => x.i === 0).side === "A", "claiming again changes the side, no duplicate");
r = await call("/api/account/matches", { m: "../etc/passwd", i: 0, side: "A" });
expect(r.status === 400, "a match id that is not a plain id is refused");
r = await call("/api/account/matches", { m: "sample", i: 500 });
expect(r.status === 400, "an index out of range is refused");
r = await call("/api/account/matches", "sample");
expect(r.status === 400, "a body that is not an object is refused");

console.log("upload hook");
r = await call("/api/perception?name=club%20final.mp4", undefined, { raw: Buffer.alloc(2000) });
expect(r.status === 200 && r.body.id === "u-20261208-abc123", "the perception answer reaches the browser unchanged");
r = await call("/api/account/matches");
const up = r.body.matches.find((x) => x.m === "u-20261208-abc123");
expect(!!up && up.source === "upload" && up.side === null && up.title === "club final.mp4", "a signed-in upload becomes one of the account's matches, side not set yet");
r = await call("/api/account/matches", { m: "u-20261208-abc123", i: 0, side: "A" });
expect(r.body.matches.find((x) => x.m === "u-20261208-abc123").side === "A" && r.body.matches.find((x) => x.m === "u-20261208-abc123").title === "club final.mp4", "the player says which side they are; the title stays");
r = await call("/api/account/matches/remove", { m: "sample", i: 1 });
expect(r.status === 200 && r.body.matches.length === 2 && !r.body.matches.some((x) => x.m === "sample" && x.i === 1), "a match can be removed from the list");
r = await call("/api/account/matches/remove", { m: "sample", i: 1 });
expect(r.status === 404, "removing it twice says not found");

console.log("plan, profile, bookings");
const plan = { event: "Thailand Masters 2025", goals: [{ owner: "fitness", text: "Two rest days" }], days: [{ d: "Mon", kind: "court", min: 60, blocks: [["tactics", 30, "Rear-court defence"]] }, { d: "Tue", kind: "rest", min: 0, blocks: [] }] };
r = await call("/api/account/plan", { plan });
expect(r.status === 200 && r.body.plan.days.length === 2 && r.body.plan.goals[0].text === "Two rest days", "the week's plan is saved");
const pid = (await call("/api/account")).body.user.player;
expect(store.get(pid).plan?.days?.[0]?.blocks?.[0]?.[2] === "Rear-court defence", "the plan lives on the store player");
r = await call("/api/account/plan", { plan: { nothing: true } });
expect(r.status === 400, "an empty plan is refused");
r = await call("/api/account/profile", { hand: "left", level: "school", club: "  Taipei Shuttlers  " });
expect(r.body.user.hand === "left" && r.body.user.level === "school" && r.body.user.club === "Taipei Shuttlers", "handedness, level and club saved");
r = await call("/api/account/profile", { hand: "both", level: "pro" });
expect(r.body.user.hand === null && r.body.user.level === null, "unknown handedness or level is cleared, not stored");
held.push({ id: "b1", venue: "v1", court: 2, date: "2099-01-01", start: "19:00", end: "21:00", by: pid, status: "held" }, { id: "b2", by: "someone-else" });
r = await call("/api/account/home");
expect(r.body.bookings.length === 1 && r.body.bookings[0].id === "b1" && r.body.plan?.goals?.length === 1 && r.body.matches.length === 2, "home: own bookings only, the plan and the matches");

console.log("delete my data");
r = await call("/api/account/delete", { password: PASS });
expect(r.status === 200 && !store.get(pid), "deleting the account removes its player and plan");
const left = JSON.parse(fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8"));
expect(!JSON.stringify(left).includes("u-20261208-abc123"), "and its list of matches");

srv.close(); store.flush(); fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
