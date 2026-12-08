// Before/after numbers for the booking and round-table fixes, from usersim load runs (same layout as ../usersim-20261119-awq).
//   node collect_fix.mjs <label>=<run dir> ...     e.g. before-680=bench/usersim-awq/load-680 after-680=bench/usersim-fix/load-680
// Reads each run's steps.jsonl and summary.json, and the gateway trace named on the first line of <run dir>.log.
import fs from "node:fs";

// the game requests in the five user days: a Telegram message followed by picking a court
const BOOKING_TEXTS = new Set([
  "週六晚上 doubles with Amy and Ben, 8點到10點, 幫我找場地",
  "週六晚上想約 Amy 和 Ben 打雙打，輕鬆一點就好，不要衝刺也不要跳高，可以幫我找場地嗎？",
  "週六晚上想跟隊上朋友打雙打 Amy Ben Chris 應該可以 幫我找場地 七點到九點",
  "週六晚上8點左右 想打雙打 找 Amy 跟 Ben 附近有場地嗎",
  "週六晚上想打雙打 找Amy同Ben 兩個鐘 場地幫我揾一下",
]);
const r3 = (x) => (x == null ? null : +(+x).toFixed(3));
const share = (a, b) => (b ? +(a / b).toFixed(3) : null);

function run(dir) {
  const s = JSON.parse(fs.readFileSync(`${dir}/summary.json`, "utf8"));
  const steps = fs.readFileSync(`${dir}/steps.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.during);
  const pv = (x) => x.reply_preview || "";

  // 1. did the game request reach the booking agent?
  const asks = steps.filter((x) => x.action === "tg_text" && BOOKING_TEXTS.has(x.input));
  const routed = asks.filter((x) => /sports centres|Nothing was free|No sports centre has a free court/.test(pv(x))).length;
  const filed = asks.filter((x) => /^In your calendar/.test(pv(x))).length;

  // 2. how each court pick ended
  const picks = steps.filter((x) => x.action === "tg_book_pick"), pressed = picks.filter((x) => x.ok === true);
  const held = pressed.filter((x) => /is held until|for the court, /.test(pv(x))).length;
  // the step log keeps the first 120 characters of each message, so a failure is recognised by its opening words
  const FAILED = { timeout: /booking site stopped responding/, busy: /couldn't start your booking/, steps: /couldn't get through .* booking site/, error: /Something went wrong on/, old: /couldn't finish the booking/ };
  const told = pressed.filter((x) => !/is held until|for the court, /.test(pv(x)) && Object.values(FAILED).some((re) => re.test(pv(x))));
  const kind = (re) => told.filter((x) => re.test(pv(x))).length;
  const booking = {
    requests: asks.length, routed_to_booking: routed, filed_as_calendar: filed, routed_share: share(routed, asks.length),
    picks: picks.length, no_court_offered: picks.filter((x) => x.ok === "skipped").length, pressed: pressed.length,
    held, held_share_of_picks: share(held, picks.length), held_share_of_pressed: share(held, pressed.length),
    failed_and_told: told.length, told_timeout: kind(FAILED.timeout), told_busy: kind(FAILED.busy), told_out_of_steps: kind(FAILED.steps),
    told_error: kind(FAILED.error), told_before_fix: kind(FAILED.old),
    queued_notice: pressed.filter((x) => /yours starts as soon as one finishes/.test(pv(x))).length,
    silent: pressed.length - held - told.length, unanswered_600s: picks.filter((x) => x.ok === false).length,
  };

  // 3. round-table turns from the gateway trace: passed first time, fixed by adding the missing fact id, fixed by the
  //    rewrite, or dropped (replaced by the coach's own fact)
  const log = fs.existsSync(`${dir}.log`) ? fs.readFileSync(`${dir}.log`, "utf8").split("\n")[0] : "";
  const data = log.match(/data (\S+)/)?.[1], tr = data && fs.existsSync(`${data}/data/trace.jsonl`) ? `${data}/data/trace.jsonl` : null;
  let rt = null;
  if (tr) {
    // booking runs where the site said the court had just been taken (another simulated player held it first)
    const bk = { runs: 0, court_taken_on_review: 0, out_of_steps: 0, out_of_steps_after_taken: 0 };
    for (const line of fs.readFileSync(tr, "utf8").split("\n")) {
      if (!line.includes("the player picked a venue and time")) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const names = (r.steps || []).map((x) => x.name), taken = names.some((n) => /Back to the timetable/.test(n));
      const out = names.some((n) => /out of steps/.test(n)) || (r.steps || []).some((x) => x.name === "hold the court" && x.court === "not reached" && /steps/.test(x.reason ?? ""));
      bk.runs++; if (taken) bk.court_taken_on_review++; if (out) bk.out_of_steps++; if (out && taken) bk.out_of_steps_after_taken++;
    }
    booking.trace = bk;
    const t = { meetings: 0, turns: 0, first_ok: 0, fixed_by_cite: 0, rewritten: 0, rewrite_ok: 0, dropped: 0, ruling_ok: 0, rulings: 0 };
    for (const line of fs.readFileSync(tr, "utf8").split("\n")) {
      if (!line.includes('"round table"')) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.kind !== "round table") continue;
      t.meetings++;
      let cur = null;
      const close = () => { if (!cur) return; t.turns++; if (cur.first) t.first_ok++; else if (cur.cite1) t.fixed_by_cite++; else { if (cur.re != null) t.rewritten++; if (cur.re || cur.cite2) t.rewrite_ok++; else t.dropped++; } cur = null; };
      for (const x of r.steps || []) {
        if (x.name === "verify the ruling") { close(); t.rulings++; if (x.ok) t.ruling_ok++; continue; }
        if (x.name === "add the missing fact id" && cur) { if (cur.re == null) cur.cite1 = x.ok; else cur.cite2 = x.ok; continue; }
        if (x.name !== "verify every number") continue;
        const waiting = cur && !cur.first && !cur.cite1 && cur.re == null && cur.coach === x.coach;
        if (waiting) { cur.re = !!x.ok; continue; }
        close(); cur = { coach: x.coach, first: !!x.ok };
      }
      close();
    }
    rt = { ...t, retried_share: share(t.turns - t.first_ok, t.turns), dropped_share: share(t.dropped, t.turns), fixed_by_cite_share: share(t.fixed_by_cite, t.turns), rewrite_share: share(t.rewritten, t.turns) };
  }
  const b = s.by_action;
  return { users: s.users, actions: s.actions, failed: s.failed, interactive_p95_s: r3(s.interactive.p95_s), under_10s: s.interactive.under_10s,
    web_chat_p95_s: r3(b.web_chat?.reply_p95_s), telegram_text_p95_s: r3(b.tg_text?.reply_p95_s), roundtable_p50_s: r3(b.web_roundtable?.reply_p50_s), roundtable_p95_s: r3(b.web_roundtable?.reply_p95_s),
    llm_calls_per_s: s.llm.calls_per_s, booking, round_table: rt };
}

const out = {};
for (const a of process.argv.slice(2)) { const [k, d] = a.split("="); out[k] = run(d); }
console.log(JSON.stringify(out, null, 1));
