// End-to-end scale test of the real gateway: N players who all train at the same time, so the pre-session job
// (one coach reply with meal advice per player, written by the LLM) fires for everyone at once, while other players
// keep asking coaches questions through /api/chat. Runs a separate gateway (port 8788) on test data in its own
// directory, with a mock Telegram that records every message instead of sending it. Prints one JSON summary.
//   node server/scale_test.mjs '{"name":"fixed","players":5000,"bgConc":16,"priority":1,"flushMs":500,"lambda":0.7,"maxSeconds":7200}'
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C = { name: "run", players: 5000, bgConc: 16, priority: 1, flushMs: 500, lambda: 0.7, maxSeconds: 7200, tail: 30,
  port: 8788, tgPort: 8799, sitePort: 8797, llm: "http://127.0.0.1:8000/v1", model: "qwen3-8b", embed: "http://127.0.0.1:8001/v1",
  embedModel: "qwen3-embedding", seed: 11, via: "web", askers: 500, ...JSON.parse(process.argv[2] || "{}") };
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sc-scale-"));
const t0 = Date.now(), now = () => (Date.now() - t0) / 1000;
let s = C.seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// 1. players: everyone has club training tomorrow 19:00 and a few things in the kitchen
const FOOD = ["eggs", "tofu", "rice", "bananas", "oats", "chicken breast", "yogurt", "noodles", "milk", "bread", "apples", "sweet potato", "peanut butter", "spinach"];
const tomorrow = new Date(Date.now() + 864e5), ymd = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
const players = {};
for (let i = 0; i < C.players; i++) {
  const id = String(900000000 + i);
  players[id] = { id, name: `Player ${i}`, athlete: "A", linkedAt: Date.now(), memories: [{ text: i % 3 ? "right knee gets sore after long sessions" : "plays doubles on weekends", at: Date.now(), source: "chat" }],
    history: [], plan: null, pantry: FOOD.filter(() => rnd() < 0.4).map((name) => ({ name, at: Date.now() })), logs: [],
    events: [{ id: `ev${i}`, date: ymd, start: "19:00", end: "21:00", title: "Club training", kind: "training", at: Date.now() }],
    prefs: { reminderHour: 7, coach: "head" } };
}
// live askers (via:"telegram"): their own memories and growing history, no sessions, so the pre-session job skips them
const MEM = ["right knee gets sore after long sessions", "plays doubles on weekends", "left shoulder tightness after smashing", "goal: make the club team by spring",
  "trains before work at 6:30", "vegetarian", "recovering from an ankle sprain", "plays singles in the league", "wants a faster backhand clear", "gets cramps in the third game",
  "can only train twice a week", "coach says footwork to the rear court is slow", "lactose intolerant", "nervous in close games", "16 years old, school team", "returning after two years off"];
const askerIds = [];
if (C.via === "telegram") for (let i = 0; i < C.askers; i++) {
  const id = String(800000000 + i); askerIds.push(id);
  players[id] = { id, name: `Asker ${i}`, athlete: "A", linkedAt: Date.now(), memories: MEM.filter(() => rnd() < 0.25).map((text) => ({ text, at: Date.now(), source: "chat" })),
    history: [], plan: null, pantry: FOOD.filter(() => rnd() < 0.4).map((name) => ({ name, at: Date.now() })), logs: [], events: [], prefs: { reminderHour: 7, coach: "head" } };
}
fs.mkdirSync(path.join(DIR, "data"), { recursive: true });
fs.writeFileSync(path.join(DIR, "data/players.json"), JSON.stringify({ players }, null, 1));
const storeBytes = fs.statSync(path.join(DIR, "data/players.json")).size;

// 2. mock Telegram: record every message
const sent = [], queue = [], waiting = new Map(); // waiting: chat id -> resolvers for coach replies, oldest first
let poller = null, updateId = 1;
const isAsker = (chat) => String(chat).startsWith("8");
const deliver = () => { if (poller && queue.length) { const p = poller; poller = null; p(queue.splice(0)); } };
const tg = http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    const m = req.url.split("/").pop(); let j = {}; try { j = JSON.parse(b); } catch {}
    const ok = (result) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, result })); };
    if (m === "getUpdates") { if (queue.length) return ok(queue.splice(0)); const timer = setTimeout(() => { poller = null; ok([]); }, 20000); poller = (u) => { clearTimeout(timer); ok(u); }; return; }
    if (m === "getMe") return ok({ id: 1, is_bot: true, first_name: "ShuttleCoach test", username: "sc_test_bot" });
    if (m === "sendMessage") {
      const coach = !!j.reply_markup;
      sent.push({ t: now(), chat: j.chat_id, coach: coach && !isAsker(j.chat_id), len: (j.text || "").length });
      if (coach && isAsker(j.chat_id)) waiting.get(String(j.chat_id))?.shift()?.();
    }
    ok({ message_id: sent.length });
  });
}).listen(C.tgPort, "127.0.0.1");

