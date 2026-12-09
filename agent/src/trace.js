// Agent trace: every run (a Telegram message, a button, a web chat, a nightly research or reflection run, a
// reminder) records its steps: LLM calls, tool calls, checks, messages and the moments it waits for a person.
// The current run travels with the async call chain (AsyncLocalStorage), so deep code adds steps without plumbing.
// Finished runs are appended to a JSON-lines file on the station; the web app shows them live.
// Privacy: server.js sets the caller of each request (asCaller: its thread key, u:<id> or guest:<…>, and whether it is
// an admin) for the whole request, so every run started inside it is tagged with a hash of that key (never the key
// itself: a guest key is the guest's cookie). recent() then shows a caller their own runs in full and everybody
// else's without their text; forget() removes a person's runs. The file rotates daily (trace.YYYY-MM-DD.jsonl next to
// it) and is kept KEEP_DAYS days. Reads come from an in-memory tail of the newest runs, loaded once, asynchronously.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

const FILE = path.resolve(process.env.TRACE_FILE || "data/trace.jsonl");
const als = new AsyncLocalStorage(), callers = new AsyncLocalStorage();
const MAX_STEPS = 400;
export const KEEP_DAYS = +(process.env.TRACE_KEEP_DAYS || 14);
const CACHE = 2000; // the newest runs kept in memory: the most an admin may ask for
const TAIL_BYTES = 16 * 1024 * 1024; // read at most this much from the end of each file when loading
const clip = (v, n = 160) => (typeof v === "string" ? (v.length > n ? v.slice(0, n - 1) + "…" : v) : v);
const owner = (key) => (key ? crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 24) : null);

// ---- who is asking --------------------------------------------------------------------------------------------------
// who: { key, admin } for the request being handled (server.js); runs and code deeper in the request read it back
export const asCaller = (who, fn) => callers.run(who, fn);
export const caller = () => callers.getStore() ?? null;

// ---- the files: today's file and the rotated days -------------------------------------------------------------------
const ext = path.extname(FILE), base = path.basename(FILE, ext), dir = path.dirname(FILE);
const dayOf = (t) => new Date(t).toLocaleDateString("sv"); // YYYY-MM-DD in the station's time zone
const rotatedRe = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(\\d{4}-\\d{2}-\\d{2})${ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
// the rotated files, newest first: [{ file, day }]
const rotated = () => { try { return fs.readdirSync(dir).map((f) => ({ file: path.join(dir, f), day: f.match(rotatedRe)?.[1] })).filter((x) => x.day).sort((a, b) => b.day.localeCompare(a.day)); } catch { return []; } };
const cutoff = () => dayOf(Date.now() - (KEEP_DAYS - 1) * 864e5); // the oldest day still kept (today counts as one)
function prune() { for (const { file, day } of rotated()) if (day < cutoff()) fs.rmSync(file, { force: true }); }
// rewrite a file keeping only the lines keep(line) accepts (temp file, then rename); returns how many went
function filterFile(file, keep) {
  let text; try { text = fs.readFileSync(file, "utf8"); } catch { return 0; }
  const lines = text.split("\n").filter(Boolean), kept = lines.filter(keep);
  if (kept.length === lines.length) return 0;
  if (!kept.length) { fs.rmSync(file, { force: true }); return lines.length; }
  const tmp = `${file}.${process.pid}.tmp`, fd = fs.openSync(tmp, "w");
  try { fs.writeFileSync(fd, kept.join("\n") + "\n"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  return lines.length - kept.length;
}
// once a day, on the first write: today's file becomes trace.<its day>.jsonl, runs older than KEEP_DAYS are dropped
let fileDay = null;
function rotate() {
  const today = dayOf(Date.now());
  if (fileDay === null) { try { fileDay = dayOf(fs.statSync(FILE).mtimeMs); } catch { fileDay = today; } }
  if (fileDay === today) return;
  const to = path.join(dir, `${base}.${fileDay}${ext}`);
  try {
    if (fs.existsSync(FILE)) {
      if (fs.existsSync(to)) { fs.appendFileSync(to, fs.readFileSync(FILE)); fs.rmSync(FILE); } else fs.renameSync(FILE, to);
      const oldest = new Date(cutoff() + "T00:00").getTime();
      filterFile(to, (l) => { try { return JSON.parse(l).at >= oldest; } catch { return false; } });
    }
    prune();
  } catch (e) { console.error(`trace: rotating ${FILE} failed: ${e.message}`); }
  fileDay = today;
  if (cache) cache = cache.filter((r) => dayOf(r.at) >= cutoff());
}

// ---- the in-memory tail ---------------------------------------------------------------------------------------------
let cache = null; // oldest first, at most CACHE runs; null until loaded
const fresh = []; // runs finished while the files were being read
async function tailOf(file) {
  let fh; try { fh = await fs.promises.open(file, "r"); } catch { return []; }
  try {
    const { size } = await fh.stat(), from = Math.max(0, size - TAIL_BYTES), buf = Buffer.alloc(size - from);
    await fh.read(buf, 0, buf.length, from);
    const lines = buf.toString("utf8").split("\n"); if (from > 0) lines.shift(); // the first line may be cut
    return lines;
  } finally { await fh.close(); }
}
const loading = (async () => {
  const out = [];
  try { prune(); } catch { /* the folder may not exist yet */ }
  for (const file of [FILE, ...rotated().map((x) => x.file)]) {
    const lines = await tailOf(file);
    for (let i = lines.length - 1; i >= 0 && out.length < CACHE; i--) { if (!lines[i]) continue; try { out.push(JSON.parse(lines[i])); } catch { /* a damaged line */ } }
    if (out.length >= CACHE) break;
  }
  const ids = new Set(out.map((r) => r.id));
  cache = [...out.reverse(), ...fresh.filter((r) => !ids.has(r.id))].slice(-CACHE);
  fresh.length = 0;
})().catch((e) => { console.error(`trace: loading ${FILE} failed: ${e.message}`); cache = [...fresh]; });
function remember(r) { if (cache) { cache.push(r); if (cache.length > CACHE) cache.splice(0, cache.length - CACHE); } else fresh.push(r); }

// ---- recording ------------------------------------------------------------------------------------------------------
// meta: { who, input, key? }; key defaults to the caller of the request this run was started in
export async function run(kind, meta, fn) {
  const r = { id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind, who: meta.who ?? null, input: clip(meta.input ?? ""), at: Date.now(), steps: [], owner: owner(meta.key ?? caller()?.key ?? null) };
  return als.run(r, async () => {
    try { const out = await fn(); r.status = "ok"; return out; }
    catch (e) { r.status = "error"; r.error = clip(String(e.message || e)); throw e; }
    finally {
      r.ms = Date.now() - r.at;
      if (r.steps.length) {
        try { fs.mkdirSync(dir, { recursive: true }); rotate(); fs.appendFileSync(FILE, JSON.stringify(r) + "\n"); } catch (e) { console.error(`trace: writing ${FILE} failed: ${e.message}`); }
        remember(r);
      }
    }
  });
}

// type: llm | tool | check | message | human
export function step(type, name, detail = {}) {
  const r = als.getStore(); if (!r || r.steps.length >= MAX_STEPS) return;
  const d = Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, clip(v)]));
  r.steps.push({ t: Date.now() - r.at, type, name, ...d });
}
// time a step: detail.result(value) adds what came back
export async function timed(type, name, detail, fn) {
  const r = als.getStore(), t0 = Date.now(), { result, ...rest } = detail;
  try {
    const v = await fn();
    if (r) step(type, name, { ...rest, ...(result ? result(v) : {}), ms: Date.now() - t0, t0: t0 - r.at });
    return v;
  } catch (e) { if (r) step(type, name, { ...rest, error: String(e.message || e), ms: Date.now() - t0, t0: t0 - r.at }); throw e; }
}
export const current = () => als.getStore();

