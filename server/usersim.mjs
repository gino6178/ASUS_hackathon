// Replays realistic user days (docs/bench/usersim-*/scripts/*.json, written by five persona agents) against a separate
// copy of the real gateway on the B70, and records every step: the endpoint, LLM calls and tokens, embeddings, latency,
// number-check rewrites and failures. A logging proxy sits in front of vLLM; a mock Telegram records every message.
//   replay: one step at a time in clock order, waiting until the station is idle, so each step's cost is its own
//     node server/usersim.mjs '{"mode":"replay","scripts":"bench/usersim/scripts","out":"bench/usersim/replay"}'
//   load: N users at once, each running its persona's day with think times, for a fixed time
//     node server/usersim.mjs '{"mode":"load","users":40,"seconds":600,"out":"bench/usersim/load-40"}'
// Nothing leaves the station: Telegram is mocked, the booking agent works on the local demo booking site and the
// final "Book it" is never pressed.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C = { mode: "replay", scripts: "bench/usersim/scripts", out: "bench/usersim/replay", users: 10, seconds: 600, ramp: 60, idleMs: 2000, seed: 7,
  port: 8788, tgPort: 8799, sitePort: 8797, llmProxy: 8790, embProxy: 8791, llm: "http://127.0.0.1:8000", embed: "http://127.0.0.1:8001", web: "http://127.0.0.1:5190",
  model: "qwen3-8b", embedModel: "qwen3-embedding", bgConc: 16, nightly: true, ...JSON.parse(process.argv[2] || "{}") };
// the gateway's clock runs at local midnight to 3 a.m., where no persona has anything due, so only the jobs this
// script triggers run (the morning plan, the reminder before a session and the evening check-in follow the clock)
const uh = new Date().getUTCHours();
process.env.TZ = uh <= 12 ? `Etc/GMT+${uh}` : `Etc/GMT-${24 - uh}`;
const OUT = path.resolve(C.out); fs.mkdirSync(OUT, { recursive: true });
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sc-usersim-"));
const T0 = Date.now(), rel = () => Date.now() - T0;
let s = C.seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mins = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------------------------------------------------------------- personas and players
const scripts = fs.readdirSync(C.scripts).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(fs.readFileSync(path.join(C.scripts, f), "utf8")));
const FRIENDS = ["Amy", "Ben", "Chris", "Dana", "Eric", "Fay"];
const players = {}, users = [];
const day = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return ymd(d); };
const seedPlayer = (id, name, p) => {
  players[id] = { id, name, athlete: "A", linkedAt: Date.now(), memories: (p?.memories || []).map((text) => ({ text, at: Date.now(), source: "chat" })), history: [], plan: null,
    pantry: (p?.pantry || []).map((item) => ({ item: String(item).toLowerCase(), at: Date.now() })), logs: [],
    events: (p?.events || []).map((e, i) => ({ id: `e${id}${i}`, date: day(e.day || 0), start: e.start || "", end: e.end || "", title: e.title, kind: ["training", "match", "exam", "travel"].includes(e.kind) ? e.kind : "other", at: Date.now() })),
    prefs: { reminderHour: p?.reminderHour ?? 7, coach: "head", openToPlay: !p } };
};
const friendIds = {};
FRIENDS.forEach((n, i) => { const id = String(700000101 + i); friendIds[n.toLowerCase()] = id; seedPlayer(id, n, null); });
const N = C.mode === "replay" ? scripts.length : C.users;
for (let i = 0; i < N; i++) {
  const sc = scripts[i % scripts.length], id = String(710000000 + i), name = C.mode === "replay" ? sc.persona.name : `${sc.persona.name}${i}`;
  seedPlayer(id, name, sc.persona);
  users.push({ i, id, name, persona: sc.id, script: sc, chats: {}, lastWeb: null, party: null });
}
fs.mkdirSync(path.join(DIR, "data"), { recursive: true });
fs.writeFileSync(path.join(DIR, "data/players.json"), JSON.stringify({ players }, null, 1));
// the station's knowledge base, playbooks and courts, as on the live station
for (const f of ["kb.json", "playbooks.json", "venues.json", "feedback.json"]) { const src = path.join(ROOT, "agent/data", f); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, "data", f)); }

