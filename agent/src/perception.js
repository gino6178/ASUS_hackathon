// Perception jobs: an uploaded match video -> the perception worker (perception/, a GPU container started by
// server/perception.sh) -> the web app's match data for that video. One job at a time; the others wait in a queue.
//   POST /api/perception?name=<file>&corners=<json>[&names=A;B]  body: the video bytes   -> { id, position }
//   GET  /api/perception/<id>   -> { state: queued | running | done | failed, stage, p, stages, open, auto, error }
//   GET  /api/perception        -> the queue and the jobs of this run
// The gateway and the worker share PERCEPTION_SPOOL: uploads/<id>.<ext>, queue/<id>.json (the next job, written
// here), jobs/<id>.json (progress, written by the worker) and out/<id>/ (data/m/<id>/*.json, media/rallies/*.mp4).
// Finished results are copied into every folder in PERCEPTION_WEB (comma-separated; default web/dist and
// web/public), the folders the web app loads match data and rally clips from.
// Next to each job the court fit's horizon step runs: `server/perception.sh horizon` (MapAnything on the CPU, in the
// highlights image, never on the GPU; at most HZ_TIMEOUT s, cached per video in the spool's horizon/). The worker
// waits for it before fitting the court and does without it if it fails. PERCEPTION_HORIZON=off turns it off.
import fs from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import crypto from "node:crypto";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const ROOT = path.resolve(HERE, "../..");
const SPOOL = path.resolve(process.env.PERCEPTION_SPOOL || path.join(ROOT, "perception/spool"));
const WEB = (process.env.PERCEPTION_WEB || "web/dist,web/public").split(",").map((d) => path.resolve(ROOT, d.trim()));
const MAX = +(process.env.PERCEPTION_MAX_MB || 2048) * 2 ** 20;
const EXT = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;
for (const d of ["uploads", "queue", "jobs", "out"]) fs.mkdirSync(path.join(SPOOL, d), { recursive: true });

const jobs = new Map(); // id -> { id, name, state, at, position }
const waiting = []; // ids not yet handed to the worker
let current = null;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const status = (id) => readJson(path.join(SPOOL, "jobs", id + ".json"));

function publish(id) { // the worker's output -> the web app's data and media folders
  const out = path.join(SPOOL, "out", id);
  for (const web of WEB) {
    if (!fs.existsSync(web)) continue;
    fs.cpSync(path.join(out, "data"), path.join(web, "data"), { recursive: true });
    fs.cpSync(path.join(out, "media"), path.join(web, "media"), { recursive: true });
  }
}

function tick() {
  if (current) {
    const s = status(current);
    if (!s || !["done", "failed"].includes(s.state)) return;
    const j = jobs.get(current);
    if (s.state === "done") {
      try { publish(current); j.state = "done"; fs.rmSync(path.join(SPOOL, j.video), { force: true }); } catch (e) { j.state = "failed"; j.error = `publishing the results: ${e.message}`; }
    } else { j.state = "failed"; j.error = s.error; }
    current = null;
  }
  const id = waiting.shift();
  if (!id) return;
  const j = jobs.get(id);
  current = id; j.state = "running";
  let horizon = false;
  if (process.env.PERCEPTION_HORIZON !== "off") { // the worker waits for it before decoding the video
    try {
      horizon = true;
      spawn("bash", [path.join(ROOT, "server/perception.sh"), "horizon", path.join(SPOOL, j.video)], { detached: true, stdio: "ignore", env: { ...process.env, PERCEPTION_SPOOL: SPOOL } })
        .on("error", () => {}).unref();
    } catch { horizon = false; /* no bash here: the court is fitted without the horizon */ }
  }
  fs.writeFileSync(path.join(SPOOL, "queue", id + ".json"), JSON.stringify({ id, video: j.video, corners: j.corners, names: j.names, event: j.event, horizon }));
}
setInterval(tick, 2000).unref();

function upload(req, u) {
  return new Promise((ok, fail) => {
    const name = String(u.searchParams.get("name") || "video.mp4").slice(0, 200);
    const ext = (name.match(EXT) || [".mp4"])[0].toLowerCase();
    const id = `u-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;
    let corners = null;
    try { const c = JSON.parse(u.searchParams.get("corners") || "null"); if (Array.isArray(c) && c.length === 4 && c.flat().every((v) => Number.isFinite(v) && v >= -0.5 && v <= 1.5)) corners = c; } catch { /* no corners */ }
    const names = (u.searchParams.get("names") || "").split(";").map((s) => s.trim().slice(0, 60));
    const video = `uploads/${id}${ext}`, file = path.join(SPOOL, video);
    const w = fs.createWriteStream(file);
    let n = 0;
    req.on("data", (c) => { n += c.length; if (n > MAX) { req.destroy(); w.destroy(); fs.rmSync(file, { force: true }); fail(new Error(`video larger than ${MAX / 2 ** 20} MB`)); } });
    req.pipe(w);
    req.on("close", () => { if (!req.complete) { w.destroy(); fs.rmSync(file, { force: true }); fail(new Error("upload interrupted")); } });
    w.on("finish", () => {
      if (!req.complete) return;
      if (n < 1000) { fs.rmSync(file, { force: true }); return fail(new Error("empty upload")); }
      jobs.set(id, { id, name, video, corners, names: names[0] && names[1] ? { A: names[0], B: names[1] } : null, event: u.searchParams.get("event")?.slice(0, 120) || null, state: "queued", at: Date.now(), bytes: n });
      waiting.push(id);
      tick();
      ok(id);
    });
    w.on("error", fail);
  });
}

function view(id) {
  const j = jobs.get(id), s = status(id) || {};
  if (!j && !s.state) return null;
  const state = j?.state ?? s.state;
  return { id, name: j?.name, state, position: state === "queued" ? waiting.indexOf(id) + 1 : 0, stage: s.stage, p: s.p, msg: s.msg, stages: s.stages,
    elapsed: s.elapsed, error: j?.error ?? s.error, auto: s.auto, open: state === "done" ? `match?m=${id}` : null };
}

// handles /api/perception*; returns true when it answered
export async function route(req, res, u, send) {
  if (!u.pathname.startsWith("/api/perception")) return false;
  const id = u.pathname.split("/")[3];
  if (req.method === "POST" && !id) {
    try { const nid = await upload(req, u); send(200, { id: nid, position: waiting.indexOf(nid) + 1 }); } catch (e) { send(400, { error: String(e.message || e) }); }
    return true;
  }
  if (id) { const v = /^[a-z0-9-]{1,48}$/.test(id) && view(id); send(v ? 200 : 404, v || { error: "no such job" }); return true; }
  send(200, { current, waiting: [...waiting], jobs: [...jobs.keys()].map(view) });
  return true;
}
