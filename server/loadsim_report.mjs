// Summarize a loadsim_b70.sh run: one table per scenario, a projection to N players, and an SVG timeline of
// live-coaching latency.   node server/loadsim_report.mjs bench/loadsim-<ts> [players=5000]
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2], N = +(process.argv[3] || 5000);
const runs = fs.readdirSync(dir).filter((f) => /^\d-.*\.json$/.test(f)).sort()
  .map((f) => ({ id: f.replace(".json", ""), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
const f1 = (x) => (x == null ? "–" : (+x).toFixed(1)), f2 = (x) => (x == null ? "–" : (+x).toFixed(2));
const pctTxt = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);

let md = `| Scenario | Background jobs | Live TTFT p50 / p90 / p99 (s) | Live reply p50 / p90 (s) | First token < 1 s | Reply < 10 s | Background done after (s) | Background jobs/s | Output tok/s |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
for (const r of runs) {
  const i = r.interactive, b = r.background;
  md += `| ${r.config.name} | ${r.config.bgN}${r.config.bgN ? (r.config.bgConc ? ` (≤${r.config.bgConc} at a time)` : " (all at once)") : ""}${r.config.bgPrio > r.config.intPrio ? ", low priority" : ""} | ${f2(i.ttft_s?.p50)} / ${f2(i.ttft_s?.p90)} / ${f2(i.ttft_s?.p99)} | ${f1(i.e2e_s?.p50)} / ${f1(i.e2e_s?.p90)} | ${pctTxt(i.ttft_under_1s)} | ${pctTxt(i.e2e_under_10s)} | ${f1(b.makespan_s)} | ${f2(b.jobs_per_s)} | ${f1(r.output_tok_per_s)} |\n`;
}

// projection: N players' clock-triggered jobs. Drain time scales with the backlog at the measured job rate.
// Under FCFS a live question waits behind everything queued before it: about (backlog left) / rate.
const by = Object.fromEntries(runs.map((r) => [r.config.name, r]));
let proj = `\nProjection to ${N.toLocaleString()} players (one clock-triggered message each, same live traffic):\n\n| Scenario | Background drained after | Live question waits (FCFS estimate or measured) |\n|---|---:|---|\n`;
for (const name of ["fcfs-burst", "priority-burst", "paced", "paced-priority"]) {
  const r = by[name]; if (!r || !r.background.jobs_per_s) continue;
  const drain = N / r.background.jobs_per_s;
  const live = name === "fcfs-burst"
    ? `up to ~${Math.round(drain / 60)} min for a question asked right after the burst (backlog ÷ rate); measured p90 at ${r.config.bgN} jobs: ${f1(r.interactive.ttft_s?.p90)} s`
    : `independent of backlog size; measured p90 TTFT ${f2(r.interactive.ttft_s?.p90)} s, reply p90 ${f1(r.interactive.e2e_s?.p90)} s`;
  proj += `| ${name} | ${Math.round(drain / 60)} min (${f2(r.background.jobs_per_s)} jobs/s) | ${live} |\n`;
}

// SVG: live-question TTFT against time of asking, one panel per scenario
const W = 900, H = 120, pad = 40, colors = ["#5b8def", "#e5534b", "#3fb950", "#d29922", "#a371f7"];
const panels = runs.filter((r) => r.rows);
const tMax = Math.max(...panels.flatMap((r) => r.rows.filter((x) => x.kind === "interactive").map((x) => x.submit))), yMax = Math.max(1, ...panels.flatMap((r) => r.rows.filter((x) => x.kind === "interactive" && x.ttft != null).map((x) => x.ttft)));
const yLog = (v) => Math.log10(Math.max(0.05, v) / 0.05) / Math.log10(yMax / 0.05);
let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${panels.length * (H + 30) + 30}" font-family="sans-serif" font-size="11"><rect width="100%" height="100%" fill="#fff"/>`;
panels.forEach((r, k) => {
  const y0 = 20 + k * (H + 30);
  svg += `<text x="${pad}" y="${y0 - 4}" font-weight="bold">${r.config.name}</text><rect x="${pad}" y="${y0}" width="${W - 2 * pad}" height="${H}" fill="none" stroke="#ccc"/>`;
  for (const v of [0.1, 1, 10, 100].filter((v) => v <= yMax * 1.01)) { const y = y0 + H - yLog(v) * H; svg += `<line x1="${pad}" x2="${W - pad}" y1="${y}" y2="${y}" stroke="#eee"/><text x="${pad - 4}" y="${y + 3}" text-anchor="end">${v}s</text>`; }
  for (const x of r.rows.filter((x) => x.kind === "interactive" && x.ttft != null)) svg += `<circle cx="${pad + (x.submit / tMax) * (W - 2 * pad)}" cy="${y0 + H - yLog(x.ttft) * H}" r="2.2" fill="${colors[k % 5]}"/>`;
});
svg += `<text x="${W / 2}" y="${panels.length * (H + 30) + 22}" text-anchor="middle">time the player asked (s) → first-token latency (log scale)</text></svg>`;
fs.writeFileSync(path.join(dir, "live_ttft_timeline.svg"), svg);

const out = `${md}${proj}`;
fs.writeFileSync(path.join(dir, "summary.md"), out);
console.log(out);
