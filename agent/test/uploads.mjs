// Match video uploads (src/perception.js): who may upload how much, the check of the file's first bytes, the free
// disk guard, ownership (a job, its status and its files answer their owner only), the move of old public copies
// out of the web folders, deleting (forgetUploads, forgetOwner, the 30-day sweep), the queue kept on disk across a
// restart, and the static server refusing uploaded files (server/static.mjs). Temporary folders and small generated
// files only; no GPU and no worker: the test writes the worker's progress and output files itself.
//   node test/uploads.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const child = process.argv[2] === "before-restart";
const dir = child ? process.argv[3] : fs.mkdtempSync(path.join(os.tmpdir(), "sc-uploads-"));
const spool = path.join(dir, "spool"), priv = path.join(dir, "private"), legacy = path.join(dir, "web");
Object.assign(process.env, {
  PERCEPTION_SPOOL: spool, PERCEPTION_PRIVATE: priv, PERCEPTION_WEB: legacy, PERCEPTION_HORIZON: "off",
  PERCEPTION_GUEST_MAX_MB: "0.05", PERCEPTION_MAX_MB: "1", PERCEPTION_MIN_FREE_GB: "0", PERCEPTION_PER_OWNER: "3",
  HIGHLIGHTS_SPOOL: path.join(dir, "hspool"), HIGHLIGHTS_WEB: legacy,
  ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), WEEK_FILE: path.join(dir, "weeks.json"),
  GUARD: "off", AGENT_ROUTE_LLM: "off", WEEKPLAN: "off", SKILL_DATA: path.resolve(here, "../../web/public/data"),
});
const OLD = "u-20261201-abc123"; // an upload an older gateway published into the web folders

// a small generated file: an MP4 (ftyp box), a Matroska file (EBML magic) or something else under a video's name
const mp4 = (n) => { const b = Buffer.alloc(n, 7); b.writeUInt32BE(24, 0); b.write("ftypisom", 4, "latin1"); return b; };
const mkv = (n) => { const b = Buffer.alloc(n, 7); b.writeUInt32BE(0x1a45dfa3, 0); return b; };
const png = (n) => { const b = Buffer.alloc(n, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };

if (!child) { // the old public copies, before the first gateway starts
  fs.mkdirSync(path.join(legacy, "data/m", OLD), { recursive: true });
  fs.writeFileSync(path.join(legacy, "data/m", OLD, "matches.json"), JSON.stringify({ matches: [{ rallies: [] }] }));
  fs.mkdirSync(path.join(legacy, "media/rallies"), { recursive: true });
  fs.writeFileSync(path.join(legacy, "media/rallies", `${OLD}__001.mp4`), mp4(2000));
  fs.writeFileSync(path.join(legacy, "media/rallies", "SAMPLE__001.mp4"), mp4(2000)); // a shipped clip: stays
}
// The first gateway runs in a child process (this file with "before-restart"): a guest uploads two videos, then it
// ends. This process starts afterwards from what that one left on disk, as a restarted gateway does.
let before = {};
if (!child) {
  const first = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "before-restart", dir], { encoding: "utf8", env: process.env, timeout: 60000 });
  try { before = JSON.parse(first.stdout.trim().split("\n").pop()); } catch { console.log(first.stdout, first.stderr); }
}

