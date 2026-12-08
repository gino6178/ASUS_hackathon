// Numbers for the third round of fixes (reply latency: the number check, the citation fixer and the shorter "understand
// the message" answer; the booking agent reading two actions on one line; players taking an offered time), from
// usersim load runs. Same counting as ../usersim-20261119-fix2/collect_fix2.mjs, plus:
//   booking.alt: picks of an offered time after a taken court (usersim's tg_book_alt), and how they ended
//   booking.games_held: courts held from the first pick or the offered time, per first pick
//   replies: web chat and Telegram coach replies from the trace: first draft passed, id added by code, rewritten, fell back
//   understand: the "understand the message" call (output tokens, time)
//   booking.trace.llm_per_run, no_action_read
//   node collect_fix3.mjs <label>=<run dir> ...     e.g. fix4-1250=bench/usersim-fix4/load-1250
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
  const alts = steps.filter((x) => x.action === "tg_book_alt" && x.ok === true);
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
  const altHeld = alts.filter((x) => /is held until|for the court, /.test(pv(x))).length;
  booking.alt = { tapped: alts.length, held: altHeld, taken_again: alts.filter((x) => FAILED.taken.test(pv(x))).length, other_failure: alts.filter((x) => !/is held until|for the court, /.test(pv(x)) && !FAILED.taken.test(pv(x))).length };
  booking.games_held = held + altHeld; booking.games_held_share_of_picks = share(held + altHeld, picks.length);

  // 3. round-table turns from the gateway trace: passed first time, fixed by adding the missing fact id, fixed by the
  //    rewrite, or dropped (replaced by the coach's own fact)
  const log = fs.existsSync(`${dir}.log`) ? fs.readFileSync(`${dir}.log`, "utf8").split("\n")[0] : "";
  const data = log.match(/data (\S+)/)?.[1], tr = data && fs.existsSync(`${data}/data/trace.jsonl`) ? `${data}/data/trace.jsonl` : null;
  let rt = null;
  if (tr) {
    // booking runs where the site said the court had just been taken (another simulated player held it first)
    // court_taken_on_review: the agent saw the site's "no longer free" page (stopped there since this fix; before it,
    // clicked "Back to the timetable"); browser_actions_after_taken: clicks/typing after that page (0 expected now)
    const bk = { runs: 0, court_taken_on_review: 0, out_of_steps: 0, out_of_steps_after_taken: 0, browser_actions_after_taken: 0, alternatives_offered: 0, no_alternative: 0, timeouts: 0, llm_calls: 0, no_action_read: 0 };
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
      bk.llm_calls += st.filter((x) => x.type === "llm").length;
    }
    bk.llm_per_run = bk.runs ? +(bk.llm_calls / bk.runs).toFixed(1) : null;
    booking.trace = bk;
    // coach replies (web chat, Telegram) and the "understand the message" call
    const rp = { web: { replies: 0, first_ok: 0, id_added: 0, rewritten: 0, fell_back: 0 }, telegram: { replies: 0, first_ok: 0, id_added: 0, rewritten: 0, fell_back: 0 } };
    const len = { web: [], telegram: [] }; // output tokens of each first draft
    const und = { calls: 0, tokens: [], ms: [] };
    for (const line of fs.readFileSync(tr, "utf8").split("\n")) {
      if (!line.includes('"web chat"') && !line.includes('"telegram message"')) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      const ch = r.kind === "web chat" ? rp.web : r.kind === "telegram message" ? rp.telegram : null; if (!ch) continue;
      let cur = null;
      for (const x of r.steps || []) {
        if (x.type === "llm" && x.name === "understand the message") { und.calls++; if (x.tokens != null) und.tokens.push(x.tokens); und.ms.push(x.ms); }
        if (x.type === "llm" && /^write the reply/.test(x.name)) { cur = { first: null }; ch.replies++; if (x.tokens != null) len[ch === rp.web ? "web" : "telegram"].push(x.tokens); }
        if (!cur) continue;
        if (x.name === "verify every number" && cur.first == null) { cur.first = !!x.ok; if (x.ok) ch.first_ok++; }
        if (x.name === "add the missing fact id" && x.ok && !cur.re) ch.id_added++;
        if (x.type === "llm" && /^rewrite the reply/.test(x.name)) { cur.re = true; ch.rewritten++; }
        if (x.name === "fall back to a measured fact") ch.fell_back++;
      }
    }
    for (const [k, c] of Object.entries(rp)) Object.assign(c, { reply_tokens_mean: len[k].length ? +(len[k].reduce((a, b) => a + b, 0) / len[k].length).toFixed(1) : null, reply_tokens_p95: pct(len[k], 0.95), first_ok_share: share(c.first_ok, c.replies), id_added_share: share(c.id_added, c.replies), rewritten_share: share(c.rewritten, c.replies), fell_back_share: share(c.fell_back, c.replies) });
    booking.replies = rp;
    booking.understand = { calls: und.calls, tokens_mean: und.tokens.length ? +(und.tokens.reduce((a, b) => a + b, 0) / und.tokens.length).toFixed(1) : null, ms_p50: pct(und.ms, 0.5), ms_p95: pct(und.ms, 0.95) };
    const t = { meetings: 0, turns: 0, first_ok: 0, fixed_by_cite: 0, rewritten: 0, rewrite_ok: 0, dropped: 0, ruling_ok: 0, rulings: 0 };
    for (const line of fs.readFileSync(tr, "utf8").split("\n")) {
      if (!line.includes('"round table"')) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.kind !== "round table") continue;
      t.meetings++;
      // one open turn per coach: since the third round the opening and the four priorities run at the same time, so
      // their steps interleave in the trace; a coach's next "verify every number" belongs to the same turn only
      // while that turn is waiting for its rewrite
      const cur = new Map();
      const close = (c) => { const k = cur.get(c); if (!k) return; t.turns++; if (k.first) t.first_ok++; else if (k.cite1) t.fixed_by_cite++; else { if (k.re != null) t.rewritten++; if (k.re || k.cite2) t.rewrite_ok++; else t.dropped++; } cur.delete(c); };
      for (const x of r.steps || []) {
        if (x.name === "verify the ruling") { for (const c of [...cur.keys()]) close(c); t.rulings++; if (x.ok) t.ruling_ok++; continue; }
        const k = cur.get(x.coach);
        if (x.name === "add the missing fact id" && k) { if (k.re == null) k.cite1 = x.ok; else k.cite2 = x.ok; continue; }
        if (x.name !== "verify every number") continue;
        if (k && !k.first && !k.cite1 && k.re == null) { k.re = !!x.ok; continue; }
        close(x.coach); cur.set(x.coach, { first: !!x.ok });
      }
      for (const c of [...cur.keys()]) close(c);
    }
    rt = { ...t, retried_share: share(t.turns - t.first_ok, t.turns), dropped_share: share(t.dropped, t.turns), fixed_by_cite_share: share(t.fixed_by_cite, t.turns), rewrite_share: share(t.rewritten, t.turns) };
  }
  const b = s.by_action;
  return { users: s.users, actions: s.actions, failed: s.failed, interactive_p95_s: r3(s.interactive.p95_s), under_10s: s.interactive.under_10s,
    web_chat_p95_s: r3(b.web_chat?.reply_p95_s), telegram_text_p95_s: r3(b.tg_text?.reply_p95_s), roundtable_p50_s: r3(b.web_roundtable?.reply_p50_s), roundtable_p95_s: r3(b.web_roundtable?.reply_p95_s),
    llm: s.llm, book_pick: b.tg_book_pick ?? null, replies: booking.replies ?? null, understand: booking.understand ?? null, booking: { ...booking, replies: undefined, understand: undefined }, round_table: rt };
}

const out = {};
for (const a of process.argv.slice(2)) { const [k, d] = a.split("="); out[k] = run(d); }
console.log(JSON.stringify(out, null, 1));
