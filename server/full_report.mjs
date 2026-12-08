// Report for a full_bench_b70.sh run.   node server/full_report.mjs bench/full-<timestamp>
// Step 1 (only where the raw files are): compact every B-*.json / A-*.json plus GPU telemetry into results.json.
// Step 2 (always): summary.md and three SVG charts from results.json, so the charts can be rebuilt from results.json alone.
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const P = (f) => path.join(dir, f);
const read = (f) => JSON.parse(fs.readFileSync(P(f), "utf8"));
const pick = (s, ...k) => s && Object.fromEntries(k.map((x) => [x, s[x]]));

if (fs.readdirSync(dir).some((f) => /^[AB]-.*\.json$/.test(f))) {
  // run windows from run.log ("HH:MM:SS B 1-today-serial start"), for per-run GPU telemetry
  const win = {};
  for (const l of fs.readFileSync(P("run.log"), "utf8").split("\n")) {
    const m = l.match(/^(\d\d:\d\d:\d\d) ([AB]) (\S+) (start|done)/); if (m) (win[`${m[2]}-${m[3]}`] ??= {})[m[4]] = m[1];
  }
  const sec = (hms) => { const [h, m, s] = hms.split(":").map(Number); return h * 3600 + m * 60 + s; };
  let xpu = [];
  if (fs.existsSync(P("xpu_gpu0.csv"))) {
    const lines = fs.readFileSync(P("xpu_gpu0.csv"), "utf8").trim().split("\n"), head = lines[0].split(",").map((s) => s.trim());
    const col = (n) => head.indexOf(n);
    let day = 0, prev = 0; // the clock may pass midnight during a long run
    xpu = lines.slice(1).filter((l) => /^[0-9]/.test(l)).map((l) => l.split(",").map((s) => s.trim())).filter((c) => c.length >= head.length).map((c) => {
      let t = sec(c[0].slice(0, 8)); if (t < prev) day += 86400; prev = t;
      return { t: t + day, w: +c[col("power.draw (W)")], mhz: +c[col("clocks.current.graphics (MHz)")], mib: +c[col("memory.used (MiB)")], thr: c[col("clocks.throttle.reason")] };
    });
  }
  const gpu = (id) => {
    const w = win[id]; if (!w?.start || !w?.done || !xpu.length) return null;
    let a = sec(w.start), b = sec(w.done); if (b < a) b += 86400; if (a < xpu[0].t - 43200) { a += 86400; b += 86400; }
    const s = xpu.filter((x) => x.t >= a && x.t <= b && Number.isFinite(x.w)); if (!s.length) return null;
    const m = (k) => +(s.reduce((q, x) => q + x[k], 0) / s.length).toFixed(1);
    return { samples: s.length, power_w_mean: m("w"), power_w_max: Math.max(...s.map((x) => x.w)), clock_mhz_mean: Math.round(m("mhz")),
      vram_gib: +(Math.max(...s.map((x) => x.mib)) / 1024).toFixed(1), at_power_limit: +(s.filter((x) => /Power/i.test(x.thr)).length / s.length).toFixed(2) };
  };

  const out = { generated: new Date().toISOString(), B: {}, A: {} };
  for (const f of fs.readdirSync(dir).filter((f) => /^B-.*\.json$/.test(f)).sort()) {
    const id = f.slice(2, -5); let r; try { r = read(f); } catch { continue; }
    // every 5 s status sample -> one point per 30 s: replies sent so far, mean live latency in the window, background in flight
    const tl = [], T = r.timeline || [];
    for (let i = 0, last = null; i < T.length; i++) {
      const x = T[i]; if (last && x.t - last.t < 30 && i < T.length - 1) continue;
      const dc = last ? x.lanes.live.calls - last.lanes.live.calls : 0, dm = last ? x.lanes.live.ms - last.lanes.live.ms : 0;
      tl.push([Math.round(x.t), x.coachReplies, dc > 0 ? Math.round(dm / dc) : null, x.lanes.background.inFlight, x.store?.written ?? null]); last = x;
    }
    out.B[id] = { name: r.config.name, burst: r.config.burst !== false, via: r.config.via || "web", players: r.config.players, bgConc: r.config.bgConc, priority: r.config.priority, flushMs: r.config.flushMs, lambda: r.config.lambda,
      maxSeconds: r.config.maxSeconds, wall_s: r.wall_s, storeBytesAtStart: r.storeBytesAtStart, background: r.background,
      live: { asked: r.live.asked, answered: r.live.answered, failed: r.live.failed.length, before: r.live.before_burst_ms, during: r.live.during_burst_ms, under10: r.live.during_under_10s,
        p95_ms: r.live.p95_ms, achieved_per_s: r.live.achieved_per_s, llm_calls_per_question: r.live.llm_calls_per_question },
      lanes: r.gateway?.lanes, store: r.gateway?.store, gpu: gpu(`B-${id}`), timeline: tl };
  }
  for (const f of fs.readdirSync(dir).filter((f) => /^A-.*\.json$/.test(f)).sort((a, b) => fs.statSync(P(a)).mtimeMs - fs.statSync(P(b)).mtimeMs)) { // run order
    const id = f.slice(2, -5); let r; try { r = read(f); } catch { continue; }
    // median live first-token time per 20 s of asking time
    const bins = [];
    for (const x of (r.rows || []).filter((x) => x.kind === "interactive" && x.ttft != null)) (bins[Math.floor(x.submit / 20)] ??= []).push(x.ttft);
    const med = (a) => { const s = [...a].sort((p, q) => p - q); return +s[Math.floor(s.length / 2)].toFixed(2); };
    const c = r.config, i = r.interactive, b = r.background;
    // per-request latency targets (MLPerf Inference, Llama 3.1 8B): server TTFT <= 2 s and TPOT <= 100 ms; interactive 0.5 s / 30 ms
    const it = (r.rows || []).filter((x) => x.kind === "interactive" && x.ok && x.ttft != null);
    const tpot = (x) => (x.outTok > 1 ? (x.end - x.submit - x.ttft) / (x.outTok - 1) : null);
    const q = (xs, p) => { const a = xs.filter((v) => v != null).sort((m, n) => m - n); return a.length ? +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(3) : null; };
    const frac = (ok) => (it.length ? +(it.filter(ok).length / it.length).toFixed(3) : null);
    const slo = { ttft_p95: q(it.map((x) => x.ttft), 0.95), tpot_p50: q(it.map(tpot), 0.5), tpot_p95: q(it.map(tpot), 0.95), e2e_p95: q(it.map((x) => x.end - x.submit), 0.95),
      meet_server: frac((x) => x.ttft <= 2 && tpot(x) <= 0.1), meet_interactive: frac((x) => x.ttft <= 0.5 && tpot(x) <= 0.03),
      achieved_per_s: c.duration ? +(it.length / c.duration).toFixed(2) : null };
    out.A[id] = { name: c.name, bgN: c.bgN, bgConc: c.bgConc, bgPrio: c.bgPrio, lambda: c.lambda, seed: c.seed, wall_s: r.wall_s, failed: r.failed, tok_s: r.output_tok_per_s,
      live: { n: i.ttft_s?.n, ttft: pick(i.ttft_s, "p50", "p90", "p99", "max"), e2e: pick(i.e2e_s, "p50", "p90", "p99", "max"), ttft_under_1s: i.ttft_under_1s, e2e_under_10s: i.e2e_under_10s, ...slo },
      background: { done: b.done, makespan_s: b.makespan_s, jobs_per_s: b.jobs_per_s, e2e_p50: b.e2e_s?.p50 }, ttft_p50_per_20s: Array.from(bins, (a) => (a ? med(a) : null)), gpu: gpu(`A-${id}`) };
  }
  fs.writeFileSync(P("results.json"), JSON.stringify(out));
}

