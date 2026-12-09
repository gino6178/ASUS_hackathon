// Perception jobs: an uploaded match video -> the perception worker (perception/, a GPU container started by
// server/perception.sh) -> the match data for that video, which only its owner can open. One job at a time; the others
// wait in a queue kept on disk, so a restart of the gateway picks it up where it was.
//   POST /api/perception?name=<file>&corners=<json>[&names=A;B]  body: the video bytes   -> { id, position }
//   GET  /api/perception/<id>   -> { state: queued | running | done | failed, stage, p, stages, open, auto, error }
//   GET  /api/perception        -> the caller's own jobs: { current, waiting, jobs }
//   GET  /api/perception/<id>/f/<path>  -> one of the job's results by its path in the web app: data/m/<id>/<file>.json,
//        media/rallies/<id>__<n>.mp4, data/highlights/<id>.json or media/highlights/<id>/<file> (byte ranges, so clips seek)
// Who: every job records its owner, the caller's key as agent/agent.js who() gives it (u:<account id>, or guest:<id> for
// the demo's guest cookie). The routes above answer the owner only, and 404 to anyone else, as for a job that does not
// exist. An upload from before owners were recorded opens for the account that has it among its uploaded matches
// (accounts.js watchUpload). A job id is u-YYYYMMDD-<32 hex digits>: 16 random bytes, not guessable.
// Limits: a signed-in account uploads up to PERCEPTION_MAX_MB (2048), a guest up to PERCEPTION_GUEST_MAX_MB (300). An
// upload is refused when it would leave less than PERCEPTION_MIN_FREE_GB (15) free on the spool's disk, when its first
// bytes are not an MP4/MOV (ISO base media) or WebM/MKV (Matroska) container whatever its name says, and while the
// caller already has PERCEPTION_PER_OWNER (3) videos waiting or being analysed.
// Retention: an upload and everything made from it are deleted PERCEPTION_KEEP_DAYS (30) days after the upload, checked
// every hour. forgetUploads(ids) and forgetOwner(key) delete them at once (an account's "delete my data").
// Files: the gateway and the worker share PERCEPTION_SPOOL: uploads/<id>.<ext>, queue/<id>.json (the next job, written
// here), jobs/<id>.json (progress, written by the worker), out/<id>/ (data/m/<id>/*.json, media/rallies/*.mp4) and
// state.json (this queue: the jobs, their owners and their order; written to a temporary file, then renamed). A
// finished job's results move to PERCEPTION_PRIVATE (default perception/private, outside the web folders), under the
// same paths as in the web app. Copies an older gateway published into the web folders (PERCEPTION_WEB, default
// web/dist,web/public) are moved there when the gateway starts.
// Next to each job the court fit's horizon step runs: `server/perception.sh horizon` (MapAnything on the CPU, in the
// highlights image, never on the GPU; at most HZ_TIMEOUT s, cached per video in the spool's horizon/). The worker
// waits for it before fitting the court and does without it if it fails. PERCEPTION_HORIZON=off turns it off.
import fs from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import crypto from "node:crypto";
import * as accounts from "./accounts.js";
import * as atomic from "./atomic.js";
import { sendFile } from "../../server/static.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const ROOT = path.resolve(HERE, "../..");
const SPOOL = path.resolve(process.env.PERCEPTION_SPOOL || path.join(ROOT, "perception/spool"));
export const PRIVATE = path.resolve(process.env.PERCEPTION_PRIVATE || path.join(ROOT, "perception/private"));
const LEGACY = (process.env.PERCEPTION_WEB || "web/dist,web/public").split(",").filter((d) => d.trim()).map((d) => path.resolve(ROOT, d.trim()));
const STATE = path.join(SPOOL, "state.json");
const MB = 2 ** 20, GB = 2 ** 30, DAY = 864e5;
for (const d of ["uploads", "queue", "jobs", "out"]) fs.mkdirSync(path.join(SPOOL, d), { recursive: true });

// the limits, read on every use so a test (or an operator) can change them without a restart
const num = (k, d) => { const v = process.env[k]; return v != null && v !== "" && Number.isFinite(+v) ? +v : d; };
const limits = () => ({ account: num("PERCEPTION_MAX_MB", 2048) * MB, guest: num("PERCEPTION_GUEST_MAX_MB", 300) * MB, minFree: num("PERCEPTION_MIN_FREE_GB", 15) * GB,
  perOwner: num("PERCEPTION_PER_OWNER", 3), keep: num("PERCEPTION_KEEP_DAYS", 30) * DAY, stale: num("PERCEPTION_STALE_MIN", 45) * 60e3 });