// ---------------------------------------------------------------- logging proxy in front of vLLM
const calls = [];
let inflight = 0, lastLlm = 0;
const proxy = (port, target) => http.createServer((req, res) => {
  const chunks = []; req.on("data", (d) => chunks.push(d)); req.on("end", () => {
    const body = Buffer.concat(chunks), t = rel(); let j = {}; try { j = JSON.parse(body.toString() || "{}"); } catch {}
    const kind = /chat\/completions/.test(req.url) ? "chat" : /embeddings/.test(req.url) ? "embed" : "other";
    const rec = kind === "other" ? null : { t, kind, priority: j.priority ?? null, max_tokens: j.max_tokens ?? null, inputs: kind === "embed" ? (Array.isArray(j.input) ? j.input.length : 1) : null };
    if (rec) { inflight++; calls.push(rec); }
    const u = new URL(target);
    // a reused connection that vLLM had just closed fails at once ("socket hang up"): send it once more
    const send = (again) => {
    const up = http.request({ host: u.hostname, port: u.port, path: req.url, method: req.method, headers: { ...req.headers, host: u.host } }, (r) => {
      const out = []; r.on("data", (d) => out.push(d)); r.on("end", () => {
        const b = Buffer.concat(out);
        if (rec) { rec.ms = rel() - t; rec.status = r.statusCode; try { const k = JSON.parse(b.toString()); rec.prompt_tokens = k.usage?.prompt_tokens ?? null; rec.completion_tokens = k.usage?.completion_tokens ?? null; } catch {} inflight--; lastLlm = rel(); }
        res.writeHead(r.statusCode, r.headers); res.end(b);
      });
    });
    up.on("error", (e) => {
      if (!again && rel() - t < 1000) { if (rec) rec.retried = String(e.message); return send(true); }
      if (rec) { rec.ms = rel() - t; rec.status = 599; rec.error = String(e.message); inflight--; lastLlm = rel(); } res.writeHead(502); res.end();
    });
    up.end(body);
    };
    send(false);
  });
}).listen(port, "127.0.0.1");
proxy(C.llmProxy, C.llm); proxy(C.embProxy, C.embed);

// ---------------------------------------------------------------- mock Telegram
const sent = [], queue = [], acks = new Map(); // callback id -> when the bot answered the tap
let poller = null, updateId = 1, lastTg = 0;
const deliver = () => { if (poller && queue.length) { const p = poller; poller = null; p(queue.splice(0)); } };
http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    const m = req.url.split("/").pop(); let j = {}; try { j = JSON.parse(b); } catch {}
    const ok = (result) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, result })); };
    if (m === "getUpdates") { if (queue.length) return ok(queue.splice(0)); const timer = setTimeout(() => { poller = null; ok([]); }, 20000); poller = (u) => { clearTimeout(timer); ok(u); }; return; }
    if (m === "getMe") return ok({ id: 1, is_bot: true, first_name: "ShuttleCoach test", username: "sc_usersim_bot" });
    if (m === "answerCallbackQuery") { acks.set(String(j.callback_query_id), rel()); return ok(true); }
    if (m === "sendMessage" || m === "sendVenue") {
      sent.push({ t: rel(), chat: String(j.chat_id), method: m, len: (j.text || j.title || "").length, text: (j.text || j.title || "").slice(0, 300),
        buttons: (j.reply_markup?.inline_keyboard || []).flat().map((x) => x.callback_data) });
      lastTg = rel();
    }
    ok({ message_id: sent.length });
  });
}).listen(C.tgPort, "127.0.0.1");
const update = (u) => { queue.push({ update_id: updateId++, ...u }); deliver(); };

// ---------------------------------------------------------------- the gateway under test
const env = { ...process.env, PORT: String(C.port), SITE_PORT: String(C.sitePort), TELEGRAM_API: `http://127.0.0.1:${C.tgPort}`, TELEGRAM_BOT_TOKEN: "0:usersim",
  LLM_URL: `http://127.0.0.1:${C.llmProxy}/v1`, LLM_MODEL: C.model, LLM_DEVICE: "Intel Arc Pro B70 (vLLM)", EMBED_URL: `http://127.0.0.1:${C.embProxy}/v1`, EMBED_MODEL: C.embedModel,
  LLM_PRIORITY: "1", BG_CONCURRENCY: String(C.bgConc), STORE_FLUSH_MS: "500", RESEARCH_HOUR: "99", EVOLVE_HOUR: "99", CHROME_PATH: process.env.CHROME_PATH || "/usr/bin/google-chrome" };
