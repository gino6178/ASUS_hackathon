// The highlights API (src/highlights.js): the manifests the web app reads, the effect's reasons in both languages,
// and the on-demand queue (off by default; on with HIGHLIGHTS_LIVE=on). Its own temporary spool and web folder; no
// GPU and no worker: the test writes the worker's progress and output files itself.
//   node test/highlights.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-highlights-"));
const web = path.join(dir, "web"), spool = path.join(dir, "spool"), pspool = path.join(dir, "pspool");
process.env.HIGHLIGHTS_SPOOL = spool;
process.env.PERCEPTION_SPOOL = pspool;
process.env.HIGHLIGHTS_WEB = web;
delete process.env.HIGHLIGHTS_LIVE;
fs.mkdirSync(path.join(web, "data/highlights"), { recursive: true });
fs.mkdirSync(path.join(web, "data/m/demo-b"), { recursive: true });
fs.writeFileSync(path.join(web, "data/m/demo-b/matches.json"), JSON.stringify({ matches: [{ rallies: [] }] }));
const H = (id, mode, extra = {}) => ({ id, rank: 1, video: `media/highlights/demo-a/${id}.mp4`, poster: `media/highlights/demo-a/${id}.jpg`,
  shot: { type: "Smash", player: "A", name: "Player A" }, effect: { mode, video: `media/highlights/demo-a/${id}_orbit.mp4`, ...extra } });
fs.writeFileSync(path.join(web, "data/highlights/demo-a.json"), JSON.stringify({ matchId: "demo-a", version: 1, generated: "2026-12-08T00:00:00Z",
  reel: { video: "media/highlights/demo-a/reel.mp4", seconds: 12 },
  highlights: [H("h1", "orbit", { sweep: [-8, 12], exists: { verdict: "play" } }), H("h2", "zoom", { why_not_orbit: ["the player is too small in the frame", "the player is too small in the frame", "too little of the court behind the player was ever seen"] }),
    H("h3", "none", { exists: { verdict: "hold", why: "the player is not in frame long enough around the moment" } })] }));

const hl = await import("../src/highlights.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (await hl.route(req, res, u, send)) return;
  send(404, { error: "not found" });
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (p, method = "GET") => { const r = await fetch(base + p, { method }); return { status: r.status, body: await r.json() }; };
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

console.log("the effect in a player's words");
let s = hl.summarize({ mode: "zoom", why_not_orbit: ["the player is too small in the frame", "the cut-out is unsure (SAM 2.1 rates it 0.71)"] });
expect(s.chose.en.startsWith("Zoom") && s.chose.zh.includes("推近"), "a zoom is named in English and Chinese");
expect(s.why.en.length === 2 && s.why.zh[0].includes("太小") && !s.why.en.join(" ").includes("SAM"), "two reasons, in plain words, no model names");
s = hl.summarize({ mode: "orbit", sweep: [-6, 10], exists: { verdict: "play" } });
expect(s.chose.en.includes("16°") && s.chose.zh.includes("16°"), "an orbit names its arc");
s = hl.summarize({ mode: "none", error: "the player was not read near the moment" });
expect(s.chose.en.startsWith("No camera effect") && s.why.zh[0].includes("判讀不清楚"), "a failed effect says why");
expect(hl.plainWhy("MapAnything had trouble").en === "the model had trouble", "an unknown reason keeps no model names");

console.log("manifests");
let r = await call("/api/highlights");
expect(r.status === 200 && r.body.live === false, "the list says on-demand is off by default");
const a = r.body.matches.find((m) => m.matchId === "demo-a");
expect(a && a.count === 3 && a.reel === "media/highlights/demo-a/reel.mp4" && a.effects.orbit === 1 && a.effects.zoom === 1 && a.effects.none === 1, "the list counts each match's clips and effects");
r = await call("/api/highlights/demo-a");
expect(r.status === 200 && r.body.highlights.length === 3 && r.body.job === null, "a match's manifest");
expect(r.body.highlights[1].effect.why.en.length === 2 && r.body.highlights[1].effect.why.zh.length === 2, "repeated reasons are given once, two at most");
expect(r.body.highlights[2].effect.why.zh[0].includes("時間不夠"), "a held effect says why in Chinese");
r = await call("/api/highlights/nope");
expect(r.status === 404, "no highlights: 404");
r = await call("/api/highlights/..%2Fsecrets");
expect(r.status === 404, "an id that is not a match id: 404");

console.log("on demand");
r = await call("/api/highlights/demo-b", "POST");
expect(r.status === 409 && r.body.live === false, "off by default: 409");
expect(!fs.existsSync(path.join(spool, "queue")) || !fs.readdirSync(path.join(spool, "queue")).length, "nothing queued while off");
process.env.HIGHLIGHTS_LIVE = "on";
r = await call("/api/highlights/unknown-match", "POST");
expect(r.status === 404, "a match with no data: 404");
r = await call("/api/highlights/demo-b?top=99", "POST");
expect(r.status === 202 && r.body.id && r.body.matchId === "demo-b", "queued");
const id = r.body.id;
const q = path.join(spool, "queue", id + ".json");
expect(fs.existsSync(q) && JSON.parse(fs.readFileSync(q, "utf8")).top === 6, "the job is in the worker's queue, top capped at 6");
r = await call("/api/highlights/demo-b", "POST");
expect(r.body.id === id && r.body.already === true, "asking again returns the same job");
fs.rmSync(q);
fs.writeFileSync(path.join(spool, "jobs", id + ".json"), JSON.stringify({ state: "waiting", msg: "the perception worker is analysing a video" }));
r = await call("/api/highlights/demo-b");
expect(r.status === 200 && r.body.job.state === "waiting" && r.body.job.msg.includes("perception"), "waiting for the GPU is shown");
fs.writeFileSync(path.join(spool, "jobs", id + ".json"), JSON.stringify({ state: "running", stage: "pose", p: 0.5 }));
r = await call("/api/highlights/demo-b");
expect(r.body.job.state === "running" && r.body.job.stage === "pose" && r.body.highlights.length === 0, "progress while it runs");
const out = path.join(spool, "out", id);
fs.mkdirSync(path.join(out, "data/highlights"), { recursive: true });
fs.mkdirSync(path.join(out, "media/highlights/demo-b"), { recursive: true });
fs.writeFileSync(path.join(out, "media/highlights/demo-b/h1.mp4"), Buffer.alloc(100));
fs.writeFileSync(path.join(out, "data/highlights/demo-b.json"), JSON.stringify({ matchId: "demo-b", highlights: [H("h1", "zoom")] }));
fs.writeFileSync(path.join(spool, "jobs", id + ".json"), JSON.stringify({ state: "done" }));
expect(await until(() => fs.existsSync(path.join(web, "data/highlights/demo-b.json"))), "done: the manifest is published to the web folder");
expect(fs.existsSync(path.join(web, "media/highlights/demo-b/h1.mp4")), "and its media");
r = await call("/api/highlights/demo-b");
expect(r.body.highlights.length === 1 && r.body.job.state === "done", "the match now has its highlights");

srv.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `${fails.length} FAILED` : "all passed");
process.exit(fails.length ? 1 : 0);
