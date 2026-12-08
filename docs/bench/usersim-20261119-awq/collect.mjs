// Collects the usersim load runs in one directory into a compact summary (same layout as the bf16 load_summary.json),
// plus GPU power in the 600 s window and the booking agent's funnel.
//   node collect.mjs <dir with load-N/ and load-N.power.csv>
import fs from "node:fs";
const dir = process.argv[2] || ".";
const runs = fs.readdirSync(dir).filter((d) => /^load-\d+$/.test(d) && fs.existsSync(`${dir}/${d}/summary.json`))
  .map((d) => [d, JSON.parse(fs.readFileSync(`${dir}/${d}/summary.json`, "utf8"))]).sort((a, b) => a[1].users - b[1].users);
const r3 = (x) => (x == null ? null : +(+x).toFixed(3));
const out = runs.map(([d, s]) => {
  const by = {};
  for (const [k, v] of Object.entries(s.by_action)) by[k] = [v.n, v.ok, v.busy, r3(v.reply_p50_s), r3(v.reply_p95_s), r3(v.done_p95_s)];
  let power = null;
  try { // xpu-smi dump, 1 s samples; skip the gateway start and the 120 s ramp, keep the 600 s window
    const rows = fs.readFileSync(`${dir}/${d}.power.csv`, "utf8").trim().split("\n").slice(1).map((l) => l.split(",").map((x) => x.trim()));
    const w = rows.slice(125, 725).map((r) => +r[2]).filter(Number.isFinite), clk = rows.slice(125, 725).map((r) => +r[7]).filter(Number.isFinite);
    const mean = (a) => +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
    power = { samples: w.length, mean_w: mean(w), max_w: Math.max(...w), at_limit_share: +(w.filter((x) => x >= 225).length / w.length).toFixed(2), clock_mhz_mean: mean(clk) };
  } catch {}
  // booking funnel from the step log: a pick needs a court offered; "is held until" means the agent held one
  // (the final Book it is never pressed); "couldn't finish" means it gave up on the booking site
  const picks = fs.readFileSync(`${dir}/${d}/steps.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.during && x.action === "tg_book_pick");
  const pv = (x) => x.reply_preview || "", pressed = picks.filter((x) => x.ok === true);
  const held = pressed.filter((x) => /is held until/.test(pv(x))).length, gaveUp = pressed.filter((x) => /couldn't finish/.test(pv(x))).length;
  return { users: s.users, actions: s.actions, failed: s.failed,
    interactive: { n: s.interactive.n, p50_s: r3(s.interactive.p50_s), p95_s: r3(s.interactive.p95_s), under_10s: s.interactive.under_10s },
    llm: Object.fromEntries(Object.entries(s.llm).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(2) : v])),
    booking: { picks: picks.length, no_court_offered: picks.filter((x) => x.ok === "skipped").length, pressed: pressed.length, held, gave_up: gaveUp, unfinished: pressed.length - held - gaveUp, held_share: picks.length ? +(held / picks.length).toFixed(2) : null }, power, by_action: by };
});
console.log(JSON.stringify(out));