for (const [k, f] of Object.entries({ STORE_FILE: "players.json", TRACE_FILE: "trace.jsonl", KB_FILE: "kb.json", PARTY_FILE: "parties.json", VENUE_FILE: "venues.json",
  SHOT_DIR: "shots", PLAYBOOK_FILE: "playbooks.json", FEEDBACK_FILE: "feedback.json" })) env[k] = path.join(DIR, "data", f);
// distillation (server/distill): every LLM call of the gateway under test goes to this JSON-lines file, with its trace run
if (C.distill || process.env.DISTILL_LOG) env.DISTILL_LOG = path.resolve(C.distill || process.env.DISTILL_LOG);
const gw = spawn(process.execPath, [path.join(ROOT, "agent/src/server.js")], { cwd: DIR, env, stdio: ["ignore", "pipe", "pipe"] });
let gwLog = ""; gw.stdout.on("data", (d) => (gwLog += d)); gw.stderr.on("data", (d) => (gwLog += d));
const GW = `http://127.0.0.1:${C.port}`;
const http1 = (method, url, body) => new Promise((ok) => { // node:http so long runs (research) are not cut at fetch's 300 s header timeout
  const u = new URL(url), data = body ? JSON.stringify(body) : null, t = rel();
  const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {} }, (res) => {
    const out = []; res.on("data", (d) => out.push(d)); res.on("end", () => { const b = Buffer.concat(out); let j = null; try { j = JSON.parse(b.toString()); } catch {} ok({ status: res.statusCode, ms: rel() - t, bytes: b.length, j }); });
  });
  req.setTimeout(0); req.on("error", (e) => ok({ status: 0, ms: rel() - t, bytes: 0, j: null, error: String(e.message) })); req.end(data || undefined);
});
for (let i = 0; ; i++) { const r = await http1("GET", `${GW}/api/status`); if (r.status === 200) break; if (i > 240) { console.error("gateway did not start\n" + gwLog); process.exit(1); } await sleep(500); }
log(`gateway up, TZ ${process.env.TZ}, ${N} users, data ${DIR}`);

// trace runs, read as the gateway appends them
const TRACE = path.join(DIR, "data/trace.jsonl"), runs = [];
let traceOff = 0;
const readTrace = () => {
  if (!fs.existsSync(TRACE)) return;
  const st = fs.statSync(TRACE); if (st.size <= traceOff) return;
  const fd = fs.openSync(TRACE, "r"), buf = Buffer.alloc(st.size - traceOff); fs.readSync(fd, buf, 0, buf.length, traceOff); fs.closeSync(fd);
  const txt = buf.toString(), last = txt.lastIndexOf("\n"); if (last < 0) return;
  traceOff += Buffer.byteLength(txt.slice(0, last + 1));
  for (const l of txt.slice(0, last + 1).split("\n")) if (l) { try { const r = JSON.parse(l); r.seen = rel(); runs.push(r); } catch {} }
};
setInterval(readTrace, 200);

// ---------------------------------------------------------------- actions
const FEATURE = { tg_text: "Telegram free text", tg_command: "Telegram command", tg_feedback: "Telegram 👍/👎", tg_location: "Telegram location", tg_book_pick: "Booking agent: pick a court", tg_book_alt: "Booking agent: take an offered time",
  tg_friend_answer: "Booking: friend answers", web_page: "Web page (runs in the browser)", web_chat: "Web coach chat", web_feedback: "Web 👍/👎", web_roundtable: "Round table",
  web_send_plan: "Send plan to Telegram", web_kb_search: "Knowledge base search", web_research: "Research agent", web_reflect: "Reflection (self-evolving coaches)", web_decide: "Approve/decline a rule",
  st_morning: "Station: morning plan", st_presession: "Station: before-session meal advice", st_checkin: "Station: evening check-in", st_research: "Station: nightly research", st_reflect: "Station: nightly reflection" };
