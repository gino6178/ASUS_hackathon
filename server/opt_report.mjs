// Summarizes an inference optimization run (server/opt_bench_b70.sh) into results.json and summary.md.
//   node server/opt_report.mjs bench/opt-<timestamp>
import fs from "node:fs";
import path from "node:path";

const DIR = process.argv[2];
if (!DIR) { console.error("usage: node server/opt_report.mjs bench/opt-<timestamp>"); process.exit(1); }
const rd = (f) => { try { return fs.readFileSync(path.join(DIR, f), "utf8"); } catch { return null; } };
const js = (f) => { const t = rd(f); if (!t) return null; try { return JSON.parse(t); } catch { return null; } };

// GPU power: xpu-smi rows "HH:MM:SS.mmm, 0, watts, MHz, MiB"; phases.csv "epoch,variant,phase"
const power = (rd("xpu_gpu0.csv") || "").split("\n").filter((l) => /^[0-9]/.test(l)).map((l) => {
  const [ts, , w] = l.split(",").map((x) => x.trim()); const [h, m, s] = ts.split(":").map(Number);
  return { sod: h * 3600 + m * 60 + s, w: +w };
}).filter((p) => Number.isFinite(p.w));
const phases = (rd("phases.csv") || "").trim().split("\n").filter(Boolean).map((l) => { const [t, v, p] = l.split(","); return { t: +t, v, p }; });
const sod = (epoch) => { const d = new Date(epoch * 1000); return d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(); };
const meanPower = (v, p) => {
  const i = phases.findIndex((x) => x.v === v && x.p === p); if (i < 0 || !phases[i + 1]) return null;
  const a = sod(phases[i].t), b = sod(phases[i + 1].t), xs = power.filter((x) => x.sod >= a && x.sod < b).map((x) => x.w);
  return xs.length ? +(xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(0) : null;
};

const variants = [...new Set(phases.map((p) => p.v))];
const r1 = (x, d = 1) => (x == null || !Number.isFinite(x) ? null : +x.toFixed(d));
const out = [];
for (const v of variants) {
  const V = (f) => path.join(v, f);
  const args = (rd(V("args.txt")) || "").trim().split("\n");
  if (js(V("failed.json"))) {
    const log = (rd(V("fail2.log")) || rd(V("fail.log")) || "").split("\n");
    const err = log.filter((l) => /Error|error|not supported|NotImplemented|Exception/.test(l)).slice(-3).join(" | ").slice(0, 400);
    out.push({ variant: v, image: args[0], model: args[1], args: args.slice(4), failed: true, error: err });
    continue;
  }
  const meta = js(V("meta.json")) || {}, start = rd(V("vllm_start.log")) || "";
  const kv = start.match(/GPU KV cache size:\s*([\d,]+)\s*tokens/i)?.[1]?.replace(/,/g, "");
  const weights = start.match(/Model loading took ([\d.]+) ?GiB/i)?.[1];
  const bench = {};
  for (const c of [1, 8, 32]) {
    const b = js(V(`c${c}.json`));
    bench[`c${c}`] = b ? { tok_s: r1(b.output_throughput), ttft_p50: r1(b.median_ttft_ms, 0), ttft_p90: r1(b.p90_ttft_ms, 0), tpot_mean: r1(b.mean_tpot_ms), failed: b.failed ?? null,
      watts: meanPower(v, `bench_c${c}`) } : null;
    if (bench[`c${c}`]?.watts) bench[`c${c}`].tok_per_joule = r1(bench[`c${c}`].tok_s / bench[`c${c}`].watts, 2);
  }
  const g = js(V("gsm8k.json")), q = js(V("quality.json"));
  const tg = {};
  for (const L of [3, 4, 6]) {
    const t = js(V(`tg${L}.json`));
    tg[L] = t ? { p50_s: r1(t.live.all_ms?.p50 / 1000), p95_s: r1(t.live.p95_ms / 1000), under10: t.live.during_under_10s, asked: t.live.asked, answered: t.live.answered,
      achieved: t.live.achieved_per_s, calls_per_q: t.live.llm_calls_per_question } : null;
  }
  const meets = (t) => t && t.p95_s != null && t.p95_s <= 10 && t.answered === t.asked;
  out.push({ variant: v, image: args[0], model: args[1], eager: args[2] === "1", args: args.slice(4), startup_s: meta.startup_s, priority: meta.priority,
    kv_tokens: kv ? +kv : null, weights_gib: weights ? +weights : null, bench,
    gsm8k: g ? { accuracy: g.accuracy, errors: g.errors, single_user_tok_s: g.single_user?.tok_s, tok_s_16_users: g.tok_s_16_users } : null,
    coach: q ? { first_try_pass: q.live.quality?.first_try_pass, fallback: q.live.quality?.fallback, p50_s: r1(q.live.all_ms?.p50 / 1000), p95_s: r1(q.live.p95_ms / 1000) } : null,
    telegram: tg, telegram_max_ok: [3, 4, 6].filter((L) => meets(tg[L])).at(-1) ?? null });
}
fs.writeFileSync(path.join(DIR, "results.json"), JSON.stringify({ dir: path.basename(DIR), variants: out }, null, 1));

const f = (x, s = "") => (x == null ? "–" : `${x}${s}`);
const ok = out.filter((r) => !r.failed);
const md = [`# Inference optimization on the B70 (${path.basename(DIR)})`, "",
  "## Model speed (vllm bench serve, random 1,024 in / 256 out)", "",
  "| Variant | Startup | KV cache tokens | Weights GiB | 1 user tok/s | 1 user ms/token | 8 users tok/s | 32 users tok/s | 32 users TTFT p90 | Watts (32 users) | Tokens per joule |",
  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ...ok.map((r) => `| ${r.variant} | ${f(r.startup_s, " s")} | ${f(r.kv_tokens?.toLocaleString("en-US"))} | ${f(r.weights_gib)} | ${f(r.bench.c1?.tok_s)} | ${f(r.bench.c1?.tpot_mean)} | ${f(r.bench.c8?.tok_s)} | ${f(r.bench.c32?.tok_s)} | ${f(r.bench.c32?.ttft_p90, " ms")} | ${f(r.bench.c32?.watts)} | ${f(r.bench.c32?.tok_per_joule)} |`),
  "", "## Quality and real text", "",
  "| Variant | GSM8K (200, greedy) | 1 user tok/s, real text | 16 users tok/s, real text | Coach replies passing the number check first time | Fell back to a canned fact | Web chat p50 / p95 at 1/s |",
  "|---|---:|---:|---:|---:|---:|---:|",
  ...ok.map((r) => `| ${r.variant} | ${f(r.gsm8k?.accuracy != null ? (r.gsm8k.accuracy * 100).toFixed(1) : null, "%")} | ${f(r.gsm8k?.single_user_tok_s)} | ${f(r.gsm8k?.tok_s_16_users)} | ${f(r.coach?.first_try_pass != null ? (r.coach.first_try_pass * 100).toFixed(0) : null, "%")} | ${f(r.coach?.fallback != null ? (r.coach.fallback * 100).toFixed(0) : null, "%")} | ${f(r.coach?.p50_s)} / ${f(r.coach?.p95_s, " s")} |`),
  "", "## Telegram end to end (5,000 players on file, 240 s per rate)", "",
  "| Variant | 3/s p50 / p95 | 4/s p50 / p95 | 6/s p50 / p95 | Highest tested rate with p95 ≤ 10 s, none lost |",
  "|---|---:|---:|---:|---:|",
  ...ok.map((r) => `| ${r.variant} | ${[3, 4, 6].map((L) => { const t = r.telegram[L]; return t ? `${f(t.p50_s)} / ${f(t.p95_s, " s")}${t.answered < t.asked ? ` (${t.asked - t.answered} lost)` : ""}` : "–"; }).join(" | ")} | ${f(r.telegram_max_ok, "/s")} |`),
  "", "## Did not start", "",
  ...(out.some((r) => r.failed) ? out.filter((r) => r.failed).map((r) => `- **${r.variant}** (${r.args.join(" ")}): ${r.error || "see fail.log"}`) : ["None."]), ""];
fs.writeFileSync(path.join(DIR, "summary.md"), md.join("\n"));
console.log(md.join("\n"));
