// Client for the LLM server (OpenAI-compatible). LLM_URL points at whichever runs the model:
//   OpenVINO GenAI (llm-server, the B70 deployment):  http://127.0.0.1:8000/v1, LLM_MODEL=Qwen3-4B-int4-ov
//   Ollama on an NVIDIA card (dev server's RTX 3090): http://127.0.0.1:11434/v1, LLM_MODEL=qwen3:4b
const BASE = (process.env.LLM_URL || "http://127.0.0.1:8000/v1").replace(/\/$/, "");
const BIG = process.env.LLM_MODEL || "Qwen3-4B-int4-ov";
const TIMEOUT = +(process.env.LLM_TIMEOUT_MS || 180000);
const THINK = /<think>[\s\S]*?<\/think>\s*/g;

import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import * as trace from "./trace.js";

// Distillation (server/distill): one LoRA adapter per agent role on a small model, trained on this model's answers.
// server/distill/roles.json maps each call's purpose to a role. Both switches are off by default:
//   DISTILL_LOG=<file>   append every call as one JSON line: the exact messages, sampling, output, tokens, latency and
//                        the trace run and step it belongs to (labels are joined from the trace later)
//   SMALL_LLM_URL=<url> SMALL_ROLES=tactics,booking|all   those roles' calls go to the small model's server, with
//                        model=<role> (vLLM --lora-modules <role>=<adapter>); every other call stays on LLM_URL
const DISTILL = process.env.DISTILL_LOG ? (fs.mkdirSync(path.dirname(path.resolve(process.env.DISTILL_LOG)), { recursive: true }), fs.createWriteStream(path.resolve(process.env.DISTILL_LOG), { flags: "a" })) : null;
const SMALL_URL = (process.env.SMALL_LLM_URL || "").replace(/\/$/, "");
const SMALL = new Set((process.env.SMALL_ROLES || "").split(",").map((x) => x.trim()).filter(Boolean));
const ROLE_MAP = DISTILL || (SMALL_URL && SMALL.size) ? JSON.parse(fs.readFileSync(process.env.DISTILL_ROLES || new URL("../../server/distill/roles.json", import.meta.url), "utf8")).roles : {};
const ROLES = Object.entries(ROLE_MAP).flatMap(([role, r]) => r.purposes.map((p) => [role, new RegExp(p)]));
const BIG_ONLY = new Set(Object.keys(ROLE_MAP).filter((r) => ROLE_MAP[r].small === false)); // roles with no adapter: never routed
const roles = new Map();
export const roleOf = (purpose) => { if (!roles.has(purpose)) roles.set(purpose, ROLES.find(([, re]) => re.test(purpose))?.[0] ?? "other"); return roles.get(purpose); };

// Two lanes share the model. "live": a player is waiting (web chat, voice, Telegram replies, round table).
// "background": work the station starts on a clock (pre-session meal advice, research, reflection). Code run inside
// background(fn) is in the background lane, including every LLM call it makes further down.
// With LLM_PRIORITY=1 the lane becomes the request priority (vLLM --scheduling-policy priority: lower runs first),
// so a player's question never queues behind a batch of proactive messages. Other servers ignore it, so it is off by default.
// "booking": the booking agent driving a venue's website. The player was told "On it" and the run takes a minute or
// two anyway, so its 7 to 16 calls in a row go behind live replies but ahead of the station's background work.
const lane = new AsyncLocalStorage();
const PRIORITY = process.env.LLM_PRIORITY === "1";
const BG_PRIORITY = +(process.env.LLM_BG_PRIORITY || 10);
const BOOKING_PRIORITY = +(process.env.LLM_BOOKING_PRIORITY || 5);
// "meeting": the round table. A player waits for it too, but it takes 15 to 25 s anyway and runs up to five turns at
// once, so its calls go just behind web chat and Telegram replies (whose target is 10 s) and ahead of bookings.
const MEETING_PRIORITY = +(process.env.LLM_MEETING_PRIORITY || 1);
export const background = (fn) => lane.run("background", fn);
export const bookingLane = (fn) => lane.run("booking", fn);
export const meetingLane = (fn) => lane.run("meeting", fn);
export const laneOf = () => lane.getStore() || "live";
const priorityOf = (l) => (l === "background" ? BG_PRIORITY : l === "booking" ? BOOKING_PRIORITY : l === "meeting" ? MEETING_PRIORITY : 0);

// per-lane counters for /api/status and load tests
// (busy: calls turned away at the gate below)
const lanes = Object.fromEntries(["live", "meeting", "booking", "background"].map((k) => [k, { calls: 0, inFlight: 0, ms: 0, tokens: 0, errors: 0, busy: 0 }]));
export const laneStats = () => Object.fromEntries(Object.entries(lanes).map(([k, v]) => [k, { ...v, meanMs: v.calls ? Math.round(v.ms / v.calls) : null }]));