// what each browser page loads from the station (the static web server, and the gateway for its live panels)
const PAGE = { upload: ["/", "/data/sample.json"], processing: ["/data/sample.json", "/data/matches.json"], report: ["/data/sample.json", "/data/matches.json"], match: ["/data/matches.json", "/data/pose.json"],
  body3d: ["/body/body.json", "/body/body.bin"], highlights_export: ["/data/matches.json"], briefing: ["/data/sample.json"], scout: ["/data/matches.json"], voice: ["/data/sample.json"],
  memory: ["gw:/api/players"], messages: ["gw:/api/status", "gw:/api/players", "gw:/api/venue"], courts: ["gw:/api/venue"], agents: ["gw:/api/trace?n=40"], lab: ["gw:/api/status", "gw:/api/playbooks", "gw:/api/kb"] };
const ROUNDTABLE = JSON.parse(fs.readFileSync(path.join(C.scripts, "../roundtable_request.json"), "utf8"));
const PLAN = { event: ROUNDTABLE.event, goals: ["Win more rallies from rear-court defence", "Cut net errors with a 30 cm margin", "Low-load leg strength while the knee settles", "React earlier to the block"],
  days: [{ d: "Mon", kind: "court", min: 90, blocks: [["tactics", 30, "Half-court defence into the rear forehand, 70% pace"], ["technique", 25, "Net kill and net lift with a 30 cm margin"], ["analyst", 20, "Read-and-react against the block"], ["fitness", 15, "Cool-down, calf and quad mobility"]] },
    { d: "Tue", kind: "rest", min: 0, blocks: [] }, { d: "Wed", kind: "court", min: 75, blocks: [["technique", 30, "Short serve and net lift"], ["fitness", 25, "Isometric holds and tempo split squats"], ["tactics", 20, "Defence blocks"]] },
    { d: "Thu", kind: "gym", min: 45, blocks: [["fitness", 45, "Leg strength, no jumps"]] }, { d: "Fri", kind: "rest", min: 0, blocks: [] }, { d: "Sat", kind: "match", min: 90, blocks: [["head", 90, "Practice match"]] }, { d: "Sun", kind: "rest", min: 0, blocks: [] }] };