// ---------- report from results.json ----------
const R = read("results.json");
const f1 = (x) => (x == null ? "–" : (+x).toFixed(1)), f2 = (x) => (x == null ? "–" : (+x).toFixed(2)), s1 = (ms) => (ms == null ? "–" : (ms / 1000).toFixed(1));
const pc = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
let md = `## Part B: the real gateway, ${Object.values(R.B)[0]?.players?.toLocaleString() ?? "?"} players\n\n| Run | Meal-advice replies/s | All players served after | Live chat p50 / p90 / p99 (s) | Live < 10 s | Store writes (blocking ms) | GPU W mean |\n|---|---:|---:|---:|---:|---:|---:|\n`;
for (const [id, b] of Object.entries(R.B).filter(([, b]) => b.burst)) {
  const bg = b.background, done = bg.finished ? `${f1(bg.lastReply_s / 60)} min (measured)` : `~${Math.round(bg.projected_minutes_for_players)} min (projected)`;
  md += `| ${id}: ${b.name} | ${f2(bg.jobs_per_s)} | ${done} | ${s1(b.live.during?.p50)} / ${s1(b.live.during?.p90)} / ${s1(b.live.during?.p99)} | ${pc(b.live.under10)} | ${b.store?.written ?? "–"} of ${b.store?.requested ?? "–"} (${b.store?.writeMs ?? "–"}) | ${f1(b.gpu?.power_w_mean)} |\n`;
}
md += `\n## Part A: model-level sweeps (300 background jobs + live questions)\n\n| Run | Live TTFT p50 / p90 / p99 (s) | Live reply p50 / p90 (s) | TTFT < 1 s | Reply < 10 s | Background jobs/s | Output tok/s |\n|---|---:|---:|---:|---:|---:|---:|\n`;
for (const [id, a] of Object.entries(R.A))
  md += `| ${id}: ${a.name} | ${f2(a.live.ttft?.p50)} / ${f2(a.live.ttft?.p90)} / ${f2(a.live.ttft?.p99)} | ${f1(a.live.e2e?.p50)} / ${f1(a.live.e2e?.p90)} | ${pc(a.live.ttft_under_1s)} | ${pc(a.live.e2e_under_10s)} | ${f2(a.background.jobs_per_s)} | ${f1(a.tok_s)} |\n`;
