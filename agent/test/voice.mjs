// Unit test of voice input's route (src/media/asr.js) with a stand-in for the speech model (no model, no GPU; ffmpeg is
// needed, as on the station): off unless VOICE=on; a clip is decoded to 16 kHz mono and its words come back; the size
// cap (413 before the body is read), the length cap (413), an empty or unreadable clip (400), a body that is not audio
// (415); Traditional Chinese is asked for unless the app is in English; the clip and its WAV are deleted afterwards.
//   node test/voice.mjs
import http from "node:http";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-voice-"));
// the stand-in worker: says it is ready, then answers each clip with its length and the flags it was sent
const fake = path.join(dir, "fake_worker.mjs");
fs.writeFileSync(fake, `import fs from "node:fs"; import readline from "node:readline";
console.log(JSON.stringify({ ready: true, model: "fake", seconds: 0.1 }));
for await (const line of readline.createInterface({ input: process.stdin })) { const r = JSON.parse(line); const n = fs.statSync(r.path).size;
  console.log(JSON.stringify({ id: r.id, text: "heard " + Math.round((n - 44) / 32000) + " s" + (r.traditional ? " (traditional)" : ""), seconds: 0.05, wav: r.path })); }`);
process.env.ASR_PYTHON = process.execPath; process.env.ASR_WORKER = fake; process.env.VOICE_MAX_SECONDS = "30"; process.env.VOICE_MAX_BYTES = String(600 * 1024);
const asr = await import("../src/media/asr.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const json = (res) => (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const srv = http.createServer(async (req, res) => { if (!(await asr.route(req, res, new URL(req.url, "http://x"), json(res)))) { res.writeHead(404); res.end("{}"); } }).listen(0);
await new Promise((ok) => srv.once("listening", ok));
const base = `http://127.0.0.1:${srv.address().port}`;
const clip = (secs, codec = ["-c:a", "libopus", "-b:a", "24k"], ext = "webm") => { const f = path.join(dir, `tone-${secs}.${ext}`); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${secs}`, ...codec, f]); return fs.readFileSync(f); };
const send = (bytes, { type = "audio/webm", q = "" } = {}) => fetch(`${base}/api/voice/transcribe${q}`, { method: "POST", headers: { "content-type": type }, body: bytes }).then(async (r) => ({ status: r.status, body: await r.json() }));

let r = await fetch(`${base}/api/voice`).then((x) => x.json());
expect(r.enabled === false && r.maxSeconds === 30, "off by default, and the caps are shown");
expect((await send(clip(2))).status === 503, "while off, a clip is refused (503)");
process.env.VOICE = "on";
const before = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("sc-voice-") && !f.includes(path.basename(dir))).length;
r = await send(clip(3), { q: "?lang=zh-TW" });
expect(r.status === 200 && r.body.text === "heard 3 s (traditional)" && r.body.audioSeconds === 3 && r.body.lang === "zh-TW", "a 3 s WebM/Opus clip comes back as words, Traditional Chinese asked for in zh-TW");
r = await send(clip(2, ["-c:a", "aac"], "m4a"), { type: "audio/mp4", q: "?lang=en" });
expect(r.status === 200 && r.body.text === "heard 2 s", "an MP4/AAC clip (Safari) too; in English no Chinese conversion");
expect(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("sc-voice-") && !f.includes(path.basename(dir))).length === before, "the clip and its WAV are deleted once read");
r = await send(clip(35, ["-c:a", "libopus", "-b:a", "6k"]));
expect(r.status === 413 && /longer than 30 s/.test(r.body.error), "a clip over 30 s is refused (413)");
r = await fetch(`${base}/api/voice/transcribe`, { method: "POST", headers: { "content-type": "audio/webm", "content-length": String(700 * 1024) }, body: Buffer.alloc(700 * 1024) }).then(async (x) => ({ status: x.status }));
expect(r.status === 413, "a body over the size cap is refused (413)");
expect((await send(Buffer.from("not audio at all"))).status === 400, "bytes that are not audio: 400");
expect((await send(Buffer.alloc(0))).status === 400, "an empty body: 400");
expect((await send(clip(1), { type: "application/json" })).status === 415, "a body that is not audio/*: 415");
r = await fetch(`${base}/api/voice/warm`, { method: "POST" }).then((x) => x.json());
expect(r.warming === true, "the app can ask for the model to be loaded when the mic opens");
expect(asr.stats.clips === 2 && asr.stats.refused === 1, "clips and refusals are counted");

srv.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