const accounts = await import("../src/accounts.js");
const perception = await import("../src/perception.js");
const hl = await import("../src/highlights.js");
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body) => { if (res.headersSent) return res.end(); res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (await accounts.route(req, res, u, [ORIGIN])) return;
  accounts.watchUpload(req, res, u);
  if (await perception.route(req, res, u, send)) return;
  if (await hl.route(req, res, u, send)) return;
  send(404, { error: "not found" });
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;

// one request; jar: the cookie to send. -> { status, body (JSON or text), cookie (a new one, if set), headers }
async function call(p, { jar = "", body, name, method, headers = {} } = {}) {
  let r;
  try {
    r = await fetch(base + p, { method: method || (body ? "POST" : "GET"), headers: { ...(jar ? { cookie: jar } : {}), ...(body ? { "content-type": Buffer.isBuffer(body) ? "video/mp4" : "application/json", origin: ORIGIN } : {}), ...headers },
      body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined });
  } catch (e) { return { status: 0, body: { error: e.message } }; } // the gateway closed the connection after refusing
  const text = await r.text();
  let j = text; try { j = JSON.parse(text); } catch { /* a file */ }
  return { status: r.status, body: j, cookie: r.headers.get("set-cookie")?.split(";")[0] || "", headers: r.headers };
}
const upload = (jar, buf, name = "match.mp4") => call(`/api/perception?name=${encodeURIComponent(name)}`, { jar, body: buf });

if (child) { // the gateway before the restart: a guest uploads two videos, then the process ends
  const a = await upload("", mp4(3000));
  const b = await upload(a.cookie, mkv(3000), "second.mkv");
  console.log(JSON.stringify({ cookie: a.cookie, ids: [a.body.id, b.body.id], status: [a.status, b.status] }));
  process.exit(0);
}

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const files = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
let staticProc = null;

try {
  console.log("the queue across a restart");
  const [v1, v2] = before.ids || [];
  const A = before.cookie;
  expect(before.status?.[0] === 200 && before.status?.[1] === 200 && A, "a guest uploaded two videos (an MP4 and an MKV) and got a cookie");
  expect(/^u-\d{8}-[0-9a-f]{32}$/.test(v1 || "") && /^u-\d{8}-[0-9a-f]{32}$/.test(v2 || ""), "job ids carry 16 random bytes");
  expect(files(path.join(spool, "uploads")).some((f) => f === `${v2}.mkv`), "the MKV keeps its container's extension");
  const st = JSON.parse(fs.readFileSync(path.join(spool, "state.json"), "utf8"));
  expect(st.current === v1 && st.waiting.join() === v2 && st.jobs.filter((j) => j.id !== OLD).every((j) => j.owner?.startsWith("guest:")), "state.json holds the queue and each job's owner");
  expect(!files(spool).some((f) => f.endsWith(".tmp")), "no temporary file left behind");
  let r = await call("/api/perception", { jar: A });
  expect(r.status === 200 && r.body.current === v1 && r.body.waiting.join() === v2 && r.body.jobs.length === 2, "after the restart the guest's queue is there, in order");
  r = await call(`/api/perception/${v2}`, { jar: A });
  expect(r.status === 200 && r.body.state === "queued" && r.body.position === 1, "the second video is still first in line");
  expect(fs.existsSync(path.join(spool, "queue", v1 + ".json")), "the first is still handed to the worker");
  // the worker finishes the first: its results move to the private folder and the second is handed over
  fs.rmSync(path.join(spool, "queue", v1 + ".json"), { force: true });
  const out = path.join(spool, "out", v1);
  fs.mkdirSync(path.join(out, "data/m", v1), { recursive: true }); fs.mkdirSync(path.join(out, "media/rallies"), { recursive: true });
  fs.writeFileSync(path.join(out, "data/m", v1, "matches.json"), JSON.stringify({ matches: [{ rallies: [{ clip: `${v1}__001.mp4` }] }] }));
  fs.writeFileSync(path.join(out, "media/rallies", `${v1}__001.mp4`), mp4(5000));
  fs.writeFileSync(path.join(spool, "jobs", v1 + ".json"), JSON.stringify({ id: v1, state: "done" }));
  expect(await until(() => fs.existsSync(path.join(spool, "queue", v2 + ".json"))), "the queue goes on: the second video is handed to the worker");
  expect(fs.existsSync(path.join(priv, "data/m", v1, "matches.json")) && fs.existsSync(path.join(priv, "media/rallies", `${v1}__001.mp4`)), "the results are in the private folder");
  expect(!fs.existsSync(out) && !files(path.join(spool, "uploads")).some((f) => f.startsWith(v1)), "the worker's copy and the video itself are gone");
  expect(!fs.existsSync(path.join(legacy, "data/m", v1)), "nothing is published into the web folders");

  console.log("old public copies");
  expect(!fs.existsSync(path.join(legacy, "data/m", OLD)) && !fs.existsSync(path.join(legacy, "media/rallies", `${OLD}__001.mp4`)), "an older gateway's copies left the web folders");
  expect(fs.existsSync(path.join(priv, "data/m", OLD, "matches.json")) && fs.existsSync(path.join(priv, "media/rallies", `${OLD}__001.mp4`)), "and are kept privately");
  expect(fs.existsSync(path.join(legacy, "media/rallies", "SAMPLE__001.mp4")), "a shipped clip stays where it is");
  r = await call(`/api/perception/${OLD}/f/data/m/${OLD}/matches.json`, { jar: A });
  expect(r.status === 404, "an old upload has no recorded owner: a guest cannot open it");

  console.log("the owner, and nobody else");
  r = await call(`/api/perception/${v1}`, { jar: A });
  expect(r.status === 200 && r.body.state === "done" && r.body.open === `match?m=${v1}`, "the owner sees the job done");
  r = await call(`/api/perception/${v1}/f/data/m/${v1}/matches.json`, { jar: A });
  expect(r.status === 200 && r.body.matches?.[0]?.rallies?.[0]?.clip === `${v1}__001.mp4` && /private/.test(r.headers.get("cache-control")), "the owner fetches the match data (not cached by shared caches)");
  r = await call(`/api/perception/${v1}/f/media/rallies/${v1}__001.mp4`, { jar: A, headers: { range: "bytes=0-99" } });
  expect(r.status === 206 && r.headers.get("content-range") === "bytes 0-99/5000", "and the clip, with byte ranges");
  r = await call(`/api/perception/${v1}/f/..%2F..%2Fstate.json`, { jar: A });
  expect(r.status === 404, "a path outside the job's files: 404");
  r = await call(`/api/perception/${v1}/f/data/m/${OLD}/matches.json`, { jar: A });
  expect(r.status === 404, "another job's file under this job's id: 404");
  const B = (await upload("", png(10))).cookie; // a second guest, given its cookie with a refused upload
  expect(B && B !== A, "a second guest has a cookie of its own");
  r = await call("/api/perception", { jar: B });
  expect(r.status === 200 && !r.body.jobs.length && r.body.current === null && !r.body.waiting.length, "another guest lists no jobs");
  r = await call(`/api/perception/${v1}`, { jar: B });
  expect(r.status === 404, "another guest cannot see the job");
  r = await call(`/api/perception/${v1}/f/data/m/${v1}/matches.json`, { jar: B });
  expect(r.status === 404, "nor fetch its match data");
  r = await call(`/api/perception/${v1}/f/media/rallies/${v1}__001.mp4`, { jar: B });
  expect(r.status === 404, "nor its clip");
  r = await call(`/api/perception/${v1}/f/media/rallies/${v1}__001.mp4`);
  expect(r.status === 404, "nor can anyone without a cookie");
  r = await call("/api/perception");
  expect(r.status === 200 && !r.body.jobs.length, "the job list without a cookie is empty");
  r = await call(`/api/highlights/${v1}`, { jar: B });
  expect(r.status === 404, "the highlights API also says 404 to another guest");
  r = await call("/api/highlights");
  expect(!JSON.stringify(r.body).includes(v1), "and does not list uploaded matches");

  console.log("limits");
  let n = files(path.join(spool, "uploads")).length;
  r = await upload(B, mp4(80 * 1024));
  expect(r.status === 413 || r.status === 0, "a guest's video over the guest limit is refused (413)");
  if (r.status) expect(/^video larger than \d+ MB$/.test(r.body.error), "with the message the web app translates");
  expect(files(path.join(spool, "uploads")).length === n, "and nothing of it is kept");
  r = await upload(B, png(4000), "holiday.mp4");
  expect(r.status === 415 && /not a video file/.test(r.body.error), "a file named .mp4 that is not a video is refused (415)");
  r = await upload(B, Buffer.from("just some text pretending to be a movie, long enough to read its first bytes ".repeat(30)), "clip.mov");
  expect(r.status === 415, "text named .mov is refused too");
  expect(files(path.join(spool, "uploads")).length === n, "and nothing of them is kept");
  process.env.PERCEPTION_MIN_FREE_GB = "1000000";
  r = await upload(B, mp4(3000));
  expect(r.status === 507 && /disk is nearly full/.test(r.body.error), "refused when the disk would be left with too little room (507)");
  process.env.PERCEPTION_MIN_FREE_GB = "0";
  process.env.PERCEPTION_PER_OWNER = "1";
  r = await upload(A, mp4(3000));
  expect(r.status === 429, "refused while the caller already has as many videos waiting as allowed (429)");
  process.env.PERCEPTION_PER_OWNER = "3";
  // a signed-in account: a bigger limit, and the upload is one of its matches
  const user = `up${Date.now().toString(36)}`, pass = "fixture-" + Math.random().toString(36).slice(2, 10); // test values only
  r = await call("/api/account/signup", { body: { username: user, password: pass, name: "Upload Test", lang: "en" } });
  const S = r.cookie;
  expect(r.status === 201 && S, "an account signs up");
  r = await upload(S, mp4(80 * 1024), "club final.mp4");
  const v3 = r.body.id;
  expect(r.status === 200 && v3, "the account's video over the guest limit is accepted");
  r = await call("/api/account/matches", { jar: S });
  expect(r.status === 200 && r.body.matches.some((x) => x.m === v3), "and is one of the account's matches");
  r = await call(`/api/perception/${v3}`, { jar: A });
  expect(r.status === 404, "a guest cannot see the account's job");

  console.log("deleting");
  expect(perception.forgetUploads([v1]) === 1, "forgetUploads deletes one job");
  expect(!fs.existsSync(path.join(priv, "data/m", v1)) && !files(path.join(priv, "media/rallies")).some((f) => f.startsWith(v1)), "its match data and clips are gone");
  expect(!fs.existsSync(path.join(spool, "jobs", v1 + ".json")), "and the worker's progress file");
  r = await call(`/api/perception/${v1}`, { jar: A });
  expect(r.status === 404, "the owner no longer finds it");
  const owner = JSON.parse(fs.readFileSync(path.join(spool, "state.json"), "utf8")).jobs.find((j) => j.id === v3)?.owner;
  expect(/^u:/.test(owner || ""), "the account's job is owned by u:<id>");
  expect(perception.forgetOwner(owner) === 1 && !files(path.join(spool, "uploads")).some((f) => f.startsWith(v3)), "forgetOwner deletes an account's uploads");
  expect(!JSON.parse(fs.readFileSync(path.join(spool, "state.json"), "utf8")).jobs.some((j) => j.id === v1 || j.id === v3), "and the queue on disk no longer has them");
  expect(perception.forgetUploads(["sample", "bwf-axelsen-ginting-2021", "../x"]) === 0, "ids that are not uploads are ignored");

  console.log("30 days");
  const stray = path.join(spool, "uploads", "u-20260101-deadbeef.mp4");
  fs.writeFileSync(stray, mp4(2000)); const old = new Date(Date.now() - 40 * 864e5); fs.utimesSync(stray, old, old);
  fs.mkdirSync(path.join(spool, "out", "demo-match"), { recursive: true }); fs.utimesSync(path.join(spool, "out", "demo-match"), old, old);
  perception.sweep();
  expect(!fs.existsSync(stray), "a stray upload older than 30 days is deleted");
  expect(fs.existsSync(path.join(spool, "out", "demo-match")), "a shipped match's files in the spool are never touched");
  expect(fs.existsSync(path.join(priv, "data/m", OLD)), "an upload younger than 30 days stays");
  perception.sweep(Date.now() + 31 * 864e5);
  expect(!fs.existsSync(path.join(priv, "data/m", OLD)) && !files(path.join(priv, "media/rallies")).some((f) => f.startsWith(OLD)), "31 days on, the old upload is deleted");
  r = await call(`/api/perception/${v2}`, { jar: A });
  expect(r.status === 200 && r.body.state === "running", "the job the worker has is not swept away under it");

  console.log("the static server");
  const web = path.join(dir, "static");
  fs.mkdirSync(path.join(web, "data/m", OLD), { recursive: true }); fs.mkdirSync(path.join(web, "data/m/demo-a"), { recursive: true });
  fs.writeFileSync(path.join(web, "data/m", OLD, "matches.json"), "{}"); fs.writeFileSync(path.join(web, "data/m/demo-a/matches.json"), "{}");
  const port = 20000 + Math.floor(Math.random() * 20000);
  // a copy under another name: server/l4.sh tells whether the site's web server runs by its command line
  const copy = path.join(dir, "static-under-test.mjs");
  fs.copyFileSync(path.resolve(here, "../../server/static.mjs"), copy);
  staticProc = spawn(process.execPath, [copy, web, String(port)], { stdio: "ignore" });
  const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((x) => x.status, () => 0);
  expect(await until(async () => (await get("/data/m/demo-a/matches.json")) === 200), "a shipped match's file is served");
  expect((await get(`/data/m/${OLD}/matches.json`)) === 404 && (await get(`/data/m/x/../${OLD}/matches.json`)) === 404, "an uploaded match's file left in the web folder is not");
} finally {
  staticProc?.kill();
  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails.length ? `${fails.length} FAILED` : "all passed");
process.exit(fails.length ? 1 : 0);