// 3. the gateway under test, isolated: its own data files and ports, no real Telegram token
const env = { ...process.env, PORT: String(C.port), SITE_PORT: String(C.sitePort), TELEGRAM_API: `http://127.0.0.1:${C.tgPort}`, TELEGRAM_BOT_TOKEN: C.via === "telegram" ? "0:test" : "",
  LLM_URL: C.llm, LLM_MODEL: C.model, LLM_DEVICE: "Intel Arc Pro B70 (vLLM)", EMBED_URL: C.embed, EMBED_MODEL: C.embedModel,
  LLM_PRIORITY: String(C.priority), BG_CONCURRENCY: String(C.bgConc), STORE_FLUSH_MS: String(C.flushMs), RESEARCH_HOUR: "99", EVOLVE_HOUR: "99" };
for (const [k, f] of Object.entries({ STORE_FILE: "players.json", TRACE_FILE: "trace.jsonl", KB_FILE: "kb.json", PARTY_FILE: "parties.json", VENUE_FILE: "venues.json",
  SHOT_DIR: "shots", PLAYBOOK_FILE: "playbooks.json", FEEDBACK_FILE: "feedback.json" })) env[k] = path.join(DIR, "data", f);
const gw = spawn(process.execPath, [path.join(ROOT, "agent/src/server.js")], { cwd: DIR, env, stdio: ["ignore", "pipe", "pipe"] });
let gwLog = ""; gw.stdout.on("data", (d) => (gwLog += d)); gw.stderr.on("data", (d) => (gwLog += d));
const get = (p) => fetch(`http://127.0.0.1:${C.port}${p}`).then((r) => r.json());
const post = (p, body) => fetch(`http://127.0.0.1:${C.port}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
for (let i = 0; ; i++) { try { await get("/api/status"); break; } catch { if (i > 120) throw new Error("gateway did not start:\n" + gwLog); await new Promise((r) => setTimeout(r, 500)); } }
const tStart = now();

// 4. status every 5 s
const timeline = [];
const poll = setInterval(async () => { try { const st = await get("/api/status"); timeline.push({ t: +now().toFixed(1), lanes: st.lanes, jobs: st.jobs, store: st.store, coachReplies: sent.filter((x) => x.coach).length }); } catch {} }, 5000);

// 5. the burst: every player's pre-session job, through the real endpoint
let bgDone = null, bgSent = null;
const tBurst = now() + 10;
// node:http, not fetch: the endpoint answers only when every player is done, far past fetch's 300 s header timeout
const postLong = (p, body) => new Promise((ok, fail) => {
  const data = JSON.stringify(body), req = http.request({ host: "127.0.0.1", port: C.port, path: p, method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, (res) => {
    let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => { try { ok(JSON.parse(b)); } catch (e) { fail(e); } });
  });
  req.setTimeout(0); req.on("error", fail); req.end(data);
});
// burst:false = live chat only (capacity sweep): no pre-session job, run for maxSeconds
if (C.burst !== false) setTimeout(() => { bgSent = now(); postLong("/api/remind", { kind: "presession" }).then((j) => { bgDone = { t: now(), results: j.sent?.length ?? 0, errors: (j.sent || []).filter((x) => !/presession/.test(x)).slice(0, 5) }; }).catch((e) => { bgDone = { t: now(), error: String(e.message) }; }); }, 10000);

// 6. live questions until the burst is done (+ tail) or maxSeconds
const Q = [["tactics", "Why do I keep losing points at the net?"], ["fitness", "My legs feel heavy late in the third game. What should I change this week?"],
  ["technique", "How can I make my backhand clear reach the back line?"], ["analyst", "Which numbers from this match should I worry about most?"]];
// varied wording and details, so prompts differ the way real players' do
const ASK = ["Why do I keep losing points at the net?", "My legs feel heavy late in the third game. What should I change this week?", "How can I make my backhand clear reach the back line?",
  "Which numbers from my last match should I worry about most?", "How do I return a fast drive in doubles?", "What should I eat the night before a tournament?", "How long should I rest after a hard session?",
  "My smash is fast but it keeps going into the net. Why?", "How do I stop getting tired in long rallies?", "What drill helps my footwork to the back corners?", "Should I train the day before a match?",
  "How do I deal with nerves when the score is close?", "What warm-up should I do before club night?", "Is it okay to play with a sore wrist?", "How do I serve better in doubles?", "How can I read my opponent's drop shot earlier?"];
const DETAIL = ["", "", " I play twice a week.", " I'm 34.", " I mostly play doubles.", " My coach says my grip is too tight.", " I train in the evening after work.", " This started last month.", " I have a match on Saturday.", " I'm a left-hander."];
const question = () => ASK[Math.floor(rnd() * ASK.length)] + DETAIL[Math.floor(rnd() * DETAIL.length)];
const viaTelegram = (text) => new Promise((done) => {
  const chat = askerIds[Math.floor(rnd() * askerIds.length)], t = Date.now();
  const timer = setTimeout(() => done({ ms: null, err: "no reply in 180 s" }), 180000);
  if (!waiting.has(chat)) waiting.set(chat, []);
  waiting.get(chat).push(() => { clearTimeout(timer); done({ ms: Date.now() - t }); });
  queue.push({ update_id: updateId++, message: { message_id: updateId, date: Math.floor(Date.now() / 1000), chat: { id: +chat, type: "private" }, from: { id: +chat, first_name: "Asker" }, text } }); deliver();
});
const live = [];
let stop = false, k = 0;
const fire = async () => {
  const [coach, message] = Q[k++ % Q.length], r = { t: now(), ms: null, ok: false };
  live.push(r);
  try {
    if (C.via === "telegram") { const x = await viaTelegram(question()); r.ms = x.ms; r.ok = x.ms != null; if (x.err) r.err = x.err; }
    else if (C.via === "web-varied") { const t = Date.now(), res = await post("/api/chat", { message: question(), history: [] }), j = await res.json(); r.ms = Date.now() - t; r.ok = res.ok && !!j.text; r.tries = j.tries; r.fallback = !!(j.verified?.rejected || j.verified?.offline); }
    else { const t = Date.now(), res = await post("/api/chat", { coach, message, history: [] }), j = await res.json(); r.ms = Date.now() - t; r.ok = res.ok && !!j.text; r.llmS = j.timing?.seconds ?? null; }
  } catch (e) { r.err = String(e.message); }
};
const pending = [];
(async () => { while (!stop) { await new Promise((r) => setTimeout(r, (-Math.log(1 - rnd()) / C.lambda) * 1000)); if (!stop) pending.push(fire()); } })();
while (true) {
  await new Promise((r) => setTimeout(r, 1000));
  if (now() > C.maxSeconds) break;
  if (bgDone && now() > bgDone.t + C.tail) break;
}
stop = true; await Promise.all(pending); clearInterval(poll);
const final = await get("/api/status").catch(() => null);
gw.kill("SIGTERM"); tg.close();

// 7. summary
const pct = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null; };
const sum = (xs) => xs.length ? { n: xs.length, mean: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), p50: pct(xs, 0.5), p90: pct(xs, 0.9), p99: pct(xs, 0.99), max: pct(xs, 1) } : null;
const replies = sent.filter((x) => x.coach).map((x) => x.t).sort((a, b) => a - b);
const end = bgDone?.t ?? now();
const during = live.filter((r) => r.ok && r.t >= tBurst && r.t <= end), before = live.filter((r) => r.ok && r.t < tBurst);
const per5min = []; for (let a = bgSent ?? tBurst; a < end; a += 300) per5min.push(replies.filter((t) => t >= a && t < a + 300).length);
const out = { config: C, dataDir: DIR, storeBytesAtStart: storeBytes,
  background: { players: C.players, finished: !!bgDone && !bgDone.error, endpointReturnedAt_s: bgDone ? +(bgDone.t - bgSent).toFixed(1) : null, coachRepliesSent: replies.length,
    jobs_per_s: replies.length ? +(replies.length / ((replies.at(-1) - bgSent) || 1)).toFixed(3) : 0,
    firstReply_s: replies.length ? +(replies[0] - bgSent).toFixed(1) : null, lastReply_s: replies.length ? +(replies.at(-1) - bgSent).toFixed(1) : null,
    replies_per_5min: per5min, projected_minutes_for_players: replies.length ? +((C.players / (replies.length / ((replies.at(-1) - bgSent) || 1))) / 60).toFixed(1) : null, errors: bgDone?.errors ?? bgDone?.error ?? null },
  live: { asked: live.length, answered: live.filter((r) => r.ok).length, failed: live.filter((r) => !r.ok).map((r) => r.err).slice(0, 5),
    before_burst_ms: sum(before.map((r) => r.ms)), during_burst_ms: sum(during.map((r) => r.ms)), all_ms: sum(live.filter((r) => r.ok).map((r) => r.ms)),
    during_under_10s: during.length ? +(during.filter((r) => r.ms <= 10000).length / during.length).toFixed(3) : null,
    p95_ms: pct(live.filter((r) => r.ok && r.t >= tBurst).map((r) => r.ms), 0.95), achieved_per_s: +(live.length / Math.max(1, now() - tStart)).toFixed(3),
    // coach replies whose numbers all passed the check on the first draft, and those that fell back to a canned fact
    quality: live.some((r) => r.tries) ? { first_try_pass: +(live.filter((r) => r.tries === 1).length / live.filter((r) => r.tries).length).toFixed(3),
      fallback: +(live.filter((r) => r.fallback).length / live.filter((r) => r.tries).length).toFixed(3) } : null,
    llm_calls_per_question: final?.lanes?.live?.calls && live.length ? +(final.lanes.live.calls / live.length).toFixed(2) : null },
  gateway: { lanes: final?.lanes, jobs: final?.jobs, store: final?.store }, timeline,
  wall_s: +now().toFixed(1), gatewayLogTail: gwLog.split("\n").slice(-8) };
console.log(JSON.stringify(out, null, 2));
process.exit(0);
