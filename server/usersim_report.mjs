// Load profiles from a usersim replay (server/usersim.mjs, mode replay), and the number of users one B70 can carry.
//   node server/usersim_report.mjs <run dir with steps.jsonl> <scripts dir> [load run dirs...]
// Capacity anchor: the Telegram sweep in docs/capacity_b70.md held its p95 ≤ 10 s target up to 3 questions/s at
// 3.12 LLM calls per question, i.e. about 9.4 LLM calls/s of that mix. Demand is converted to the same units.
import fs from "node:fs";
import path from "node:path";

const [RUN, SCRIPTS, ...LOADS] = process.argv.slice(2);
const steps = fs.readFileSync(path.join(RUN, "steps.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const scripts = Object.fromEntries(fs.readdirSync(SCRIPTS).filter((f) => f.endsWith(".json")).map((f) => { const j = JSON.parse(fs.readFileSync(path.join(SCRIPTS, f), "utf8")); return [j.id, j]; }));
const mins = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
const sum = (xs) => xs.reduce((a, b) => a + (b || 0), 0);
const r1 = (x, d = 1) => (x == null || !Number.isFinite(x) ? null : d < 0 ? Math.round(x / 10 ** -d) * 10 ** -d : +x.toFixed(d));
const pct = (xs, p) => { const a = xs.filter((x) => x != null).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null; };
const EDGE_CALLS_PER_S = 3 * 3.12; // Telegram edge, docs/capacity_b70.md
const PLAN_CALLS_PER_S = 2 * 3.11; // Telegram planning point (p95 8.0 s)

// the load model used in usersim.mjs load mode: think time from the script gap, floor 15 s, cap 3 min; a gap over
// 10 minutes ends the session (the user comes back after about a minute); browser pages last their dwell time
const thinkS = (a, b) => { const g = mins(b.at) - mins(a.at); return g > 10 || g < 0 ? 60 : Math.min(180, Math.max(15, g * 60)); };

const users = Object.keys(scripts), profile = {};
const tgQ = steps.filter((r) => r.channel === "telegram" && r.ok === true && r.llm_calls >= 2 && /reply/.test((r.purposes || []).join()));
const tgTokPerCall = sum(tgQ.map((r) => r.completion_tokens)) / Math.max(1, sum(tgQ.map((r) => r.llm_calls)));
const tgPromptPerCall = sum(tgQ.map((r) => r.prompt_tokens)) / Math.max(1, sum(tgQ.map((r) => r.llm_calls)));
const LAB = ["web_research", "web_reflect"];
for (const u of users) {
  const sc = scripts[u], rs = steps.filter((r) => r.user === u);
  // one pass through the day in the load model: busy time (actions) + think time
  let loopS = 0;
  sc.steps.forEach((st, k) => { const r = rs.find((x) => x.at === st.at && x.action === st.action) || {}; const busy = (r.done_ms ?? r.reply_ms ?? 0) / 1000;
    loopS += (st.action === "web_page" ? Math.min(120, st.seconds || 30) : thinkS(st, sc.steps[(k + 1) % sc.steps.length])) + (LAB.includes(st.action) ? 0.2 * busy : busy); });
  const scale = (r) => (LAB.includes(r.action) ? 0.2 : 1); // the load test starts a Lab run for 1 in 5 of these steps
  const calls = sum(rs.map((r) => r.llm_calls * scale(r))), comp = sum(rs.map((r) => r.completion_tokens * scale(r))), prompt = sum(rs.map((r) => r.prompt_tokens * scale(r)));
  // daily active minutes: steps closer than 10 minutes belong to one session
  let active = 0, sessions = 1;
  sc.steps.forEach((st, k) => { const nx = sc.steps[k + 1]; const g = nx ? mins(nx.at) - mins(st.at) : 99;
    if (g > 10) sessions += nx ? 1 : 0; active += st.action === "web_page" ? (st.seconds || 30) / 60 : g <= 10 ? Math.max(0.25, g) : 1; });
  const byFeature = {};
  for (const r of rs) { const f = (byFeature[r.feature] ??= { steps: 0, llm_calls: 0, prompt_tokens: 0, completion_tokens: 0, llm_s: 0, embed_calls: 0 });
    f.steps++; f.llm_calls += r.llm_calls; f.prompt_tokens += r.prompt_tokens; f.completion_tokens += r.completion_tokens; f.llm_s += r.llm_ms / 1000; f.embed_calls += r.embed_calls; }
  const gaps = sc.steps.slice(1).map((s, k) => mins(s.at) - mins(sc.steps[k].at)).filter((g) => g <= 10);
  profile[u] = { name: sc.persona.name, summary: sc.persona.summary, steps: rs.length, sessions, active_min_per_day: r1(active, 0),
    llm_calls_per_day: sum(rs.map((r) => r.llm_calls)), prompt_tokens_per_day: sum(rs.map((r) => r.prompt_tokens)), completion_tokens_per_day: sum(rs.map((r) => r.completion_tokens)),
    llm_s_per_day: r1(sum(rs.map((r) => r.llm_ms)) / 1000), embed_calls_per_day: sum(rs.map((r) => r.embed_calls)),
    llm_calls_per_session: r1(sum(rs.map((r) => r.llm_calls)) / sessions), tokens_per_session: r1(sum(rs.map((r) => r.prompt_tokens + r.completion_tokens)) / sessions, 0),
    think_gap_median_min: pct(gaps, 0.5), rewrites: sum(rs.map((r) => r.rewrites)), number_checks: sum(rs.map((r) => r.number_checks)), fallbacks: sum(rs.map((r) => r.fallbacks)),
    failed: rs.filter((r) => r.ok === false).map((r) => `${r.action}: ${r.error}`), skipped: rs.filter((r) => r.ok === "skipped").map((r) => `${r.action}: ${r.error}`),
    // demand of one user who is in a session the whole time (the load model)
    active_loop_s: r1(loopS, 0), active_calls_per_s: calls / loopS, active_completion_tok_per_s: comp / loopS, active_prompt_tok_per_s: prompt / loopS, byFeature };
}

// every user's day on one clock: LLM calls per hour, and the peak hour's share
const perHour = Array.from({ length: 30 }, () => ({ calls: 0, tokens: 0, active: 0 }));
for (const r of steps) { const h = Math.floor(mins(r.at) / 60); if (perHour[h]) { perHour[h].calls += r.llm_calls; perHour[h].tokens += r.completion_tokens; } }
for (const u of users) scripts[u].steps.forEach((st, k, a) => { const nx = a[k + 1]; const g = nx ? mins(nx.at) - mins(st.at) : 99; perHour[Math.floor(mins(st.at) / 60)].active += st.action === "web_page" ? (st.seconds || 30) / 60 : g <= 10 ? Math.max(0.25, g) : 1; });
const playerSteps = steps.filter((r) => r.user !== "station");
const totalCalls = sum(playerSteps.map((r) => r.llm_calls)), totalActive = sum(perHour.map((h) => h.active));
const peak = perHour.reduce((b, h, i) => (h.active > perHour[b].active ? i : b), 0);

// GPU time and tokens by feature, all users
const feat = {};
for (const r of steps) { const f = (feat[r.feature] ??= { steps: 0, llm_calls: 0, prompt_tokens: 0, completion_tokens: 0, llm_s: 0, embed_calls: 0, reply_ms: [], rewrites: 0, checks: 0 });
  f.steps++; f.llm_calls += r.llm_calls; f.prompt_tokens += r.prompt_tokens; f.completion_tokens += r.completion_tokens; f.llm_s += r.llm_ms / 1000; f.embed_calls += r.embed_calls; f.reply_ms.push(r.reply_ms); f.rewrites += r.rewrites; f.checks += r.number_checks; }
const totLlmS = sum(Object.values(feat).map((f) => f.llm_s));
const features = Object.entries(feat).map(([k, f]) => ({ feature: k, steps: f.steps, llm_calls: f.llm_calls, calls_per_step: r1(f.llm_calls / f.steps, 2), prompt_tokens: f.prompt_tokens, completion_tokens: f.completion_tokens,
  gpu_share: r1((100 * f.llm_s) / totLlmS), embed_calls: f.embed_calls, reply_p50_s: r1(pct(f.reply_ms, 0.5) / 1000), reply_max_s: r1(pct(f.reply_ms, 1) / 1000), rewrites: f.rewrites, checks: f.checks }))
  .sort((a, b) => b.gpu_share - a.gpu_share);

// capacity: concurrent active users, in LLM calls and in output tokens of the Telegram mix the sweep measured
const mix = { calls: users.reduce((a, u) => a + profile[u].active_calls_per_s, 0) / users.length, comp: users.reduce((a, u) => a + profile[u].active_completion_tok_per_s, 0) / users.length,
  prompt: users.reduce((a, u) => a + profile[u].active_prompt_tok_per_s, 0) / users.length };
const edgeTok = EDGE_CALLS_PER_S * tgTokPerCall, planTok = PLAN_CALLS_PER_S * tgTokPerCall;
const conc = { by_calls: { edge: EDGE_CALLS_PER_S / mix.calls, plan: PLAN_CALLS_PER_S / mix.calls }, by_output_tokens: { edge: edgeTok / mix.comp, plan: planTok / mix.comp } };
const edgeN = Math.min(conc.by_calls.edge, conc.by_output_tokens.edge), planN = Math.min(conc.by_calls.plan, conc.by_output_tokens.plan);
const avgActive = sum(users.map((u) => profile[u].active_min_per_day)) / users.length, peakShare = perHour[peak].active / totalActive;
// concurrency at the peak hour = DAU × (active minutes per day × peak-hour share) / 60
const dauOf = (n) => n / ((avgActive * peakShare) / 60);
const out = { anchor: { edge_llm_calls_per_s: EDGE_CALLS_PER_S, plan_llm_calls_per_s: PLAN_CALLS_PER_S, telegram_completion_tokens_per_call: r1(tgTokPerCall), telegram_prompt_tokens_per_call: r1(tgPromptPerCall, 0),
    edge_completion_tok_per_s: r1(edgeTok, 0), plan_completion_tok_per_s: r1(planTok, 0) },
  mix_per_active_user: { llm_calls_per_s: r1(mix.calls, 4), completion_tok_per_s: r1(mix.comp, 2), prompt_tok_per_s: r1(mix.prompt, 1) },
  concurrent_users: { edge: r1(edgeN, 0), plan: r1(planN, 0), detail: Object.fromEntries(Object.entries(conc).map(([k, v]) => [k, { edge: r1(v.edge, 0), plan: r1(v.plan, 0) }])) },
  day: { avg_active_min: r1(avgActive, 0), peak_hour: `${String(peak % 24).padStart(2, "0")}:00`, peak_hour_share_of_active_time: r1(peakShare, 3), player_llm_calls: totalCalls,
    dau_at_plan: r1(dauOf(planN), -2), dau_at_edge: r1(dauOf(edgeN), -2), registered_at_plan: r1(dauOf(planN) / 0.3, -2) },
  per_hour: perHour.map((h, i) => ({ hour: i, ...h, active: r1(h.active, 0) })).filter((h) => h.calls || h.active),
  station: steps.filter((r) => r.user === "station").map((r) => ({ action: r.action, llm_calls: r.llm_calls, completion_tokens: r.completion_tokens, done_s: r1(r.done_ms / 1000), ok: r.ok, error: r.error })),
  features, profile };
for (const L of LOADS) { try { out[`load_${path.basename(L)}`] = JSON.parse(fs.readFileSync(path.join(L, "summary.json"), "utf8")); } catch {} }
fs.writeFileSync(path.join(RUN, "profile.json"), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ anchor: out.anchor, mix: out.mix_per_active_user, concurrent: out.concurrent_users, day: out.day }, null, 1));
for (const u of users) { const p = profile[u]; console.log(u, p.steps, "sessions", p.sessions, "active", p.active_min_per_day, "min · calls/day", p.llm_calls_per_day, "tok", p.prompt_tokens_per_day, "/", p.completion_tokens_per_day, "· loop", p.active_loop_s, "s · calls/s", r1(p.active_calls_per_s, 4), "· failed", p.failed.length, "skipped", p.skipped.length); }
for (const f of features) console.log(f.feature.padEnd(42), f.steps, f.llm_calls, f.gpu_share + "%", f.reply_p50_s, f.reply_max_s);