// ---- admission: a gate on the calls a player waits on ----
// gate(max, waitMs): at most max() at once; one more waits up to waitMs() for a free place and then is turned away
// (enter() gives null), so under a flood a player hears "busy" in seconds instead of queueing behind everyone.
// Used here for the model and in safety/guard.js for Llama Guard.
export function gate(max, waitMs) {
  let n = 0, turnedAway = 0, admitted = 0;
  const q = [];
  const leave = () => { let done = false; return () => { if (done) return; done = true; n--; next(); }; };
  const next = () => { while (q.length && n < max()) { const w = q.shift(); clearTimeout(w.t); n++; admitted++; w.ok(leave()); } };
  return {
    // a function to call when done, or null when no place came free in time
    enter() {
      if (n < max() && !q.length) { n++; admitted++; return Promise.resolve(leave()); }
      return new Promise((ok) => { const w = { ok }; w.t = setTimeout(() => { q.splice(q.indexOf(w), 1); turnedAway++; ok(null); }, waitMs()); q.push(w); });
    },
    state: () => ({ max: max(), inFlight: n, waiting: q.length, admitted, turnedAway }),
  };
}
// The live and meeting lanes (a player waits) share LLM_LIVE_MAX places with the model (24; vLLM batches them), and a
// call over it waits LLM_LIVE_WAIT_MS (3 s) at most. Then it fails at once with a busy error (isBusy), which the
// caller answers with busyText ("busy, try again in a moment") or its own code-made fallback. Booking and background
// calls have their own limits (jobs.js) and a lower priority, and do not count.
const live = gate(() => +(process.env.LLM_LIVE_MAX || 24), () => +(process.env.LLM_LIVE_WAIT_MS || 3000));
export const isBusy = (e) => !!e?.busy;
const busyError = () => Object.assign(new Error("the model is busy: too many players at once"), { busy: true });
export const busyText = (zh) => (zh ? "現在使用的人太多，請稍等一下再試。" : "Busy right now: too many players at once. Try again in a moment.");
export const liveGate = () => live.state();

export async function chat(messages, opts = {}) {
  const ln = laneOf(), L = lanes[ln];
  const out = ln === "live" || ln === "meeting" ? await live.enter() : () => {};
  if (!out) { L.busy++; throw busyError(); }
  L.inFlight++;
  const t0 = Date.now();
  try { const r = await chatOnce(messages, opts); L.calls++; L.ms += Date.now() - t0; L.tokens += r.tokens ?? 0; return r; }
  catch (e) { L.errors++; throw e; }
  finally { L.inFlight--; out(); }
}

// stop: strings that end the answer early (OpenAI "stop"); the one that matched comes back as `stopped` (vLLM's stop_reason)
async function chatOnce(messages, { maxTokens = 260, temperature = 0.4, purpose = "LLM call", stop = null } = {}) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT);
  // Qwen3 reasoning off: coaching replies need to be quick (the OpenVINO server also does this itself)
  const msgs = messages.map((m, i) => (i === messages.length - 1 && m.role === "user" && !/\/no_think/.test(m.content) ? { ...m, content: m.content + " /no_think" } : m));
  const t0 = Date.now();
  const role = ROLES.length ? roleOf(purpose) : null, small = !!SMALL_URL && role !== "other" && !BIG_ONLY.has(role) && (SMALL.has(role) || SMALL.has("all"));
  const URL_ = small ? SMALL_URL : BASE, MODEL = small ? role : BIG;
  try {
    const body = JSON.stringify({ model: MODEL, messages: msgs, max_tokens: maxTokens, temperature, ...(stop ? { stop } : {}),
      ...(PRIORITY ? { priority: priorityOf(laneOf()) } : {}) });
    // a kept-alive connection the server had just closed fails at once ("socket hang up"), and a proxy in between
    // turns that into 502: the request never reached the model, so it is sent once more
    let r;
    for (let k = 0; ; k++) {
      const t1 = Date.now();
      try { r = await fetch(`${URL_}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal, body }); }
      catch (e) { if (k || ctl.signal.aborted || Date.now() - t1 > 2000) throw e; continue; }
      if (!k && (r.status === 502 || r.status === 503) && Date.now() - t1 < 2000) { await r.text().catch(() => ""); continue; }
      break;
    }
    if (!r.ok) throw new Error(`LLM server ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json(), secs = (Date.now() - t0) / 1000, n = j.usage?.completion_tokens;
    const text = j.choices[0].message.content.replace(THINK, "").trim(), run = trace.current();
    if (DISTILL) DISTILL.write(JSON.stringify({ id: j.id, at: t0, run: run?.id ?? null, kind: run?.kind ?? null, who: run?.who ?? null, step: run ? run.steps.length : null,
      role, purpose, lane: laneOf(), model: MODEL, messages: msgs, params: { max_tokens: maxTokens, temperature, stop }, output: j.choices[0].message.content,
      stopped: j.choices[0].stop_reason ?? null, finish: j.choices[0].finish_reason ?? null, prompt_tokens: j.usage?.prompt_tokens ?? null, tokens: n ?? null, ms: Date.now() - t0 }) + "\n");
    trace.step("llm", purpose, { model: MODEL, lane: laneOf(), ms: Date.now() - t0, tokens: n ?? null, out: text.replace(/\s+/g, " ") });
    return { text, tokens: n, stopped: typeof j.choices[0].stop_reason === "string" ? j.choices[0].stop_reason : null,
      timing: j.timing ?? { seconds: +secs.toFixed(2), tokens_per_s: n ? +(n / secs).toFixed(1) : null, device: process.env.LLM_DEVICE || "GPU" } };
  } finally { clearTimeout(t); }
}

export async function health() {
  const base = BASE.replace(/\/v1$/, "");
  try { // OpenVINO llm-server
    const r = await fetch(base + "/health", { signal: AbortSignal.timeout(3000) });
    if (r.ok) return { url: BASE, ...(await r.json()) };
  } catch { /* try the OpenAI model list below */ }
  try { // any OpenAI-compatible server (Ollama, vLLM, OpenVINO Model Server)
    const r = await fetch(BASE + "/models", { signal: AbortSignal.timeout(3000) });
    const ids = (await r.json()).data?.map((m) => m.id) ?? [];
    return { url: BASE, ready: ids.includes(BIG), model: BIG, device: process.env.LLM_DEVICE || "GPU", error: ids.includes(BIG) ? null : `model ${BIG} not loaded` };
  } catch (e) {
    return { url: BASE, ready: false, error: String(e.message || e) };
  }
}