// ---- reading --------------------------------------------------------------------------------------------------------
// Someone else's run keeps its shape (kind, time, status, the steps' types, names and numbers) without its text: the
// input, the model's output, messages, queries, names and screenshots go. Step details are kept only when they are
// numbers, yes/no, or one of the labels below, which the code sets (never a person's words).
const LABELS = new Set(["model", "lane", "verdict", "action", "categories", "coach", "via", "rule", "want", "fallback", "precision", "reranked", "gate"]);
const PLACE = new Set(["lat", "lon"]); // numbers, but where a player lives: never shown to others
const CHANNELS = new Set(["web", "nightly", "station", "messenger"]);
const stepName = (s) => String(s ?? "").replace(/"[^"]*"( = .*)?$/, "\"…\"").replace(/"[^"]*"/g, "\"…\"").replace(/^.+ answered$/, "a player answered");
function redact(r) {
  return {
    id: r.id, kind: r.kind, who: CHANNELS.has(r.who) ? r.who : String(r.kind ?? "").startsWith("telegram") ? "telegram" : null, input: "", at: r.at, ms: r.ms, status: r.status, own: false, redacted: true,
    steps: (r.steps || []).map((s) => Object.fromEntries(Object.entries(s).flatMap(([k, v]) =>
      k === "name" ? [[k, stepName(v)]] : PLACE.has(k) ? [] : k === "type" || typeof v === "number" || typeof v === "boolean" || v === null || (LABELS.has(k) && typeof v === "string" && v.length <= 80) ? [[k, v]] : []))),
  };
}
const shown = (r, mine) => { const { owner: _, ...rest } = r; return { ...rest, own: mine }; };
// the newest n runs (of a kind), newest first, as this caller may see them: { key, admin }
export async function recent(n = 40, kind = null, { key = null, admin = false } = {}) {
  await loading;
  const me = owner(key), out = [];
  for (let i = cache.length - 1; i >= 0 && out.length < n; i--) {
    const r = cache[i]; if (kind && r.kind !== kind) continue;
    const mine = !!me && r.owner === me;
    out.push(admin || mine ? shown(r, mine) : redact(r));
  }
  return out;
}
// may this caller see the run's screenshots (/api/shot/<run id>/…)? Only its owner and an admin, and only a known run.
export function mayOpen(runId, { key = null, admin = false } = {}) {
  if (admin) return true;
  const r = cache?.find((x) => x.id === runId);
  return !!r && !!key && r.owner === owner(key);
}
// "delete my data": every run started by these keys goes, from memory, today's file and the rotated ones
export async function forget(keys) {
  const gone = new Set([keys].flat().filter(Boolean).map(owner)); if (!gone.size) return 0;
  await loading;
  cache = cache.filter((r) => !gone.has(r.owner));
  const keep = (l) => { const m = l.match(/"owner":"([0-9a-f]+)"/); return !(m && gone.has(m[1])); };
  let n = 0;
  for (const file of [FILE, ...rotated().map((x) => x.file)]) n += filterFile(file, keep);
  return n;
}
