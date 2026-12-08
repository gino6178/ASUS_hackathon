// Voice input: speech to text on this station's CPU, with Meta's Omnilingual ASR CTC 1B in a Python worker
// (media/asr_worker.py) that stays loaded while clips come in and stops after ASR_IDLE_MIN minutes without one.
// The web app's mic button records a clip (WebM/Opus in Chrome, MP4/AAC in Safari), sends it here and gets the words
// back, which it then sends to the coaches like typed text (so they meet the same safety check). ffmpeg turns the
// clip into 16 kHz mono WAV first; the clip and the WAV are deleted once read, only the words are returned.
//   VOICE=on       turns it on (off by default: it needs the venv in ~/sc-cpu/asr, about 4 GB of RAM while loaded,
//                  and about a second of CPU per second of speech on this VM: docs/voice.md)
//   ASR_PYTHON     the worker's Python (default ~/sc-cpu/asr/bin/python); ASR_MODEL (omniASR_CTC_1B)
//   VOICE_MAX_BYTES (4 MB) and VOICE_MAX_SECONDS (30): a bigger or longer clip is refused (413)
// Routes: GET /api/voice (state), POST /api/voice/warm (load the model now: the mic was opened),
//         POST /api/voice/transcribe?lang=zh-TW|en (body: the audio bytes) -> { text, seconds, audioSeconds }
// Ported from Serve (github.com/gino6178/serve-meta-hackathon, agent/src/media/asr.js, MIT, the same author).
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pyWorker } from "../safety/pyworker.js";
import * as trace from "../trace.js";

export const enabled = () => process.env.VOICE === "on";
const PY = () => process.env.ASR_PYTHON || path.join(os.homedir(), "sc-cpu/asr/bin/python");
const WORKER = process.env.ASR_WORKER || path.join(path.dirname(fileURLToPath(import.meta.url)), "asr_worker.py"); // ASR_WORKER: a stand-in, for tests
const IDLE = () => +(process.env.ASR_IDLE_MIN || 10) * 60000;
export const MAX_BYTES = +(process.env.VOICE_MAX_BYTES || 4 * 2 ** 20), MAX_SECONDS = +(process.env.VOICE_MAX_SECONDS || 30);
const MAX_WAITING = +(process.env.VOICE_MAX_WAITING || 4);
export const stats = { clips: 0, failed: 0, refused: 0, audioSeconds: 0, seconds: 0, last: null, loadSeconds: null };
let idle = null, loaded = false, waiting = 0;
const omni = pyWorker({
  name: "the speech worker", byId: true, readyLine: true, stderr: "ignore", readyMs: +(process.env.ASR_READY_MS || 900000), // the first load downloads the weights
  spec: () => ({ python: PY(), args: [WORKER], env: { PYTHONUNBUFFERED: "1", ASR_THREADS: process.env.ASR_THREADS || "4" } }),
});
export const available = () => fs.existsSync(PY()) && fs.existsSync(WORKER);
const start = () => omni.start().then((j) => { if (j?.seconds != null && !loaded) stats.loadSeconds = j.seconds; loaded = true; return j; });
const rest = () => { clearTimeout(idle); idle = setTimeout(() => { omni.stop(); loaded = false; }, IDLE()); idle.unref?.(); };
// load the model ahead of a clip (the app asks when its mic opens); false when there is no model on this station
export function warm() {
  if (!enabled() || !available()) return false;
  start().then(rest, () => {});
  return true;
}

const run = (cmd, args) => new Promise((ok, fail) => execFile(cmd, args, { timeout: 60000 }, (e, out) => (e ? fail(e) : ok(out))));
// the clip -> 16 kHz mono WAV; one second past the cap is decoded, so a longer clip can be told apart and refused
async function toWav(src, dst) {
  try { await run("ffmpeg", ["-v", "error", "-y", "-i", src, "-t", String(MAX_SECONDS + 1), "-ac", "1", "-ar", "16000", "-f", "wav", dst]); }
  catch (e) { const err = new Error(`could not read the audio (${String(e.message).split("\n")[0].slice(0, 120)})`); err.code = 400; throw err; }
  return +(Math.max(0, fs.statSync(dst).size - 44) / 32000).toFixed(2); // 16 kHz, 16-bit mono
}