// an uploaded match's id (the 6-digit ids are from before the ids got 16 random bytes)
const UPLOAD = /^u-\d{8}-[0-9a-f]{6,32}$/;
export const isUpload = (id) => UPLOAD.test(String(id ?? ""));
const idOf = (name) => /^(u-\d{8}-[0-9a-f]{6,32})(?=[._]|$)/.exec(name)?.[1] ?? null;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const status = (id) => readJson(path.join(SPOOL, "jobs", id + ".json"));
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const ageOf = (p, now = Date.now()) => { try { return now - fs.statSync(p).mtimeMs; } catch { return 0; } };

// ---- the queue, kept on disk -------------------------------------------------------------------------------------
// jobs: id -> { id, name, owner, video, corners, names, event, state, at, bytes, error?, handed? }
const jobs = new Map();
let waiting = []; // ids not yet handed to the worker, in order
let current = null; // the id the worker has (or is about to pick up)

// The whole queue, written as every store is (atomic.js): to a temporary file, flushed to the disk, then renamed over
// state.json, so a crash or a full disk leaves the old file or the new one, never half of one. After a deletion the
// backup it keeps (state.json.bak) is rewritten too (scrub). A failed write is logged and the queue goes on in memory;
// the next change writes it again.
function save(opts) {
  try { atomic.writeSync(STATE, JSON.stringify({ jobs: [...jobs.values()], waiting, current }), opts); } catch (e) { console.error("perception: saving the queue:", e.message); }
}
function load() {
  const s = atomic.readJson(STATE, () => null);
  for (const j of s?.jobs || []) if (isUpload(j?.id)) jobs.set(j.id, j);
  waiting = (s?.waiting || []).filter((id) => jobs.get(id)?.state === "queued");
  for (const j of jobs.values()) if (j.state === "queued" && !waiting.includes(j.id)) waiting.push(j.id);
  current = s?.current && jobs.get(s.current)?.state === "running" ? s.current : null;
  for (const j of jobs.values()) if (j.state === "running" && j.id !== current) { j.state = "failed"; j.error = "the analysis stopped (the station restarted)"; }
  // handed over just before a restart and not picked up: hand it over again
  if (current && !status(current) && !fs.existsSync(path.join(SPOOL, "queue", current + ".json"))) handOver(jobs.get(current));
}

// An older gateway published uploads into the web folders under guessable ids: move them out of public reach, kept
// as jobs with no recorded owner (see canRead) that expire like any other upload, counted from the date in their id.
function migrate() {
  let moved = 0;
  const move = (from, to) => { if (!fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true }); } rm(from); moved++; };
  for (const web of LEGACY) {
    for (const [dir, pick] of [["data/m", (f) => f], ["media/rallies", idOf], ["data/highlights", idOf], ["media/highlights", (f) => f]]) {
      for (const f of ls(path.join(web, dir))) {
        const id = pick(f);
        if (!isUpload(id)) continue;
        move(path.join(web, dir, f), path.join(PRIVATE, dir, f));
        if (!jobs.has(id)) {
          const d = /^u-(\d{4})(\d{2})(\d{2})-/.exec(id), at = d ? Date.UTC(+d[1], +d[2] - 1, +d[3]) : Date.now();
          jobs.set(id, { id, name: null, owner: null, state: "done", at, legacy: true });
        }
      }
    }
  }
  if (moved) { save(); console.log(`perception: ${moved} uploaded files moved from the web folders to ${PRIVATE}`); }
}

function handOver(j) {
  let horizon = false;
  if (process.env.PERCEPTION_HORIZON !== "off") { // the worker waits for it before decoding the video
    try {
      horizon = true;
      spawn("bash", [path.join(ROOT, "server/perception.sh"), "horizon", path.join(SPOOL, j.video)], { detached: true, stdio: "ignore", env: { ...process.env, PERCEPTION_SPOOL: SPOOL } })
        .on("error", () => {}).unref();
    } catch { horizon = false; /* no bash here: the court is fitted without the horizon */ }
  }
  // written whole before the worker can see it (its temporary name does not end in .json)
  atomic.writeSync(path.join(SPOOL, "queue", j.id + ".json"), JSON.stringify({ id: j.id, video: j.video, corners: j.corners, names: j.names, event: j.event, horizon }));
}

function publish(id) { // the worker's output -> the private folder, under the web app's paths
  const out = path.join(SPOOL, "out", id);
  for (const d of ["data", "media"]) if (fs.existsSync(path.join(out, d))) fs.cpSync(path.join(out, d), path.join(PRIVATE, d), { recursive: true });
  rm(out);
}