const lastButton = (chat, re) => { for (let k = sent.length - 1; k >= 0; k--) if (sent[k].chat === chat) { const b = sent[k].buttons.find((x) => re.test(x)); if (b) return b; } return null; };
// wait until a condition holds and (replay) the station is idle: no LLM call in flight, nothing sent for idleMs
const settle = async (cond, limitMs, idle) => {
  const start = rel();
  while (rel() - start < limitMs) {
    readTrace();
    if (cond() && (!idle || (inflight === 0 && rel() - Math.max(lastLlm, lastTg) >= C.idleMs))) return true;
    await sleep(100);
  }
  return false;
};
async function act(u, st, idle) {
  const a = st.action, r = { user: u.persona, name: u.name, at: st.at, channel: st.channel || (a.startsWith("tg") ? "telegram" : a.startsWith("st") ? "station" : "web"), action: a, feature: FEATURE[a] || a,
    input: st.text || st.message || st.q || (st.topics || []).join(", ") || st.page || (st.option != null ? `option ${st.option}` : "") || (st.friend ? `${st.friend}: ${st.in ? "in" : "out"}` : "") || (st.value != null ? String(st.value) : ""), t0: rel(), ok: true };
  const tgMsg = async (message, who = u) => {
    const n0 = sent.length, chat = who.id, t = rel(), mark = runs.length;
    update({ message: { message_id: updateId, date: Math.floor(Date.now() / 1000), chat: { id: +chat, type: "private" }, from: { id: +chat, first_name: who.name }, ...message } });
    const done = await settle(() => runs.slice(mark).some((x) => x.kind === "telegram message" && x.who === who.name), 600000, idle);
    const mine = sent.slice(n0).filter((x) => x.chat === chat);
    r.endpoint = "Telegram message → bot"; r.reply_ms = mine[0] ? mine[0].t - t : null; r.coach_reply_ms = mine.find((x) => x.buttons.some((b) => b.startsWith("fb:")))?.t - t || null;
    r.done_ms = rel() - t; r.messages_out = mine.length; r.reply_preview = mine.map((x) => x.text.slice(0, 120)).join(" ⏎ ").slice(0, 400);
    if (!done) { r.ok = false; r.error = "no finished run within 600 s"; }
  };
  const tgButton = async (data, who = u) => {
    const id = `cb${updateId}`, t = rel(), n0 = sent.length, chat = who.id, mark = runs.length;
    if (/^bk:ok:/.test(data)) throw new Error("refusing to press Book it");
    update({ callback_query: { id, from: { id: +chat, first_name: who.name }, message: { message_id: 1, chat: { id: +chat, type: "private" } }, data } });
    // the bot answers a pick at once and reports the booking later as a message: wait for the button's run to finish
    const pick = /^bk:pick:/.test(data);
    const done = await settle(() => acks.has(id) && (!pick || runs.slice(mark).some((x) => x.kind === "telegram button" && x.input === data)), 600000, idle);
    const mine = sent.slice(n0).filter((x) => x.chat === u.id || x.chat === chat);
    r.endpoint = `Telegram button ${data.split(":").slice(0, 2).join(":")}`; r.reply_ms = mine[0] ? mine[0].t - t : null; r.done_ms = rel() - t; r.messages_out = mine.length;
    r.ack_ms = acks.has(id) ? acks.get(id) - t : null;
    r.reply_preview = mine.map((x) => x.text.slice(0, 120)).join(" ⏎ ").slice(0, 400);
    if (!done) { r.ok = false; r.error = "button not answered within 600 s"; }
  };
  const web = async (method, p, body) => {
    const x = await http1(method, p.startsWith("http") ? p : GW + p, body);
    r.endpoint = `${method} ${p.replace(GW, "").replace(C.web, "web")}`; r.status = x.status; r.reply_ms = x.ms; r.bytes = x.bytes;
    if (x.status !== 200) { r.ok = x.status === 409 ? "busy" : false; r.error = x.error || JSON.stringify(x.j)?.slice(0, 200); }
    if (idle) await settle(() => true, 600000, true);
    r.done_ms = rel() - r.t0; return x.j;
  };
  try {
    if (a === "tg_text" || a === "tg_command") await tgMsg({ text: st.text });
    else if (a === "tg_location") await tgMsg({ location: { latitude: st.lat ?? 25.03, longitude: st.lon ?? 121.56 } });
    else if (a === "tg_feedback") { const b = lastButton(u.id, /^fb:/); if (!b) { r.ok = "skipped"; r.error = "no coach reply to rate"; } else await tgButton(b.replace(/:-?1$/, `:${st.value > 0 ? 1 : -1}`)); }
    else if (a === "tg_book_pick" || a === "tg_book_alt") { // tg_book_alt: the first nearest free time offered after a taken court
      const picks = []; for (let k = sent.length - 1; k >= 0 && !picks.length; k--) if (sent[k].chat === u.id) picks.push(...sent[k].buttons.filter((b) => b.startsWith("bk:pick:")));
      const b = picks[Math.min(picks.length, Math.max(1, st.option || 1)) - 1];
      if (!b) { r.ok = "skipped"; r.error = "the booking agent offered no court"; } else { u.party = b.split(":")[2]; await tgButton(b); }
    } else if (a === "tg_friend_answer") {
      const fid = friendIds[String(st.friend || "").toLowerCase()];
      const inv = fid && u.party ? lastButton(fid, new RegExp(`^bk:(in|no):${u.party}$`)) : null;
      if (!inv) { r.ok = "skipped"; r.error = fid ? "this friend was not invited (no court held)" : "not a club player"; }
      else await tgButton(`bk:${st.in === false ? "no" : "in"}:${u.party}`, { id: fid, name: st.friend });
    } else if (a === "web_chat") {
      const h = (u.chats[st.coach] ??= []);
      const j = await web("POST", "/api/chat", { coach: st.coach, message: st.message, history: h.slice(-12) });
      if (j?.text) { h.push({ role: "user", content: st.message }, { role: "assistant", content: j.text }); u.lastWeb = { coach: j.coach, question: st.message, reply: j.text }; r.tries = j.tries; r.fallback = !!(j.verified?.rejected || j.verified?.offline); r.reply_preview = j.text.slice(0, 200); }
    } else if (a === "web_feedback") { if (!u.lastWeb) { r.ok = "skipped"; r.error = "no web reply to rate"; } else await web("POST", "/api/feedback", { ...u.lastWeb, value: st.value > 0 ? 1 : -1 }); }
    else if (a === "web_roundtable") { // a persona day may bring its own match to the round table (docs/bench/usersim-distill)
      const rt = u.script?.roundtable ?? ROUNDTABLE;
      const j = await web("POST", "/api/roundtable", { ...rt, memory: [...rt.memory] }); r.reply_preview = JSON.stringify(j)?.slice(0, 200);
    }
    else if (a === "web_send_plan") await web("POST", "/api/notify", { plan: PLAN, to: u.id }); // one player's own plan (the demo page sends to every linked player)
    else if (a === "web_kb_search") { const j = await web("GET", `/api/kb/search?q=${encodeURIComponent(st.q || "")}`); r.hits = Array.isArray(j) ? j.length : null; }
    else if (a === "web_research" || a === "st_research") { const j = await web("POST", "/api/research/run", { topics: st.topics || [], maxPapers: 6 }); r.reply_preview = JSON.stringify(j)?.slice(0, 300); }
    else if (a === "web_reflect" || a === "st_reflect") { const j = await web("POST", "/api/evolve/run", {}); r.reply_preview = JSON.stringify(j)?.slice(0, 300); }
    else if (a === "web_decide") {
      const pb = (await http1("GET", `${GW}/api/playbooks`)).j?.playbooks || {};
      const pend = Object.entries(pb).flatMap(([coach, p]) => (p.proposals || []).filter((x) => x.status === "pending").map((x) => ({ coach, id: x.id })));
      if (!pend.length) { r.ok = "skipped"; r.error = "no pending rule to decide"; r.endpoint = "GET /api/playbooks"; } else await web("POST", "/api/evolve/decide", { ...pend[0], approve: st.approve !== false });
    } else if (a === "web_page") {
      const list = PAGE[st.page] || ["/"]; let bytes = 0, ms = 0;
      for (const p of list) { const x = await http1("GET", p.startsWith("gw:") ? GW + p.slice(3) : C.web + p); bytes += x.bytes; ms += x.ms; if (x.status !== 200) { r.ok = false; r.error = `${p} ${x.status}`; } }
      r.endpoint = `GET ${list.map((p) => p.replace("gw:", "")).join(", ")}`; r.reply_ms = ms; r.bytes = bytes; r.dwell_s = st.seconds ?? null; r.done_ms = rel() - r.t0;
    } else if (a === "st_morning") await web("POST", "/api/remind", {});
    else if (a === "st_presession") await web("POST", "/api/remind", { kind: "presession" });
    else if (a === "st_checkin") await web("POST", "/api/remind", { kind: "checkin" });
    else { r.ok = "skipped"; r.error = "unknown action"; }
  } catch (e) { r.ok = false; r.error = String(e.message || e); }
  r.t1 = rel();
  return r;
}