const cap = Object.entries(R.A).filter(([, a]) => a.live.meet_server != null);
md += `\n## Capacity: live rate against latency targets (MLPerf server: TTFT ≤ 2 s and TPOT ≤ 100 ms; interactive: 0.5 s and 30 ms)\n\n| Run | Live rate (/s) | Background | TTFT p50 / p95 (s) | TPOT p50 / p95 (ms) | Reply p95 (s) | Meet server target | Meet interactive target |\n|---|---:|---|---:|---:|---:|---:|---:|\n`;
for (const [id, a] of cap.sort((x, y) => (x[1].bgN > 0) - (y[1].bgN > 0) || x[1].lambda - y[1].lambda))
  md += `| ${id} | ${a.lambda} | ${a.bgN ? `${a.bgN} jobs, ≤${a.bgConc || "all"} in flight` : "none"} | ${f2(a.live.ttft?.p50)} / ${f2(a.live.ttft_p95)} | ${Math.round(a.live.tpot_p50 * 1000)} / ${Math.round(a.live.tpot_p95 * 1000)} | ${f1(a.live.e2e_p95)} | ${pc(a.live.meet_server)} | ${pc(a.live.meet_interactive)} |\n`;
const gw = Object.entries(R.B).filter(([, b]) => !b.burst).sort((x, y) => x[1].via.localeCompare(y[1].via) || x[1].lambda - y[1].lambda);
if (gw.length) {
  md += `\n## Capacity through the real gateway (end to end: web /api/chat, or a Telegram message to the coach's reply)\n\n| Run | Path | Asked (/s) | Reply p50 / p95 / p99 (s) | Reply ≤ 10 s | LLM calls per question | GPU W mean |\n|---|---|---:|---:|---:|---:|---:|\n`;
  for (const [id, b] of gw) md += `| ${id} | ${b.via} | ${b.live.achieved_per_s ?? b.lambda} | ${s1(b.live.during?.p50)} / ${s1(b.live.p95_ms)} / ${s1(b.live.during?.p99)} | ${pc(b.live.under10)} | ${b.live.llm_calls_per_question ?? "–"} | ${f1(b.gpu?.power_w_mean)} |\n`;
}
fs.writeFileSync(P("summary.md"), md);