function tick() {
  if (current) {
    const j = jobs.get(current), s = status(current);
    const over = s && ["done", "failed"].includes(s.state);
    if (!j) { // forgotten while the worker had it: what it leaves behind goes when it finishes (or now, if it never started)
      if (!over && s) return;
      removeFiles(current); current = null; save();
    } else if (!over) {
      // a worker that stopped mid-job (its container restarted) never finishes it: fail it after a long silence
      const queued = fs.existsSync(path.join(SPOOL, "queue", current + ".json"));
      const quiet = s ? ageOf(path.join(SPOOL, "jobs", current + ".json")) : Date.now() - (j.handed || j.at);
      if (queued || quiet < limits().stale) return;
      j.state = "failed"; j.error = "the analysis stopped without finishing";
      rm(path.join(SPOOL, j.video)); current = null; save();
    } else {
      if (s.state === "done") {
        try { publish(current); j.state = "done"; } catch (e) { j.state = "failed"; j.error = `publishing the results: ${e.message}`; }
      } else { j.state = "failed"; j.error = s.error; }
      rm(path.join(SPOOL, j.video)); // the video itself is not kept once it is analysed (or could not be)
      current = null; save();
    }
  }
  const id = waiting.shift();
  if (!id) return;
  const j = jobs.get(id);
  if (!j) { save(); return; }
  current = id; j.state = "running"; j.handed = Date.now();
  save();
  handOver(j);
}

// ---- who is asking -----------------------------------------------------------------------------------------------
const hasCookie = (req, k) => (req.headers.cookie || "").split(/;\s*/).some((c) => c.startsWith(k + "="));
// The caller ({ key, me }: me is the account when signed in), with the key agent/agent.js gives a thread. An upload
// (create) uses who(), which gives a new guest its cookie; reading uses keyOf(), which never makes one: a request
// with no cookie, or with one that is not a guest's, is nobody (null).
async function callerOf(req, res, create) {
  const agent = await import("./agent/agent.js");
  if (create) { const w = agent.who(req); if (w.setCookie) res.setHeader("set-cookie", w.setCookie); return { key: w.key, me: w.signedIn ? w.me : null }; }
  let key = null;
  if (typeof agent.keyOf === "function") key = agent.keyOf(req);
  else if (hasCookie(req, "sc_session") || hasCookie(req, "sc_guest")) { const w = agent.who(req); key = w.setCookie ? null : w.key; } // before keyOf existed
  return key ? { key, me: accounts.userOf(req) } : null;
}
const may = (j, w) => !!(j && w) && (j.owner ? j.owner === w.key
  // an upload from before owners were recorded: the account that has it among its uploaded matches
  : !!w.me && accounts.matchesOf(w.me).some((x) => x.m === j.id && x.source === "upload"));
// whether this request may read the uploaded match id (highlights.js asks too)
export async function canRead(req, id) { return isUpload(id) && may(jobs.get(id), await callerOf(req, null, false)); }

// ---- an upload -----------------------------------------------------------------------------------------------------
// The container from the file's first bytes: "bmff" (MP4, MOV, M4V: a box size, then ftyp or another top-level box)
// or "ebml" (WebM, MKV: the EBML magic number), else null.
const BOXES = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide", "pnot"]);
export function container(head) {
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return "ebml";
  if (head.length >= 8 && BOXES.has(head.toString("latin1", 4, 8))) return "bmff";
  return null;
}
const EXT = { bmff: [".mp4", ".mov", ".m4v"], ebml: [".mkv", ".webm"] };
export const NOT_VIDEO = "not a video file (MP4, MOV, WebM or MKV)";
export const DISK_FULL = "the station's disk is nearly full, so uploads are paused; please try again later";

let incoming = 0; // bytes promised by the uploads still arriving, set against the free disk space
function freeBytes() { try { const s = fs.statfsSync(SPOOL); return s.bavail * s.bsize; } catch { return Infinity; } }
const err = (code, msg) => Object.assign(new Error(msg), { code });