// what a step cost: LLM and embedding calls made while it ran, and the trace runs that finished
const costOf = (r, c0, run0) => {
  readTrace();
  const cs = calls.slice(c0), chat = cs.filter((c) => c.kind === "chat"), emb = cs.filter((c) => c.kind === "embed");
  const steps = runs.slice(run0).flatMap((x) => x.steps || []);
  const llmSteps = steps.filter((x) => x.type === "llm"), checks = steps.filter((x) => x.type === "check" && x.name === "verify every number");
  Object.assign(r, { llm_calls: chat.length, llm_live: chat.filter((c) => !c.priority).length, llm_background: chat.filter((c) => c.priority > 0).length,
    prompt_tokens: chat.reduce((a, c) => a + (c.prompt_tokens || 0), 0), completion_tokens: chat.reduce((a, c) => a + (c.completion_tokens || 0), 0),
    llm_ms: chat.reduce((a, c) => a + (c.ms || 0), 0), llm_errors: chat.filter((c) => c.status !== 200).length,
    embed_calls: emb.length, embed_inputs: emb.reduce((a, c) => a + (c.inputs || 0), 0),
    purposes: [...llmSteps.reduce((m, x) => m.set(x.name.replace(/ \(Coach [^)]+\)| \(Head Coach\)/, ""), (m.get(x.name.replace(/ \(Coach [^)]+\)| \(Head Coach\)/, "")) || 0) + 1), new Map())].map(([k, v]) => `${k}×${v}`),
    number_checks: checks.length, number_check_failed: checks.filter((x) => x.ok === false || x.ok === "false").length,
    rewrites: llmSteps.filter((x) => /^rewrite the reply/.test(x.name)).length, fallbacks: steps.filter((x) => x.name === "fall back to a measured fact").length,
    trace_runs: runs.slice(run0).map((x) => x.kind) });
  if (r.llm_errors && r.ok === true) { r.ok = false; r.error = `${r.llm_errors} LLM call(s) failed`; }
};

