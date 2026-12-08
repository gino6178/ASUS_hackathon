// Numbers for the second booking fix (a court taken by someone else -> the nearest free times; the Telegram tap
// answered at once), from usersim load runs. Same layout and counting as ../usersim-20261119-fix/collect_fix.mjs, plus:
// told_taken (the player was told the court was taken), alternatives offered with it, the share of told failures that
// were "taken", and how fast the bot answered the court-pick tap (ack_ms; recorded by usersim from this round on).
//   node collect_fix2.mjs <label>=<run dir> ...     e.g. after-1250=bench/usersim-fix3/load-1250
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
  const FAILED = { taken: /was taken by someone else/, timeout: /booking site stopped responding/, busy: /couldn't start your booking/, steps: /couldn't get through .* booking site/, error: /Something went wrong on/, old: /couldn't finish the booking/ };
  const told = pressed.filter((x) => !/is held until|for the court, /.test(pv(x)) && Object.values(FAILED).some((re) => re.test(pv(x))));
  const kind = (re) => told.filter((x) => re.test(pv(x))).length;
  const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const acks = pressed.map((x) => x.ack_ms).filter((v) => v != null), dones = pressed.map((x) => x.done_ms).filter((v) => v != null);
  const booking = {
    requests: asks.length, routed_to_booking: routed, filed_as_calendar: filed, routed_share: share(routed, asks.length),
    picks: picks.length, no_court_offered: picks.filter((x) => x.ok === "skipped").length, pressed: pressed.length,
    held, held_share_of_picks: share(held, picks.length), held_share_of_pressed: share(held, pressed.length),
    failed_and_told: told.length, told_taken: kind(FAILED.taken), told_timeout: kind(FAILED.timeout), told_busy: kind(FAILED.busy), told_out_of_steps: kind(FAILED.steps),
    told_error: kind(FAILED.error), told_before_fix: kind(FAILED.old), taken_share_of_told: share(kind(FAILED.taken), told.length),
    queued_notice: pressed.filter((x) => /yours starts as soon as one finishes/.test(pv(x))).length,
    silent: pressed.length - held - told.length, unanswered_600s: picks.filter((x) => x.ok === false).length,
    // the court-pick tap: when the bot answered it, and when the booking result had been sent
    tap_answered_ms: acks.length ? { n: acks.length, p50: pct(acks, 0.5), p95: pct(acks, 0.95), max: Math.max(...acks), over_1s: acks.filter((v) => v > 1000).length } : null,
    result_ms: dones.length ? { p50: pct(dones, 0.5), p95: pct(dones, 0.95), max: Math.max(...dones) } : null,
  };

  // 3. round-table turns from the gateway trace: passed first time, fixed by adding the missing fact id, fixed by the
  //    rewrite, or dropped (replaced by the coach's own fact)
  const log = fs.existsSync(`${dir}.log`) ? fs.readFileSync(`${dir}.log`, "utf8").split("\n")[0] : "";
  const data = log.match(/data (\S+)/)?.[1], tr = data && fs.existsSync(`${data}/data/trace.jsonl`) ? `${data}/data/trace.jsonl` : null;
  let rt = null;
  if (tr) {
    // booking runs where the site said the court had just been taken (another simulated player held it first)
    // court_taken_on_review: the agent saw the site's "no longer free" page (stopped there since this fix; before it,
    // clicked "Back to the timetable"); browser_actions_after_taken: clicks/typing after that page (0 expected now)
    const bk = { runs: 0, court_taken_on_review: 0, out_of_steps: 0, out_of_steps_after_taken: 0, browser_actions_after_taken: 0, alternatives_offered: 0, no_alternative: 0, timeouts: 0 };
    for (const line of fs.readFileSync(tr, "utf8").split("\n")) {
      if (!line.includes("the player picked a venue and time")) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const st = r.steps || [], names = st.map((x) => x.name);
      const at = names.findIndex((n) => /Back to the timetable|the site says the court is no longer free/.test(n)), taken = at >= 0;
      const out = names.some((n) => /out of steps/.test(n)) || st.some((x) => x.name === "hold the court" && x.court === "not reached" && /steps/.test(x.reason ?? ""));
      bk.runs++; if (taken) bk.court_taken_on_review++; if (out) bk.out_of_steps++; if (out && taken) bk.out_of_steps_after_taken++;
      if (taken) bk.browser_actions_after_taken += names.slice(at + 1).filter((n) => /^browser: (click|type|select)/.test(n)).length;
      const alt = st.find((x) => x.name === "find the nearest free times"); if (alt) { if (alt.offered && alt.offered !== "none") bk.alternatives_offered++; else bk.no_alternative++; }
      if (names.includes("browser: stopped (timeout)")) bk.timeouts++;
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
    llm: s.llm, book_pick: b.tg_book_pick ?? null, booking, round_table: rt };
}

const out = {};
for (const a of process.argv.slice(2)) { const [k, d] = a.split("="); out[k] = run(d); }
console.log(JSON.stringify(out, null, 1));