// audio bytes -> { text, seconds, audioSeconds }. lang: "zh-TW" writes Chinese in Traditional characters.
export async function transcribe(bytes, { lang = null } = {}) {
  if (!available()) { const e = new Error("speech to text is not set up on this station"); e.code = 503; throw e; }
  if (waiting >= MAX_WAITING) { const e = new Error("too many voice clips are waiting; try again in a moment"); e.code = 503; throw e; }
  const id = crypto.randomUUID(), src = path.join(os.tmpdir(), `sc-voice-${id}`), wav = `${src}.wav`, t0 = Date.now();
  waiting++;
  fs.writeFileSync(src, bytes);
  try {
    const audioSeconds = await toWav(src, wav);
    if (audioSeconds > MAX_SECONDS) { stats.refused++; const e = new Error(`the clip is longer than ${MAX_SECONDS} s`); e.code = 413; throw e; }
    if (audioSeconds < 0.2) { const e = new Error("the clip is empty"); e.code = 400; throw e; }
    await start(); clearTimeout(idle);
    const r = await omni.call({ path: wav, lang: null, traditional: lang !== "en" }, { timeoutMs: +(process.env.ASR_TIMEOUT_S || 120) * 1000 });
    if (r.error) throw new Error(r.error);
    stats.clips++; stats.audioSeconds += audioSeconds; stats.seconds += r.seconds;
    stats.last = { at: Date.now(), audioSeconds, seconds: r.seconds, total: (Date.now() - t0) / 1000 };
    trace.step("tool", "speech to text (Omnilingual ASR, CPU)", { audio: `${audioSeconds} s`, ms: Date.now() - t0 });
    return { text: r.text, seconds: r.seconds, audioSeconds, total: +((Date.now() - t0) / 1000).toFixed(2) };
  } catch (e) { if (e.code !== 413 && e.code !== 400) stats.failed++; throw e; }
  finally { waiting--; fs.rmSync(src, { force: true }); fs.rmSync(wav, { force: true }); rest(); }
}

// the request body, up to MAX_BYTES (null when it is bigger: the rest is read and dropped, not kept, so the client
// gets its 413 instead of a reset connection)
const bytesOf = (req) => new Promise((ok) => {
  const parts = []; let n = 0, over = false;
  req.on("data", (c) => { if (over) return; n += c.length; if (n > MAX_BYTES) { over = true; parts.length = 0; return; } parts.push(c); });
  req.on("end", () => ok(over ? null : Buffer.concat(parts)));
  req.on("error", () => ok(null));
});

export async function route(req, res, u, send) {
  if (!u.pathname.startsWith("/api/voice")) return false;
  const p = u.pathname.replace(/\/$/, "");
  if (p === "/api/voice" && req.method === "GET") return send(200, { enabled: enabled(), available: available(), loaded, maxSeconds: MAX_SECONDS, maxBytes: MAX_BYTES, model: process.env.ASR_MODEL || "omniASR_CTC_1B", device: "CPU", stats }), true;
  if (!enabled()) return send(503, { error: "Voice input is off on this station (VOICE=on turns it on)." }), true;
  if (p === "/api/voice/warm" && req.method === "POST") return send(200, { warming: warm(), loaded }), true;
  if (p === "/api/voice/transcribe" && req.method === "POST") {
    const type = String(req.headers["content-type"] || "");
    const bytes = await bytesOf(req);
    if (!/^(audio\/|video\/webm|video\/mp4|application\/octet-stream)/.test(type)) return send(415, { error: "Send the recording itself (an audio/* body)." }), true;
    if (!bytes) return send(413, { error: `The clip is bigger than ${Math.round(MAX_BYTES / 2 ** 20)} MB.` }), true;
    if (!bytes.length) return send(400, { error: "The clip is empty." }), true;
    const lang = ["zh-TW", "en"].includes(u.searchParams.get("lang")) ? u.searchParams.get("lang") : null;
    try { return send(200, { ...(await transcribe(bytes, { lang })), lang }), true; }
    catch (e) { return send(e.code || 500, { error: String(e.message || e) }), true; }
  }
  return send(404, { error: "not found" }), true;
}
