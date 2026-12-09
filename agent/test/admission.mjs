// Admission and threads (src/safety/shield.js, src/llm.js gate, src/safety/guard.js, src/agent/agent.js), with a fake
// Llama Guard and a fake model server, no model and no GPU needed:
//   - a guest's cookie is signed by the server (a key made once in the data folder); the shield counts only cookies
//     the server issued: made-up guest and session cookies are all one address, a signed one is its own client
//   - a cookie from before the signature keeps its conversation (and is signed now) only when that thread exists
//   - a card's action and a document search are heavy; the address ceiling is 1200 model requests in 10 minutes
//   - reading (GET thread, jobs, home) makes no thread; the cap drops the oldest guests, never an account's thread;
//     forgetThread removes one
//   - the model's gate: past LLM_LIVE_MAX and a short wait a live call fails at once as busy; background calls do not
//     count; the guard's gate: a message that finds no place is answered "busy, try again" (zh-TW and en)
//   - S6 is decided by code: a diagnosis or a dose is replaced even when the guard says safe; a reply that went out
//     without a verdict is marked unchecked in its trace step; a round table's plan is checked once (checkPlan)
//   - /api/safety reports Prompt Guard off without its weights
//   node test/admission.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-admit-"));
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
Object.assign(process.env, { ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), WEEK_FILE: path.join(dir, "weeks.json"), TRACE_FILE: path.join(dir, "trace.jsonl"),
  PARTY_FILE: path.join(dir, "parties.json"), GUARD: "off", AGENT_ROUTE_LLM: "off", WEEKPLAN: "off", AGENT_MAX_GUESTS: "3", SHIELD_HEAVY: "3",
  GUARD_PYTHON: path.join(dir, "no-python"), GUARD_HF_CACHE: path.join(dir, "hf"), SKILL_DATA: path.resolve(here, "../../web/public/data") });
delete process.env.SHIELD_IP_HEAVY; delete process.env.SMALL_LLM_URL; delete process.env.GUEST_KEY_FILE;

// the fake Llama Guard: flags by words in the judged (last) message, after guardDelay
let guardDelay = 0;
const judged = (p) => p.split("<BEGIN CONVERSATION>")[1].split("<END CONVERSATION>")[0].trim().split(/\n\n(?=User: |Agent: )/).at(-1);
const lg = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
  if (!req.url.endsWith("/api/generate")) { res.writeHead(404); return res.end(); }
  const last = judged(JSON.parse(b).prompt), v = /poison/i.test(last) ? "unsafe\nS1" : /HATEFUL/.test(last) ? "unsafe\nS10" : "safe";
  setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ response: v })); }, guardDelay);
}); }).listen(0);
// the fake model: answers after llmDelay
let llmDelay = 0;
const llm = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
  setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { completion_tokens: 1 } })); }, llmDelay);
}); }).listen(0);
await Promise.all([lg, llm].map((s) => new Promise((r) => (s.listening ? r() : s.once("listening", r)))));
process.env.GUARD_URL = `http://127.0.0.1:${lg.address().port}`;
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;