// ---------------------------------------------------------------- replay: every step alone, in clock order
if (C.mode === "replay") {
  const tl = [];
  for (const u of users) for (const st of u.script.steps) tl.push({ u, st });
  const station = { i: -1, id: "station", name: "station", persona: "station", chats: {} };
  const firstSession = Math.min(...users.flatMap((u) => u.script.persona.events.filter((e) => !e.day && ["training", "match"].includes(e.kind)).map((e) => mins(e.start))));
  const hm = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  tl.push({ u: station, st: { at: "07:00", action: "st_morning" } }, { u: station, st: { at: hm(firstSession - 60), action: "st_presession" } }, { u: station, st: { at: "21:00", action: "st_checkin" } });
  if (C.nightly) tl.push({ u: station, st: { at: "27:00", action: "st_research" } }, { u: station, st: { at: "28:00", action: "st_reflect" } });
  tl.sort((a, b) => mins(a.st.at) - mins(b.st.at) || a.u.i - b.u.i);
  const outF = path.join(OUT, "steps.jsonl"); fs.writeFileSync(outF, "");
  let k = 0;
  for (const { u, st } of tl) {
    const c0 = calls.length, run0 = runs.length, wall = new Date().toISOString();
    const r = await act(u, st, true);
    costOf(r, c0, run0);
    r.seq = ++k; r.wall = wall;
    fs.appendFileSync(outF, JSON.stringify(r) + "\n");
    log(`${k}/${tl.length} ${st.at} ${u.persona} ${st.action} ${r.ok === true ? "" : r.ok} ${r.reply_ms ?? ""}ms llm ${r.llm_calls} (${r.prompt_tokens}/${r.completion_tokens} tok)${r.error ? " " + r.error : ""}`);
  }
  fs.writeFileSync(path.join(OUT, "llm_calls.jsonl"), calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  fs.writeFileSync(path.join(OUT, "telegram_sent.jsonl"), sent.map((c) => JSON.stringify(c)).join("\n") + "\n");
  fs.copyFileSync(TRACE, path.join(OUT, "trace.jsonl"));
}

// ---------------------------------------------------------------- load: N users at once, each living its day
if (C.mode === "load") {
  const recs = [], tEnd = C.ramp * 1000 + C.seconds * 1000;
  const outF = path.join(OUT, "steps.jsonl"); fs.writeFileSync(outF, "");
  // think time from the script: the gap to the next step (at least 15 s, at most 3 min, ±30%); a gap over
  // 10 minutes ends the session and the user comes back 30-90 s later, so every user stays active
  const think = (a, b) => { const g = mins(b.at) - mins(a.at); const base = g > 10 || g < 0 ? 30 + rnd() * 60 : Math.min(180, Math.max(15, g * 60)); return base * (0.7 + 0.6 * rnd()) * 1000; };
  const life = async (u) => {
    await sleep(rnd() * C.ramp * 1000);
    const steps = u.script.steps; let k = Math.floor(rnd() * steps.length);
    while (rel() < tEnd) {
      const st = steps[k % steps.length];
      if (!["web_research", "web_reflect"].includes(st.action) || rnd() < 0.2) { // the Lab's long runs: a few users start one, the rest look at the result
        const r = await act(u, st, false);
        r.during = r.t0 >= C.ramp * 1000; recs.push(r); fs.appendFileSync(outF, JSON.stringify(r) + "\n");
        // told the court was taken, with the nearest free times as buttons: the player takes the first one (once)
        if (r.action === "tg_book_pick" && C.takeAlt !== false && /was taken by someone else/.test(r.reply_preview || "") && lastButton(u.id, /^bk:pick:/)) {
          await sleep(Math.max(0, Math.min(tEnd - rel(), (10 + rnd() * 20) * 1000)));
          if (rel() < tEnd) { const r2 = await act(u, { at: st.at, action: "tg_book_alt", option: 1 }, false); r2.during = r2.t0 >= C.ramp * 1000; recs.push(r2); fs.appendFileSync(outF, JSON.stringify(r2) + "\n"); }
        }
      }
      await sleep(Math.max(0, Math.min(tEnd - rel(), st.action === "web_page" ? Math.min(120, st.seconds || 30) * 1000 : think(st, steps[(k + 1) % steps.length]))));
      k++;
    }
  };
  const status = [];
  const poll = setInterval(async () => { const x = await http1("GET", `${GW}/api/status`); if (x.j) status.push({ t: rel(), lanes: x.j.lanes, jobs: x.j.jobs }); }, 10000);
  await Promise.all(users.map(life));
  clearInterval(poll);
  const pct = (xs, p) => { const a = xs.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null; };
  const sec = (xs, p) => { const v = pct(xs, p); return v == null ? null : v / 1000; };
  const during = recs.filter((r) => r.during), win = (C.seconds * 1000);
  const groups = {};
  for (const r of during) (groups[r.action] ??= []).push(r);
  const interactive = during.filter((r) => ["tg_text", "tg_command", "tg_location", "web_chat", "web_kb_search", "tg_feedback", "web_feedback", "web_send_plan"].includes(r.action) && r.ok === true);
  const chatCalls = calls.filter((c) => c.kind === "chat" && c.t >= C.ramp * 1000 && c.t < tEnd);
  const summary = { config: C, users: N, window_s: C.seconds, actions: during.length, actions_per_s: +(during.length / C.seconds).toFixed(2),
    failed: during.filter((r) => r.ok === false).length, failures: during.filter((r) => r.ok === false).slice(0, 8).map((r) => `${r.action}: ${r.error}`),
    interactive: { n: interactive.length, p50_s: sec(interactive.map((r) => r.reply_ms), 0.5), p95_s: sec(interactive.map((r) => r.reply_ms), 0.95),
      under_10s: +(interactive.filter((r) => r.reply_ms <= 10000).length / Math.max(1, interactive.length)).toFixed(3) },
    by_action: Object.fromEntries(Object.entries(groups).map(([a, rs]) => [a, { n: rs.length, ok: rs.filter((r) => r.ok === true).length, busy: rs.filter((r) => r.ok === "busy").length,
      reply_p50_s: sec(rs.map((r) => r.reply_ms), 0.5), reply_p95_s: sec(rs.map((r) => r.reply_ms), 0.95), done_p95_s: sec(rs.map((r) => r.done_ms), 0.95) }])),
    llm: { calls_per_s: +(chatCalls.length / C.seconds).toFixed(2), live_per_s: +(chatCalls.filter((c) => !c.priority).length / C.seconds).toFixed(2),
      completion_tok_per_s: +(chatCalls.reduce((a, c) => a + (c.completion_tokens || 0), 0) / C.seconds).toFixed(1), prompt_tok_per_s: +(chatCalls.reduce((a, c) => a + (c.prompt_tokens || 0), 0) / C.seconds).toFixed(1),
      call_p95_s: sec(chatCalls.map((c) => c.ms), 0.95), errors: chatCalls.filter((c) => c.status !== 200).length },
    status };
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 1));
  fs.writeFileSync(path.join(OUT, "llm_calls.jsonl"), calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  readTrace(); if (fs.existsSync(TRACE)) fs.copyFileSync(TRACE, path.join(OUT, "trace.jsonl")); // the checks that label a distillation log
  log(`load ${N} users: ${summary.actions} actions, interactive p95 ${summary.interactive.p95_s} s, under 10 s ${summary.interactive.under_10s}, LLM ${summary.llm.calls_per_s}/s, failed ${summary.failed}`);
}
gw.kill("SIGTERM");
log("USERSIM DONE", OUT);
process.exit(0);