function upload(req, res, u, w) {
  return new Promise((ok, fail) => {
    const L = limits(), cap = w.me ? L.account : L.guest;
    const len = +(req.headers["content-length"] || 0);
    // refused before the body is read: the connection closes after the answer, so the rest of the file is not sent
    const early = (code, msg) => { res.setHeader("connection", "close"); req.pause(); fail(err(code, msg)); };
    if (len > cap) return early(413, `video larger than ${Math.round(cap / MB)} MB`);
    const need = len || cap;
    if (freeBytes() - incoming - need < L.minFree) return early(507, DISK_FULL);
    const mine = [...jobs.values()].filter((j) => j.owner === w.key && (j.state === "queued" || j.state === "running")).length;
    if (mine >= L.perOwner) return early(429, `you already have ${mine} videos waiting; please wait until they are analysed`);
    incoming += need;
    const name = String(u.searchParams.get("name") || "video.mp4").slice(0, 200);
    const id = `u-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(16).toString("hex")}`;
    let corners = null;
    try { const c = JSON.parse(u.searchParams.get("corners") || "null"); if (Array.isArray(c) && c.length === 4 && c.flat().every((v) => Number.isFinite(v) && v >= -0.5 && v <= 1.5)) corners = c; } catch { /* no corners */ }
    const names = (u.searchParams.get("names") || "").split(";").map((s) => s.trim().slice(0, 60));
    const part = path.join(SPOOL, "uploads", id + ".part");
    let out = null, n = 0, head = Buffer.alloc(0), kind = null, over = false;
    const stop = (code, msg) => {
      if (over) return;
      over = true; incoming -= need;
      res.setHeader("connection", "close"); req.pause();
      if (out) { out.once("close", () => rm(part)); out.destroy(); }
      rm(part);
      fail(err(code, msg));
    };
    const finished = () => {
      if (over) return;
      over = true; incoming -= need;
      if (n < 1000) { rm(part); return fail(err(400, "empty upload")); }
      const named = (/\.[a-z0-9]{2,4}$/i.exec(name)?.[0] || "").toLowerCase();
      const video = `uploads/${id}${EXT[kind].includes(named) ? named : EXT[kind][0]}`;
      try { fs.renameSync(part, path.join(SPOOL, video)); } catch (e) { rm(part); return fail(err(500, `saving the upload: ${e.message}`)); }
      jobs.set(id, { id, name, owner: w.key, video, corners, names: names[0] && names[1] ? { A: names[0], B: names[1] } : null, event: u.searchParams.get("event")?.slice(0, 120) || null,
        state: "queued", at: Date.now(), bytes: n });
      waiting.push(id);
      save();
      tick();
      ok(id);
    };
    req.on("data", (c) => {
      if (over) return;
      n += c.length;
      if (n > cap) return stop(413, `video larger than ${Math.round(cap / MB)} MB`);
      if (!kind) { // the first bytes decide: a video container is written to the disk, anything else never is
        head = Buffer.concat([head, c]);
        if (head.length < 12) return;
        if (!(kind = container(head))) return stop(415, NOT_VIDEO);
        c = head;
        out = fs.createWriteStream(part);
        out.on("error", (e) => stop(500, `saving the upload: ${e.message}`));
        out.on("finish", finished);
      }
      if (!out.write(c)) { req.pause(); out.once("drain", () => req.resume()); }
    });
    req.on("end", () => { if (over) return; if (!kind) return stop(n ? 415 : 400, n ? NOT_VIDEO : "empty upload"); out.end(); });
    req.on("close", () => { if (!req.complete) stop(400, "upload interrupted"); });
  });
}

function view(id) {
  const j = jobs.get(id), s = status(id) || {};
  if (!j) return null;
  const state = j.state;
  return { id, name: j.name, state, position: state === "queued" ? waiting.indexOf(id) + 1 : 0, stage: s.stage, p: s.p, msg: s.msg, stages: s.stages,
    elapsed: s.elapsed, error: j.error ?? s.error, auto: s.auto, open: state === "done" ? `match?m=${id}` : null };
}

// ---- deleting -------------------------------------------------------------------------------------------------------
// every file of an uploaded match: the video, the worker's files, the results (here and in the old web folders)
function removeFiles(id) {
  if (!isUpload(id)) return; // never a match the site ships
  for (const f of ls(path.join(SPOOL, "uploads"))) if (idOf(f) === id) rm(path.join(SPOOL, "uploads", f));
  for (const f of [`queue/${id}.json`, `queue/${id}.json.bak`, `jobs/${id}.json`, `out/${id}`]) rm(path.join(SPOOL, f));
  for (const root of [PRIVATE, ...LEGACY]) {
    rm(path.join(root, "data/m", id)); rm(path.join(root, "data/highlights", id + ".json")); rm(path.join(root, "media/highlights", id));
    for (const f of ls(path.join(root, "media/rallies"))) if (idOf(f) === id) rm(path.join(root, "media/rallies", f));
  }
}
// Deletes these uploaded matches and everything made from them (ids that are not uploads are ignored). A job the
// worker is analysing right now is dropped too; what the worker still writes for it is deleted when it stops.
// -> the number of jobs deleted
export function forgetUploads(ids) {
  let n = 0;
  const gone = [...new Set((ids || []).map(String))].filter(isUpload);
  for (const id of gone) {
    if (jobs.delete(id)) n++;
    waiting = waiting.filter((x) => x !== id);
    removeFiles(id);
  }
  if (gone.length) {
    save({ scrub: true }); // and not in state.json.bak either
    import("./highlights.js").then((h) => h.forgetMatches(gone)).catch(() => {}); // their highlight jobs and files
  }
  return n;
}
// every upload one caller made: an account's "u:<id>" or a guest's key (agent/agent.js who().key)
export const forgetOwner = (key) => (key ? forgetUploads([...jobs.values()].filter((j) => j.owner === key).map((j) => j.id)) : 0);