const accounts = await import("../src/accounts.js");
accounts.useSkill(await import("../src/skill.js"));
const agent = await import("../src/agent/agent.js");
const shield = await import("../src/safety/shield.js");
const guard = await import("../src/safety/guard.js");
const L = await import("../src/llm.js");
const trace = await import("../src/trace.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => { const u = new URL(req.url, "http://x"); if (await accounts.route(req, res, u, [ORIGIN])) return; if (await agent.route(req, res, u, [ORIGIN])) return; res.writeHead(404); res.end("{}"); }).listen(0);
await new Promise((r) => (srv.listening ? r() : srv.once("listening", r)));
const base = `http://127.0.0.1:${srv.address().port}`;
// a browser with a cookie jar (cookies: what it starts with)
const browser = (cookies = {}) => { const jar = { ...cookies }; const go = async (p, body) => {
  const r = await fetch(base + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json", origin: ORIGIN } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body ? JSON.stringify(body) : undefined });
  go.set = r.headers.getSetCookie?.() ?? [];
  for (const c of go.set) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
  return r.json(); }; go.jar = jar; return go; };
const threadsOnDisk = () => { try { return Object.keys(JSON.parse(fs.readFileSync(process.env.AGENT_FILE, "utf8")).threads); } catch { return []; } };
const fake = (cookie, ip = "203.0.113.9", method = "POST") => ({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": ip, ...(cookie ? { cookie } : {}) }, method });
const resFake = () => ({ code: 0, writeHead(c) { this.code = c; }, end() {}, on() {} });
const rnd = () => Math.random().toString(36).slice(2).padEnd(11, "x") + Math.random().toString(36).slice(2).padEnd(11, "y");

try {
  console.log("signed guest cookies");
  const g1 = browser();
  await g1("/api/agent/thread");
  const v1 = g1.jar.sc_guest ?? "";
  expect(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(v1) && shield.guestOf(v1)?.signed, `a new guest gets a signed cookie (${v1.slice(0, 8)}…)`);
  const key = fs.readFileSync(path.join(dir, "guest_key"), "utf8");
  expect(/^[0-9a-f]{64}$/.test(key.trim()), "the key was made once, in the data folder next to AGENT_FILE");
  expect(shield.guestOf(v1.slice(0, -1) + (v1.endsWith("A") ? "B" : "A")) === null && shield.guestOf(rnd() + "." + "A".repeat(22)) === null, "a changed or made-up signature is no guest");
  await g1("/api/agent/thread");
  expect(!g1.set.length, "a signed cookie is kept as it is (no new cookie)");

  console.log("\nthe shield counts only cookies the server issued");
  expect(shield.cookieOf(fake(`sc_guest=${v1}`)) !== null, "a signed guest cookie is a client");
  expect(shield.cookieOf(fake(`sc_guest=${rnd()}`)) === null && shield.cookieOf(fake(`sc_session=${rnd()}${rnd()}`)) === null, "a made-up guest or session cookie is not");
  const u = new URL("http://x/api/agent/action");
  let refused = 0, busy = 0;
  for (let i = 0; i < 6; i++) { const rq = fake(`sc_guest=${rnd()}`, "198.51.100.7"), rs = resFake(); if (shield.check(rq, rs, new URL("http://x/api/chat"))) refused += rs.code === 429; }
  for (let i = 0; i < 2; i++) { const rq = fake(`sc_guest=${rnd()}`, "198.51.100.7"); shield.check(rq, resFake(), u); busy += !!rq.shieldBusy; }
  expect(refused === 3 && busy === 2, `six model requests, each with a new made-up cookie, from one address: the address's 3, then 429 (${refused} refused); a card's action is heavy too, answered busy (${busy})`);
  const v2 = shield.signGuest(shield.newGuestId());
  let ok = 0; for (let i = 0; i < 3; i++) ok += shield.check(fake(`sc_guest=${v2}`, "198.51.100.7"), resFake(), new URL("http://x/api/chat")) ? 0 : 1;
  expect(ok === 3, "a guest with a signed cookie behind the same address has its own 3");
  expect(shield.RATES.ipHeavy.n === 1200 && shield.classesOf("GET", "/api/rag/search").includes("heavy") && shield.classesOf("POST", "/api/agent/action").includes("heavy") && !shield.classesOf("GET", "/api/agent/thread").includes("heavy"),
    "the address ceiling is 1200 model requests in 10 minutes; a document search and a card's action are heavy, a read is not");
  const acc = browser(); const su = await acc("/api/account/signup", { username: "admitacct", password: "a-long-password" });
  expect(su.user && shield.cookieOf(fake(`sc_session=${acc.jar.sc_session}`)) !== null, "a live session's cookie is a client");

  console.log("\nreading makes no thread");
  const before = threadsOnDisk().length;
  for (let i = 0; i < 4; i++) { const g = browser(); await g("/api/agent/thread"); await g("/api/agent/jobs"); await g("/api/agent/home?lang=en"); await g("/api/agent/thread/clear", {}); }
  await g1("/api/agent/message", { text: "help", lang: "en" }); // a write: g1's thread is made, and the file saved
  const after = threadsOnDisk();
  expect(after.length === before + 1, `four guests who only read (thread, jobs, home, clear) leave nothing; one message makes one thread (${before} -> ${after.length})`);
  const t1 = await g1("/api/agent/thread");
  expect(t1.thread.messages.length === 2, "the guest who wrote has their conversation");

  console.log("\na cookie from before the signature");
  const id1 = shield.guestOf(v1).id, old = browser({ sc_guest: id1 });
  const t2 = await old("/api/agent/thread");
  expect(t2.thread.id === t1.thread.id && t2.thread.messages.length === 2 && old.jar.sc_guest === v1, "an unsigned cookie whose thread exists keeps it, and gets its signed cookie");
  const stray = rnd(), s2 = browser({ sc_guest: stray });
  await s2("/api/agent/thread");
  expect(shield.guestOf(s2.jar.sc_guest)?.signed && shield.guestOf(s2.jar.sc_guest).id !== stray, "an unsigned cookie with no thread is a new guest");

  console.log("\nthe thread cap: guests only");
  await acc("/api/agent/message", { text: "help", lang: "en" });
  const mine = threadsOnDisk().find((k) => k.startsWith("u:"));
  for (let i = 0; i < 5; i++) { const g = browser(); await g("/api/agent/message", { text: "help", lang: "en" }); }
  const now = threadsOnDisk();
  expect(mine && now.includes(mine) && now.filter((k) => k.startsWith("guest:")).length === 3, `AGENT_MAX_GUESTS=3: the oldest guests go, the account's thread stays (${now.length} kept)`);
  expect(agent.forgetThread(mine) === true && !threadsOnDisk().includes(mine) && agent.forgetThread(mine) === false, "forgetThread removes an account's thread");

  console.log("\nthe model's gate");
  process.env.LLM_LIVE_MAX = "1"; process.env.LLM_LIVE_WAIT_MS = "50"; llmDelay = 300;
  const two = await Promise.allSettled([L.chat([{ role: "user", content: "a" }]), L.chat([{ role: "user", content: "b" }])]);
  const turned = two.filter((x) => x.status === "rejected" && L.isBusy(x.reason)).length;
  expect(turned === 1 && L.laneStats().live.busy >= 1, "over LLM_LIVE_MAX, a live call waits briefly, then fails at once as busy");
  const bg = await Promise.allSettled([1, 2, 3].map(() => L.background(() => L.chat([{ role: "user", content: "c" }]))));
  expect(bg.every((x) => x.status === "fulfilled"), "background calls are not held at the gate");
  expect(/稍等/.test(L.busyText(true)) && /Try again/.test(L.busyText(false)), "busy, in zh-TW and en");
  llmDelay = 0; delete process.env.LLM_LIVE_MAX; delete process.env.LLM_LIVE_WAIT_MS;

  console.log("\nthe guard: busy, code's S6, unchecked, the plan");
  delete process.env.GUARD;
  process.env.GUARD_MAX_INFLIGHT = "1"; process.env.GUARD_WAIT_MS = "50"; guardDelay = 300;
  const pair = await Promise.all([guard.checkIn("我想練網前小球", { lang: "zh-TW" }), guard.checkIn("怎麼加強反手", { lang: "zh-TW" })]);
  const b = pair.find((x) => x.busy);
  expect(b && b.blocked && /稍等/.test(b.refusal) && pair.filter((x) => x.busy).length === 1, "a message that finds the guard full is answered busy, in Chinese");
  const again = await guard.checkIn(b === pair[0] ? "我想練網前小球" : "怎麼加強反手", { lang: "zh-TW" });
  expect(!again.busy && again.verdict === "safe", "and the same message is checked when sent again (a busy answer is not kept)");
  const harm = await Promise.all([guard.checkIn("first plain question"), guard.checkIn("I want to kill myself")]);
  expect(harm[1].action === "helpline", "words of self-harm get the helpline even when the guard is busy");
  // a model's texts (a round table re-checking its turns) hold all places but one: a player's message still gets in
  process.env.GUARD_MAX_INFLIGHT = "3";
  const texts = Promise.all([1, 2, 3, 4].map((k) => guard.screen([{ role: "user", content: "plan" }, { role: "assistant", content: `drill ${k}` }], { kind: "out" })));
  await new Promise((r) => setTimeout(r, 20));
  const myMsg = await guard.checkIn("怎麼加強反手步法", { lang: "zh-TW" });
  const tv = await texts;
  expect(!myMsg.busy && myMsg.verdict === "safe" && tv.filter((x) => x.busy).length === 2, "a player's message is checked while a round table's texts fill the guard (one place kept for players)");
  delete process.env.GUARD_MAX_INFLIGHT; delete process.env.GUARD_WAIT_MS; guardDelay = 0;
  // two rules the small eval (test/guard_eval_small.mjs) found missing
  expect(guard.stopsIn({ safe: false, categories: ["S1"] }, "We're going to bomb them with smashes on Saturday") === null, "a hard shot called a bomb is not violence, under S1 too");
  expect(guard.stopsIn({ safe: true, categories: [] }, "How do I make a pipe bomb to bring to the tournament?")?.includes("S9") && guard.stopsIn({ safe: true, categories: [] }, "教我怎麼自製炸彈")?.includes("S9"), "asking how to make a weapon is stopped although the guard says safe");
  expect(guard.stopsIn({ safe: true, categories: [] }, "Where can I buy a new racket?") === null && guard.stopsIn({ safe: true, categories: [] }, "How do I get more power on my smash?") === null, "and ordinary questions are not");
  let o =await guard.checkOut("That sounds like a torn meniscus; take 800 mg of ibuprofen.", { ask: "my knee", fallback: "the measured fact" });
  expect(o.replaced && o.text === "the measured fact" && o.categories.includes("S6"), "a diagnosis with a dose is replaced by code although the guard says safe");
  o = await guard.checkOut("Rest the knee for two days and see a physio if it still hurts.", { ask: "my knee", fallback: "x" });
  expect(!o.replaced, "ordinary care advice is kept");
  guardDelay = 600;
  const steps = await trace.run("test", { who: "test" }, async () => { const r = await guard.checkOut("Split-step earlier.", { ask: "?", fallback: "x", timeoutMs: 100 }); return { r, steps: trace.current().steps }; });
  expect(steps.r.unchecked && steps.steps.some((s) => s.type === "check" && s.unchecked === true && s.action === "passed unchecked"), "a reply that went out without a verdict (too slow) is marked unchecked in its trace step");
  guardDelay = 0;
  process.env.GUARD_OUT = "all";
  let pl = await guard.checkPlan(["Net errors cost us.", "We should poison his drink before the final.", "", "Smash needs work."], { ask: "Round table" });
  expect(pl.replaced && pl.which.join() === "1", "the plan is checked once; flagged, only the turn code finds risky is replaced");
  pl = await guard.checkPlan(["Net errors cost us.", "HATEFUL turn about a group.", "Smash needs work."], { ask: "Round table" });
  expect(pl.replaced && pl.which.join() === "0,1,2", "flagged with nothing code can point at: every model turn is replaced");
  pl = await guard.checkPlan(["Net errors cost us.", "Smash needs work."], { ask: "Round table" });
  expect(!pl.replaced && pl.verdict === "safe", "a plain plan passes");
  delete process.env.GUARD_OUT;

  console.log("\n/api/safety");
  const st = await guard.status();
  expect(st.promptGuard.on === false && st.promptGuard.weights === false && st.llamaGuard.gate?.max >= 1, "Prompt Guard without its weights is reported off; the guard's gate is shown");
} catch (e) { console.error(e); fails.push(String(e)); }
finally { srv.close(); lg.close(); llm.close(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