// ---------- charts (palette and marks as in docs/bench/loadsim-20261118/live_ttft.svg) ----------
const C = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#52514e"], ink = "#0b0b0b", mute = "#52514e", grid = "#e7e6e2", bgc = "#fcfcfb";
const head = (W, H, title, sub, desc) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="12" role="img" aria-labelledby="t d"><title id="t">${title}</title><desc id="d">${desc}</desc><rect width="${W}" height="${H}" fill="${bgc}"/><text x="64" y="24" font-size="15" font-weight="600" fill="${ink}">${title}</text><text x="64" y="42" fill="${mute}">${sub}</text>`;
const key = (x, y, c, txt, dash) => `<line x1="${x}" x2="${x + 18}" y1="${y - 4}" y2="${y - 4}" stroke="${c}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ""}/><text x="${x + 24}" y="${y}" fill="${ink}">${txt}</text>`;
const short = (b) => (b.bgConc === 1 ? "one player at a time (today)" : `${b.bgConc} at a time${b.flushMs ? "" : ", write per change"}`) + (b.lambda !== 0.7 ? `, live ${b.lambda}/s ${b.via === "telegram" ? "Telegram" : "web"}` : "");
const style = (k) => [C[k % 5], k >= 5 ? "6 4" : ""];
const line = (pts, c, dash) => `<polyline fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""} points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}"/>`;

