// Highlights: the best smashes of a match as slow-motion clips, each with a frozen-time orbit (or a zoom when the
// footage can't carry one), made by the highlights worker (highlights/, server/highlights.sh, docs/highlights.md).
// Ported from Serve's agent/src/media/reel.js (github.com/gino6178/serve-meta-hackathon, MIT; the user's own work):
// the effect's reasons in a player's words (plainWhy, summarize), here in English and Traditional Chinese.
//   GET  /api/highlights               -> { live, matches: [{ matchId, count, generated, reel, effects }], jobs }
//   GET  /api/highlights/<matchId>     -> the match's manifest with "effect.chose"/"effect.why" in both languages and
//                                         its job, or { matchId, highlights: [], job } while one runs; 404 if neither
//   POST /api/highlights/<matchId>[?top=N]  -> { id, matchId, position }: makes them on demand. Only with
//        HIGHLIGHTS_LIVE=on (off by default: the station's GPU has no room next to the running models, so the gallery
//        matches are precomputed); 409 { live: false } when off, 404 when the match has no data.
// The manifests are static files the web app can also read directly: data/highlights/<matchId>.json, with media
// under media/highlights/<matchId>/ (paths in the manifest are relative to the site root, as rally clips are).
// The gateway and the worker share HIGHLIGHTS_SPOOL: queue/<job>.json (written here), jobs/<job>.json (progress,
// written by the worker) and out/<job>/ (data/highlights/<matchId>.json, media/highlights/<matchId>/*). Finished
// results are copied into every folder in HIGHLIGHTS_WEB (default web/dist,web/public), as perception.js does.
// HIGHLIGHTS_AUTO=on (with HIGHLIGHTS_LIVE=on) also queues highlights for every match the perception worker finishes.
// A player's uploaded match (u-YYYYMMDD-<hex>, perception.js) is private: its highlights are published to
// PERCEPTION_PRIVATE instead of the web folders, only its owner may read or ask for them (404 for anyone else), its
// media is served by perception.js (/api/perception/<id>/f/media/highlights/<id>/...), and the list leaves it out.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as atomic from "./atomic.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const ROOT = path.resolve(HERE, "../..");
const SPOOL = path.resolve(process.env.HIGHLIGHTS_SPOOL || path.join(ROOT, "highlights/spool"));
const PSPOOL = path.resolve(process.env.PERCEPTION_SPOOL || path.join(ROOT, "perception/spool"));
const WEB = (process.env.HIGHLIGHTS_WEB || "web/dist,web/public").split(",").map((d) => path.resolve(ROOT, d.trim()));
const PRIVATE = path.resolve(process.env.PERCEPTION_PRIVATE || path.join(ROOT, "perception/private")); // as perception.js
const live = () => process.env.HIGHLIGHTS_LIVE === "on";
const ID = /^[a-z0-9-]{1,48}$/;
const isUpload = (id) => /^u-\d{8}-[0-9a-f]{6,32}$/.test(String(id ?? "")); // as perception.js
const dirsOf = (matchId) => (isUpload(matchId) ? [PRIVATE] : WEB); // where a match's data and highlights are

const jobs = new Map(); // job id -> { id, matchId, state, at }
const waiting = [];
let current = null;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const status = (id) => readJson(path.join(SPOOL, "jobs", id + ".json"));
const ensure = () => { for (const d of ["queue", "jobs", "out"]) fs.mkdirSync(path.join(SPOOL, d), { recursive: true }); };

