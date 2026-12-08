// Voice input measured on this station's CPU (src/media/asr.js, Omnilingual ASR CTC 1B): short coaching questions in
// Mandarin (zh-TW) and English, synthesized with a TTS (Windows' Microsoft Hanhan zh-TW and Zira en-US voices; refs.json
// holds the id, language and the words said), each sent as the web app sends it (WebM/Opus, as Chrome records) and as
// WAV. Reports the character error rate for Mandarin (against the Traditional text, punctuation and spaces left out)
// and the word error rate for English (lower case, no punctuation), the time per clip and the model's load time.
// Needs VOICE=on, the venv in ~/sc-cpu/asr and ffmpeg (the VM: server/voice.sh setup).
//   VOICE=on node test/voice_eval.mjs <dir with refs.json and <id>.wav> [--out file.json]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.VOICE = "on";
const dir = process.argv[2] || "voice", OUT = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : null;
const refs = JSON.parse(fs.readFileSync(path.join(dir, "refs.json"), "utf8"));
const asr = await import("../src/media/asr.js");

const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
const zhUnits = (s) => [...String(s).replace(/[\s\p{P}\p{S}]/gu, "")];
const enUnits = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sc-voice-eval-"));
const t0 = Date.now(); await asr.transcribe(fs.readFileSync(path.join(dir, `${refs[0].id}.wav`)), { lang: refs[0].lang }); // loads the model
const load = (Date.now() - t0) / 1000;
console.log(`model loaded and first clip read in ${load.toFixed(1)} s (load alone: ${asr.stats.loadSeconds} s)`);
const rows = [];
for (const fmt of ["webm", "wav"]) for (const r of refs) {
  const wav = path.join(dir, `${r.id}.wav`), file = fmt === "wav" ? wav : path.join(tmp, `${r.id}.webm`);
  if (fmt === "webm") execFileSync("ffmpeg", ["-v", "error", "-y", "-i", wav, "-c:a", "libopus", "-b:a", "32k", file]);
  const out = await asr.transcribe(fs.readFileSync(file), { lang: r.lang });
  const zh = r.lang === "zh-TW", ref = zh ? zhUnits(r.text) : enUnits(r.text), hyp = zh ? zhUnits(out.text) : enUnits(out.text);
  const err = lev(ref, hyp) / ref.length;
  rows.push({ fmt, id: r.id, lang: r.lang, ref: r.text, hyp: out.text, err: +err.toFixed(3), units: ref.length, audio: out.audioSeconds, seconds: out.seconds, total: out.total });
  console.log(`${fmt.padEnd(4)} ${r.id} ${(err * 100).toFixed(1).padStart(5)}%  ${out.audioSeconds}s audio, ${out.seconds}s model, ${out.total}s total | ${out.text}`);
}
const sum = {};
for (const fmt of ["webm", "wav"]) for (const lang of ["zh-TW", "en"]) {
  const xs = rows.filter((x) => x.fmt === fmt && x.lang === lang), errs = xs.reduce((a, x) => a + x.err * x.units, 0), units = xs.reduce((a, x) => a + x.units, 0);
  sum[`${fmt} ${lang}`] = { [lang === "en" ? "wer" : "cer"]: +(errs / units).toFixed(3), clips: xs.length, exact: xs.filter((x) => x.err === 0).length };
}
const rtf = rows.map((x) => x.seconds / x.audio), totals = rows.map((x) => x.total);
const result = { model: process.env.ASR_MODEL || "omniASR_CTC_1B", device: "CPU", threads: +(process.env.ASR_THREADS || 4), loadSeconds: asr.stats.loadSeconds, firstClipSeconds: +load.toFixed(1),
  summary: sum, realTimeFactor: { p50: +pct(rtf, 0.5).toFixed(2), p95: +pct(rtf, 0.95).toFixed(2) }, totalSeconds: { p50: pct(totals, 0.5), p95: pct(totals, 0.95) }, rows };
console.log(JSON.stringify({ ...result, rows: undefined }, null, 1));
if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
process.exit(0);