// 1. Part B: players who got their meal advice, over time
{
  const runs = Object.entries(R.B).filter(([, b]) => b.burst); if (runs.length) {
    const W = 760, H = 420, L = 64, Rm = 24, T = 64, B = 52, pw = W - L - Rm, ph = H - T - B;
    const players = runs[0][1].players, tMax = Math.max(...runs.map(([, b]) => b.timeline.at(-1)?.[0] ?? 0)) / 60, xm = Math.ceil(tMax / 10) * 10;
    const x = (m) => L + (m / xm) * pw, y = (v) => T + ph - (v / players) * ph;
    let g = head(W, H, "Players who received their pre-session meal advice", `${players.toLocaleString()} players due at once, live chat at 0.7/s alongside unless noted · Qwen3-8B on one Arc Pro B70`, "Cumulative coach replies sent by the gateway after the burst starts, for each scheduling configuration.");
    for (let v = 0; v <= players; v += players / 5) g += `<line x1="${L}" x2="${W - Rm}" y1="${y(v)}" y2="${y(v)}" stroke="${grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${mute}">${v.toLocaleString()}</text>`;
    for (let m = 0; m <= xm; m += xm > 60 ? 20 : xm > 10 ? 2 : 1) g += `<text x="${x(m)}" y="${T + ph + 20}" text-anchor="middle" fill="${mute}">${m}</text>`;
    g += `<text x="${L + pw / 2}" y="${H - 12}" text-anchor="middle" fill="${mute}">minutes after the burst starts</text>`;
    runs.forEach(([id, b], k) => { const [c, d] = style(k); g += line(b.timeline.map(([t, n]) => [x(Math.max(0, t - 10) / 60), y(n)]), c, d); g += key(W - Rm - 290, T + ph - 30 - (runs.length - 1 - k) * 18, c, short(b), d); });
    fs.writeFileSync(P("players_served.svg"), g + "</svg>");
  }
}
// 2. Part B: mean live chat latency per 30 s
{
  const runs = Object.entries(R.B).filter(([, b]) => b.burst && b.via === "web"); if (runs.length) {
    const W = 760, H = 420, L = 64, Rm = 24, T = 64, B = 52, pw = W - L - Rm, ph = H - T - B;
    const xm = 10, ymax = Math.max(10, Math.ceil(Math.max(...runs.flatMap(([, b]) => b.timeline.filter((p) => p[0] / 60 <= xm).map((p) => p[2] || 0))) / 1000 / 2) * 2);
    const x = (m) => L + (m / xm) * pw, y = (s) => T + ph - (s / ymax) * ph;
    let g = head(W, H, "Live chat while the burst runs: mean live LLM call time per 30 s", "web chat (about 1.25 LLM calls per reply) · first 10 minutes · flat lines mean the burst does not slow live chat", "Mean time of the live lane's LLM calls in each 30-second window while 5,000 pre-session jobs run, for each scheduling configuration.");
    for (let v = 0; v <= ymax; v += ymax > 10 ? 4 : 2) g += `<line x1="${L}" x2="${W - Rm}" y1="${y(v)}" y2="${y(v)}" stroke="${grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${mute}">${v} s</text>`;
    for (let m = 0; m <= xm; m += 2) g += `<text x="${x(m)}" y="${T + ph + 20}" text-anchor="middle" fill="${mute}">${m}</text>`;
    g += `<text x="${L + pw / 2}" y="${H - 12}" text-anchor="middle" fill="${mute}">minutes since the gateway started (burst at 0.2)</text>`;
    runs.forEach(([id, b], k) => { const [c, d] = style(k); g += line(b.timeline.filter((p) => p[2] != null && p[0] / 60 <= xm).map(([t, , ms]) => [x(t / 60), y(ms / 1000)]), c, d); g += key(L + 12, T + 14 + k * 18, c, short(b), d); });
    fs.writeFileSync(P("live_chat_latency.svg"), g + "</svg>");
  }
}
// 3. Part A: background concurrency sweep, two small panels on one shared x axis (no dual axis)
{
  const ks = Object.entries(R.A).filter(([id]) => /^K\d+$/.test(id)).sort((a, b) => a[1].bgConc - b[1].bgConc);
  if (ks.length) {
    const W = 760, H = 470, L = 64, Rm = 24, pw = W - L - Rm, ph = 140, T1 = 78, T2 = T1 + ph + 70;
    const xs = ks.map(([, a]) => a.bgConc), x = (k) => L + (Math.log2(k / xs[0]) / Math.log2(xs.at(-1) / xs[0])) * pw;
    const ymax1 = Math.ceil(Math.max(...ks.map(([, a]) => a.live.ttft.p99)) + 0.5), ymax2 = Math.ceil(Math.max(...ks.map(([, a]) => a.background.jobs_per_s)) * 2) / 2;
    let g = head(W, H, "How many background jobs to run at once", "paced-priority, 300 background jobs + live questions at 0.7/s · each panel has its own axis", "Upper panel: live first-token latency p50, p90 and p99 against the background concurrency cap. Lower panel: background jobs finished per second.");
    g += `<text x="${L}" y="${T1 - 10}" font-weight="600" fill="${ink}">Live question, time to first token (s)</text><text x="${L}" y="${T2 - 10}" font-weight="600" fill="${ink}">Background jobs finished per second</text>`;
    for (const [T, ym, st] of [[T1, ymax1, ymax1 > 4 ? 2 : 1], [T2, ymax2, ymax2 > 2 ? 1 : 0.5]]) for (let v = 0; v <= ym + 1e-9; v += st) { const yy = T + ph - (v / ym) * ph; g += `<line x1="${L}" x2="${W - Rm}" y1="${yy}" y2="${yy}" stroke="${grid}"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end" fill="${mute}">${v}</text>`; }
    for (const k of xs) g += `<text x="${x(k)}" y="${T2 + ph + 20}" text-anchor="middle" fill="${mute}">${k}</text>`;
    g += `<text x="${L + pw / 2}" y="${H - 12}" text-anchor="middle" fill="${mute}">background jobs allowed in flight (K)</text>`;
    const y1 = (v) => T1 + ph - (v / ymax1) * ph, y2 = (v) => T2 + ph - (v / ymax2) * ph;
    [["p50", C[0], ""], ["p90", C[1], ""], ["p99", C[1], "6 4"]].forEach(([p, c, d], i) => {
      g += line(ks.map(([, a]) => [x(a.bgConc), y1(a.live.ttft[p])]), c, d);
      ks.forEach(([, a]) => (g += `<circle cx="${x(a.bgConc)}" cy="${y1(a.live.ttft[p])}" r="4" fill="${c}" stroke="${bgc}" stroke-width="2"/>`));
      g += key(W - Rm - 210 + i * 70, T1 - 10, c, p, d);
    });
    g += line(ks.map(([, a]) => [x(a.bgConc), y2(a.background.jobs_per_s)]), C[2]);
    ks.forEach(([, a]) => (g += `<circle cx="${x(a.bgConc)}" cy="${y2(a.background.jobs_per_s)}" r="4" fill="${C[2]}" stroke="${bgc}" stroke-width="2"/><text x="${x(a.bgConc)}" y="${y2(a.background.jobs_per_s) - 10}" text-anchor="middle" fill="${ink}">${f2(a.background.jobs_per_s)}</text>`));
    fs.writeFileSync(P("concurrency_sweep.svg"), g + "</svg>");
  }
}
// 4. capacity: p95 reply time against live questions per second, one line per path, 10 s target dashed
{
  const paths = [["telegram", "Telegram (production path, ~3 LLM calls per question)"], ["web-varied", "Web chat, varied questions"], ["web", "Web chat, 4 repeated questions"]]
    .map(([v, label]) => [label, Object.values(R.B).filter((b) => !b.burst && b.via === v).sort((x, y) => x.lambda - y.lambda)]).filter(([, r]) => r.length);
  if (paths.length) {
    const W = 760, H = 420, L = 64, Rm = 24, T = 64, B = 52, pw = W - L - Rm, ph = H - T - B;
    const xm = Math.max(...paths.flatMap(([, r]) => r.map((b) => b.lambda))), ym = Math.max(12, Math.ceil(Math.max(...paths.flatMap(([, r]) => r.map((b) => (b.live.p95_ms || 0) / 1000))) / 2) * 2);
    const x = (v) => L + (v / xm) * pw, y = (s) => T + ph - (s / ym) * ph;
    let g = head(W, H, "Reply time as live load grows (p95, end to end)", "5,000 players on file, no background burst · Qwen3-8B on one Arc Pro B70", "95th-percentile time from a player's message to the coach's reply, against live questions per second, for each way of asking. The dashed line is the 10-second target.");
    for (let v = 0; v <= ym; v += 2) g += `<line x1="${L}" x2="${W - Rm}" y1="${y(v)}" y2="${y(v)}" stroke="${grid}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" fill="${mute}">${v} s</text>`;
    for (let v = 0; v <= xm; v += 1) g += `<text x="${x(v)}" y="${T + ph + 20}" text-anchor="middle" fill="${mute}">${v}</text>`;
    g += `<text x="${L + pw / 2}" y="${H - 12}" text-anchor="middle" fill="${mute}">live questions per second</text>`;
    g += `<line x1="${L}" x2="${W - Rm}" y1="${y(10)}" y2="${y(10)}" stroke="${mute}" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - Rm}" y="${y(10) - 6}" text-anchor="end" fill="${mute}">10 s target</text>`;
    paths.forEach(([label, r], k) => {
      g += line(r.map((b) => [x(b.lambda), y(b.live.p95_ms / 1000)]), C[k]);
      r.forEach((b) => (g += `<circle cx="${x(b.lambda)}" cy="${y(b.live.p95_ms / 1000)}" r="4" fill="${C[k]}" stroke="${bgc}" stroke-width="2"/>`));
      g += key(W - Rm - 330, T + ph - 30 - (paths.length - 1 - k) * 18, C[k], label);
    });
    fs.writeFileSync(P("capacity_reply_p95.svg"), g + "</svg>");
  }
}
console.log(md);