// ---- what the effect means for a player (Serve's plainWhy/summarize, two languages) ------------------------------
const PLAIN = [
  [/cut off by the frame's edge/, "the player is at the edge of the picture, so there is no room to turn the camera", "球員在畫面邊緣，鏡頭沒有空間轉動"],
  [/cut-out is unsure/, "the outline around the player is not clean enough to lift them off the court", "球員的輪廓不夠清楚，無法從場地中分離出來"],
  [/cut-out is in pieces/, "something is in front of the player at the moment", "那一刻有東西擋在球員前面"],
  [/pose is not read well/, "the player's pose is not clear enough at the moment", "那一刻球員的姿勢判讀不夠清楚"],
  [/another player overlaps/, "another player overlaps them", "與另一位球員重疊"],
  [/too small in the frame/, "the player is small in the picture (filmed from far away)", "球員在畫面中太小（拍攝距離太遠）"],
  [/blurred/, "the player is blurred at the moment", "那一刻球員動態模糊"],
  [/depth's scale is off|depth at the player disagrees|ambiguous/, "the court's depth could not be read reliably around the player", "球員周圍的場地深度無法可靠判讀"],
  [/court behind the player was ever seen|barely seen/, "not enough of the court behind the player was filmed to fill in the turn", "球員身後的場地拍到的太少，無法補出轉動後的畫面"],
  [/too little room to orbit/, "the background has too little room to turn the camera", "背景空間不足以轉動鏡頭"],
  [/rendered orbit invented too much|lost the player/, "the turned view would have had to invent too much of the picture", "轉動後的視角需要憑空補出太多畫面"],
  [/racket hand or the body is hidden or out of frame at the moment/, "the racket hand or body is hidden or out of the picture at the moment", "那一刻持拍手或身體被遮住或在畫面外"],
  [/not in frame long enough/, "the player is not in the picture long enough around the moment", "球員在那一刻前後留在畫面中的時間不夠"],
  [/never found in the window/, "the player is not in the picture around the moment", "那一刻前後畫面中找不到球員"],
  [/leaves the frame or is hidden in part/, "the player leaves the picture for part of it, so the effect is cut to where they are", "球員有一段時間離開畫面，特效只保留球員在畫面中的部分"],
  [/not read near the moment/, "the player was not read clearly around the moment", "那一刻前後球員判讀不清楚"],
];
export function plainWhy(t) {
  const s = String(t || "");
  for (const [rx, en, zh] of PLAIN) if (rx.test(s)) return { en, zh };
  const en = s.replace(/\bSAM 2\.1\b|\bMapAnything\b|\bSapiens2\b/g, "the model");
  return { en, zh: en };
}
// orbit.py's plan in a player's words: which effect, and why
export function summarize(e) {
  if (!e) return null;
  const mode = e.mode || "none", sweep = Array.isArray(e.sweep) ? e.sweep : [0, 0], arc = Math.abs(sweep[0]) + Math.abs(sweep[1]);
  const chose = mode === "orbit" ? { en: `Frozen-time orbit: time stops and the camera turns ${arc}° around the player`, zh: `時間凍結環繞：時間停止，鏡頭繞球員轉動 ${arc}°` }
    : mode === "zoom" ? { en: "Zoom: slow motion into the moment, pushing in on the player", zh: "慢動作推近：放慢進入擊球瞬間，鏡頭推向球員" }
      : { en: "No camera effect: the clip plays as filmed", zh: "無鏡頭特效：照原始畫面播放" };
  let why;
  if (e.error) why = [plainWhy(e.error)];
  else if (mode === "orbit") why = [e.exists?.verdict === "cut" ? plainWhy(e.exists.why) : { en: "the player stays in the picture, and the footage has room to turn the camera", zh: "球員一直在畫面中，畫面也有足夠空間轉動鏡頭" }];
  else if (mode === "zoom") {
    const seen = new Set();
    why = (e.why_not_orbit || []).map(plainWhy).filter((w) => !seen.has(w.en) && seen.add(w.en)).slice(0, 2);
    if (!why.length) why.push({ en: "the zoom is the default; an orbit is added only when the footage allows it", zh: "預設為推近；只有畫面條件允許時才做環繞" });
  } else why = [e.exists?.why ? plainWhy(e.exists.why) : { en: "the player is not in the picture at the moment", zh: "那一刻球員不在畫面中" }];
  return { chose, why: { en: why.map((w) => w.en), zh: why.map((w) => w.zh) } };
}

// ---- manifests --------------------------------------------------------------------------------------------------
function manifest(matchId) {
  for (const web of dirsOf(matchId)) { const m = readJson(path.join(web, "data/highlights", matchId + ".json")); if (m) return m; }
  return null;
}
function dress(m) { // the manifest with each effect's reasons in a player's words
  return { ...m, highlights: (m.highlights || []).map((h) => (h.effect ? { ...h, effect: { ...h.effect, ...summarize(h.effect) } } : h)) };
}
function listed() {
  const ids = new Set();
  for (const web of WEB) { try { for (const f of fs.readdirSync(path.join(web, "data/highlights"))) if (f.endsWith(".json")) ids.add(f.slice(0, -5)); } catch { /* none yet */ } }
  return [...ids].sort().map((matchId) => {
    const m = manifest(matchId) || {};
    const hs = m.highlights || [];
    return { matchId, count: hs.length, generated: m.generated ?? null, reel: m.reel?.video ?? null, poster: hs[0]?.poster ?? null,
      effects: hs.reduce((a, h) => ((a[h.effect?.mode || "none"] = (a[h.effect?.mode || "none"] || 0) + 1), a), {}) };
  });
}
const hasMatch = (matchId) => matchId === "sample" || dirsOf(matchId).some((web) => fs.existsSync(path.join(web, "data/m", matchId, "matches.json")));

// ---- the job queue (one at a time, as perception.js) -------------------------------------------------------------
function publish(id, matchId) {
  const out = path.join(SPOOL, "out", id);
  for (const web of dirsOf(matchId)) {
    if (!fs.existsSync(web) && !isUpload(matchId)) continue;
    fs.mkdirSync(path.join(web, "data/highlights"), { recursive: true });
    fs.copyFileSync(path.join(out, "data/highlights", matchId + ".json"), path.join(web, "data/highlights", matchId + ".json"));
    const media = path.join(web, "media/highlights", matchId);
    fs.rmSync(media, { recursive: true, force: true });
    fs.cpSync(path.join(out, "media/highlights", matchId), media, { recursive: true });
  }
  if (isUpload(matchId)) fs.rmSync(out, { recursive: true, force: true }); // an uploaded match's copy is kept in one place only
}
// Deletes the highlight jobs and files of these matches (perception.js forgetUploads: an expired or deleted upload).
export function forgetMatches(ids) {
  const gone = new Set((ids || []).map(String).filter(isUpload));
  if (!gone.size) return;
  for (const j of [...jobs.values()]) {
    if (!gone.has(j.matchId)) continue;
    jobs.delete(j.id);
    const k = waiting.indexOf(j.id); if (k >= 0) waiting.splice(k, 1);
    for (const f of [path.join(SPOOL, "out", j.id), path.join(SPOOL, "queue", j.id + ".json"), path.join(SPOOL, "jobs", j.id + ".json")]) fs.rmSync(f, { recursive: true, force: true });
  }
  for (const id of gone) for (const web of [PRIVATE, ...WEB]) {
    fs.rmSync(path.join(web, "data/highlights", id + ".json"), { force: true });
    fs.rmSync(path.join(web, "media/highlights", id), { recursive: true, force: true });
  }
}
function tick() {
  if (current) {
    const s = status(current);
    if (!s || !["done", "failed"].includes(s.state)) return;
    const j = jobs.get(current);
    if (!j) { fs.rmSync(path.join(SPOOL, "out", current), { recursive: true, force: true }); current = null; return; } // forgotten meanwhile
    if (s.state === "done") {
      try { publish(current, j.matchId); j.state = "done"; } catch (e) { j.state = "failed"; j.error = `publishing the highlights: ${e.message}`; }
    } else { j.state = "failed"; j.error = s.error; }
    current = null;
  }
  const id = waiting.shift();
  if (!id) return;
  const j = jobs.get(id);
  current = id; j.state = "running";
  ensure();
  atomic.writeSync(path.join(SPOOL, "queue", id + ".json"), JSON.stringify({ id, match: j.matchId, top: j.top }));
}
// HIGHLIGHTS_AUTO=on: a match the perception worker has just finished gets its highlights too
const autoSeen = new Set();
function autoQueue() {
  if (!live() || process.env.HIGHLIGHTS_AUTO !== "on") return;
  let files = [];
  try { files = fs.readdirSync(path.join(PSPOOL, "jobs")).filter((f) => f.endsWith(".json")); } catch { return; }
  for (const f of files) {
    const mid = f.slice(0, -5);
    if (autoSeen.has(mid)) continue;
    const s = readJson(path.join(PSPOOL, "jobs", f));
    if (s?.state !== "done") continue;
    autoSeen.add(mid);
    if (ID.test(mid) && !manifest(mid) && ![...jobs.values()].some((j) => j.matchId === mid && j.state !== "failed")) setTimeout(() => queue(mid), 5000); // after perception.js has published it
  }
}
if (process.env.HIGHLIGHTS_AUTO === "on") { try { for (const f of fs.readdirSync(path.join(PSPOOL, "jobs"))) autoSeen.add(f.slice(0, -5)); } catch { /* no spool yet */ } }
setInterval(() => { tick(); autoQueue(); }, 2000).unref();

function queue(matchId, top = 3) {
  const id = `h-${matchId.slice(0, 40)}-${crypto.randomBytes(2).toString("hex")}`;
  jobs.set(id, { id, matchId, top, state: "queued", at: Date.now() });
  waiting.push(id);
  tick();
  return id;
}
function view(id) {
  const j = jobs.get(id), s = status(id) || {};
  if (!j) return null;
  const state = j.state === "running" && s.state === "waiting" ? "waiting" : j.state;
  return { id, matchId: j.matchId, state, position: state === "queued" ? waiting.indexOf(id) + 1 : 0, stage: s.stage ?? null, p: s.p ?? null, msg: s.msg ?? null,
    stages: s.stages ?? null, elapsed: s.elapsed ?? null, error: j.error ?? s.error ?? null };
}
const jobOf = (matchId) => [...jobs.values()].filter((j) => j.matchId === matchId).sort((a, b) => b.at - a.at)[0];

// handles /api/highlights*; returns true when it answered
export async function route(req, res, u, send) {
  if (u.pathname !== "/api/highlights" && !u.pathname.startsWith("/api/highlights/")) return false;
  const matchId = u.pathname.split("/")[3];
  if (!matchId) {
    if (req.method !== "GET") { send(405, { error: "GET only" }); return true; }
    send(200, { live: live(), matches: listed(), jobs: [...jobs.values()].filter((j) => !isUpload(j.matchId)).map((j) => view(j.id)) });
    return true;
  }
  if (!ID.test(matchId)) { send(404, { error: "no such match" }); return true; }
  // an uploaded match: its owner only, and a 404 for anyone else, as for a match that does not exist
  if (isUpload(matchId) && !(await (await import("./perception.js")).canRead(req, matchId))) { req.resume(); send(404, { error: "no such match" }); return true; }
  if (req.method === "POST") {
    req.resume();
    if (!live()) { send(409, { error: "highlights on demand are off on this station; the gallery matches have them precomputed", live: false }); return true; }
    if (!hasMatch(matchId)) { send(404, { error: "no match data for this id" }); return true; }
    const busy = jobOf(matchId);
    if (busy && ["queued", "running"].includes(busy.state)) { send(200, { id: busy.id, matchId, position: waiting.indexOf(busy.id) + 1, already: true }); return true; }
    const top = Math.max(1, Math.min(6, +(u.searchParams.get("top") || 3) || 3));
    const id = queue(matchId, top);
    send(202, { id, matchId, position: waiting.indexOf(id) + 1 });
    return true;
  }
  if (req.method !== "GET") { send(405, { error: "GET or POST" }); return true; }
  const m = manifest(matchId), j = jobOf(matchId);
  if (!m && !j) { send(404, { error: "no highlights for this match", live: live() }); return true; }
  send(200, { ...(m ? dress(m) : { matchId, highlights: [] }), live: live(), job: j ? view(j.id) : null });
  return true;
}