// Uploads older than the retention, and files no job accounts for (a gateway stopped mid-upload, a forgotten job the
// worker finished later) once they are as old. The horizon cache goes after the same time; it is only a cache.
export function sweep(now = Date.now()) {
  const L = limits();
  const old = [...jobs.values()].filter((j) => j.id !== current && now - j.at > L.keep).map((j) => j.id);
  if (old.length) forgetUploads(old);
  const stray = (dir, f) => { const id = idOf(f); if (id && !jobs.has(id) && id !== current && ageOf(path.join(dir, f), now) > L.keep) rm(path.join(dir, f)); };
  for (const d of ["uploads", "queue", "jobs", "out"]) for (const f of ls(path.join(SPOOL, d))) stray(path.join(SPOOL, d), f);
  for (const f of ls(path.join(SPOOL, "uploads"))) if (f.endsWith(".part") && ageOf(path.join(SPOOL, "uploads", f), now) > DAY && !jobs.has(idOf(f))) rm(path.join(SPOOL, "uploads", f));
  for (const d of ["data/m", "media/rallies", "data/highlights", "media/highlights"]) for (const f of ls(path.join(PRIVATE, d))) stray(path.join(PRIVATE, d), f);
  for (const f of ls(path.join(SPOOL, "horizon"))) if (/^[0-9a-f]{16}-\d+\.json$/.test(f) && ageOf(path.join(SPOOL, "horizon", f), now) > L.keep) rm(path.join(SPOOL, "horizon", f));
  return old.length;
}

try { load(); migrate(); sweep(); } catch (e) { console.error("perception: starting the queue:", e.message); }
setInterval(tick, 2000).unref();
setInterval(() => { try { sweep(); } catch (e) { console.error("perception: sweep:", e.message); } }, 3600e3).unref();

// the files of a job a caller may fetch, by their path in the web app
const FILE = (id) => [new RegExp(`^data/m/${id}/[A-Za-z0-9_.-]+\\.json$`), new RegExp(`^media/rallies/${id}__[A-Za-z0-9_.-]+\\.mp4$`),
  new RegExp(`^data/highlights/${id}\\.json$`), new RegExp(`^media/highlights/${id}/[A-Za-z0-9_.-]+$`)];

// handles /api/perception*; returns true when it answered
export async function route(req, res, u, send) {
  if (u.pathname !== "/api/perception" && !u.pathname.startsWith("/api/perception/")) return false;
  const [, , , id, sub, ...rest] = u.pathname.split("/");
  if (req.method === "POST" && !id) {
    const w = await callerOf(req, res, true);
    try { const nid = await upload(req, res, u, w); send(200, { id: nid, position: waiting.indexOf(nid) + 1 }); } catch (e) { send(e.code || 400, { error: String(e.message || e) }); }
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") { send(405, { error: "GET or POST" }); return true; }
  const w = await callerOf(req, res, false);
  if (!id) {
    const mine = (x) => may(jobs.get(x), w);
    send(200, { current: current && mine(current) ? current : null, waiting: waiting.filter(mine), jobs: [...jobs.keys()].filter(mine).map(view) });
    return true;
  }
  if (!isUpload(id) || !may(jobs.get(id), w)) { send(404, { error: "no such job" }); return true; }
  if (!sub) { send(200, view(id)); return true; }
  let rel = "";
  try { rel = decodeURIComponent(rest.join("/")); } catch { /* a malformed escape: not one of its files */ }
  if (sub !== "f" || !FILE(id).some((re) => re.test(rel))) { send(404, { error: "no such file" }); return true; }
  sendFile(req, res, path.join(PRIVATE, rel), rel.endsWith(".json") ? "private, no-cache" : "private, max-age=86400");
  return true;
}
