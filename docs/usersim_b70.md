# How many people can use ShuttleCoach at once on one B70: measured with realistic user days

Measured on 19 Nov 2026 on the organizer's Intel Arc Pro B70 instance, under vLLM 0.26 (XPU) with `--scheduling-policy priority`, embeddings on GPU 1. The first runs used **Qwen3-8B in bf16**, the model the instance was serving. The instance was then restarted with the repository's default, **AWQ INT4 weights + FP8 KV cache** ([inference_opt_b70.md](inference_opt_b70.md)), and the load runs were repeated: see [bf16 vs AWQ INT4 + FP8 KV cache](#bf16-vs-awq-int4--fp8-kv-cache). The sections in between describe the bf16 runs.

[capacity_b70.md](capacity_b70.md) sized the card with a synthetic stream: Poisson arrivals of short English questions through Telegram. This study replaces the synthetic stream with what five realistic users actually do over a day, across every feature, and measures how many such users the card carries at the same time.

**Data**

- [`docs/bench/usersim-20261119/scripts/`](bench/usersim-20261119/scripts): the five user days (226 steps including the station's own jobs).
- [`docs/bench/usersim-20261119/replay/steps.jsonl`](bench/usersim-20261119/replay/steps.jsonl): one line per step: time, user, feature, endpoint, LLM calls (live and background lane), prompt and output tokens, embedding calls, latency, number checks and rewrites, failures.
- [`docs/bench/usersim-20261119/replay/profile.json`](bench/usersim-20261119/replay/profile.json): the load profiles derived from it.
- [`docs/bench/usersim-20261119/load_summary.json`](bench/usersim-20261119/load_summary.json): the four bf16 load runs.
- [`docs/bench/usersim-20261119-awq/load_summary.json`](bench/usersim-20261119-awq/load_summary.json): the five AWQ INT4 + FP8 KV load runs, with the vLLM settings, KV cache size, GPU power, the booking funnel for both models, and number-check rates for both. [`sweep.sh`](bench/usersim-20261119-awq/sweep.sh) ran them; [`collect.mjs`](bench/usersim-20261119-awq/collect.mjs) summarised them.
- [`docs/bench/usersim-20261119-fix/before_after.json`](bench/usersim-20261119-fix/before_after.json): before and after the booking and round-table fixes, at 680 and 1,400 users, with the test results.
- [`docs/bench/usersim-20261119-fix2/results.json`](bench/usersim-20261119-fix2/results.json): the second booking fix (court taken, Telegram tap) at 1,000, 1,100, 1,250 and 1,400 users, with the test results.
- [`docs/bench/usersim-20261120-fix3/results.json`](bench/usersim-20261120-fix3/results.json): the third round (reply latency, booking dates, players taking an offered time): the final code at 1,250 (twice) and 1,400 users, every intermediate version, the test results and GPU power. [`sweep.sh`](bench/usersim-20261120-fix3/sweep.sh) ran them; [`collect_fix3.mjs`](bench/usersim-20261120-fix3/collect_fix3.mjs) summarised them.
- Reproduce: `node server/usersim.mjs '{"mode":"replay",...}'`, then `node server/usersim_report.mjs <replay dir> <scripts dir>`, then `node server/usersim.mjs '{"mode":"load","users":N}'`.

## Answer

**With AWQ INT4 + FP8 KV cache (what `server/b70.sh` now starts): about 1,400 people at the same moment**, every interactive reply p95 ≤ 8.3 s. Web chat crosses 10 s at about 1,550. That is about 5,600 heavy daily active users, or about 18,500 registered users, twice the bf16 figure below. Details in [bf16 vs AWQ INT4 + FP8 KV cache](#bf16-vs-awq-int4--fp8-kv-cache).

**Now, after the third round of fixes: 1,250 people at the same moment, measured twice** (web chat p95 8.8 and 8.9 s, Telegram 8.1 and 7.1 s), with no request failed and no booking failure left unexplained. **1,400 also passed once, at the edge** (web chat 9.9 s). 1,250 is about **5,000 heavy daily active users, or about 16,700 registered users**; 1,400 is about 5,600 and 18,700. The changes cut the work per reply rather than the features: see [Third round](#third-round-reply-latency-booking-dates-and-offered-times). The coach replies are a little shorter than before (2 or 3 sentences instead of 2 to 4).

**After the booking and round-table fixes (second round): about 1,100 people at the same moment, measured** (web chat p95 9.4 s, Telegram 9.9 s; at 1,250 they were 10.7 and 10.9 s). Every game request now reaches the booking agent, and those bookings add model load. That is about 4,400 heavy daily active users, or about 14,700 registered users. The earlier estimate of 1,250–1,300 (interpolated) did not hold. Details in [Fixes: booking agent and round table](#fixes-booking-agent-and-round-table) and [Second booking fix](#second-booking-fix-court-taken-and-the-telegram-tap).

bf16, as first measured:

| Users using the app at the same moment | Reply p95, all interactive replies¹ | Web chat p95 | Telegram message p95 | LLM calls/s | Failed |
|---:|---:|---:|---:|---:|---:|
| 450 | 7.2 s (99.4% under 10 s) | 9.0 s | 7.3 s | 5.0 | 0 of 2,661 |
| **680** | **8.0 s (98.7%)** | **9.3 s** | 8.7 s | 7.3 | 0 of 4,031 |
| 900 | 8.9 s (97.4%) | 11.6 s | 9.1 s | 9.0 | 0 of 5,241 |
| 1,150 | 10.9 s (93.8%) | 14.6 s | 10.9 s | 11.5 | 0 of 6,705 |

¹ Telegram messages and commands and web coach chat: the moments a person waits for an answer. Round tables, research, reflection and the booking agent run longer and are listed separately below.

- **About 680 people can use ShuttleCoach at the same moment** with every interactive reply inside the 10 s target. Web chat is the first to cross 10 s, at about 750 users (interpolated). Telegram crosses it at about 1,000.
- No request failed or timed out in any run, even at 1,150 users. Past the edge, replies get slower; nothing breaks. **The booking agent is the exception, and "Failed: 0" hides it.** A court pick that ended with "I couldn't finish the booking", or with no message at all, still counted as answered. Only 4–13% of booking attempts actually held a court; see [The booking agent](#the-booking-agent).
- The limit is the same as in the synthetic test: about **9 LLM calls per second** (9.0 at 900 users here, 9.4 at the synthetic edge). What differs is how many calls each person makes.

| | Planning (680 at once) | Edge (900 at once, web chat past 10 s) |
|---|---:|---:|
| Daily active users like these five² | ~2,700 | ~3,600 |
| Registered users (DAU/MAU 30%) | ~9,000 | ~12,000 |

² These five are heavy users: 94 active minutes a day each, 16% of it in the busiest hour (07:00). At that hour the average number of users online is DAU × 94 min × 0.16 / 60 = 0.25 × DAU. See [Comparison with the synthetic test](#comparison-with-the-synthetic-test) for lighter users.

## bf16 vs AWQ INT4 + FP8 KV cache

The same instance was restarted with `server/b70.sh` as committed: `Qwen/Qwen3-8B-AWQ`, `--dtype float16 --kv-cache-dtype fp8`, everything else unchanged (`--max-model-len 16384 --gpu-memory-utilization 0.85 --enforce-eager --block-size 64`, thinking off, `--scheduling-policy priority`). vLLM confirmed the settings at startup:

| | bf16 | AWQ INT4 + FP8 KV |
|---|---:|---:|
| Weights in GPU memory | 15.27 GiB | 5.71 GiB |
| KV cache | 9.82 GiB, 71,488 tokens | 19.18 GiB, **279,360 tokens** |
| 16k-token requests that fit at once | 4.4 | 17.1 |

**Health check before the load runs**:

- Coach chat through the production gateway replied in 1.8 and 2.3 s, and every number passed the check (2–3 per reply, none bad).
- A 20-user smoke run through the mock Telegram had 0 failures: free text, commands and location were all answered, interactive p95 was 2.9 s, and 5 number checks had 0 failures.

The load runs then repeated the bf16 ones exactly: the same five user days, the same `server/usersim.mjs`, a 2-minute ramp, a 10-minute window and priority scheduling. Points were added from 1,150 users until a p95 went past 10 s.

**Reply times (p95, bf16 → AWQ)**

| Users at once | All interactive replies | Web chat | Telegram message | Round table |
|---:|---:|---:|---:|---:|
| 680 | 8.0 → **4.1 s** (100% under 10 s) | 9.3 → 4.7 s | 8.7 → 4.8 s | 26.0 → 15.0 s |
| 900 | 8.9 → 4.1 s (100%) | 11.6 → 4.4 s | 9.1 → 4.7 s | 29.9 → 17.7 s |
| 1,150 | 10.9 → 6.1 s (99.5%) | 14.6 → 7.0 s | 10.9 → 7.3 s | 35.5 → 22.6 s |
| **1,400** | – → **7.0 s (99.2%)** | – → **8.3 s** | – → 8.1 s | – → 26.6 s |
| 1,700 | – → 9.3 s (96.5%) | – → **11.6 s** | – → 10.8 s | – → 37.8 s |

**Throughput and power**

| Users at once | LLM calls/s | LLM call p95 | Output tok/s | Prompt tok/s | GPU power (AWQ) | Failed |
|---:|---:|---:|---:|---:|---:|---:|
| 680 | 7.3 → 8.3 | 5.2 → 2.6 s | 442 → 502 | 4,751 → 5,299 | 229 W, at the 230 W limit 78% of the time, 2,525 MHz | 0 → 0 |
| 900 | 9.0 → 9.4 | 5.9 → 2.7 s | 545 → 591 | 5,945 → 5,894 | 230 W, 80%, 2,528 MHz | 0 → 3³ |
| 1,150 | 11.5 → 12.9 | 7.2 → 3.8 s | 702 → 795 | 7,639 → 8,262 | 230 W, 81%, 2,384 MHz | 0 → 0 |
| 1,400 | – → 15.5 | – → 4.3 s | – → 954 | – → 9,768 | 230 W, 82%, 2,267 MHz | – → 0 |
| 1,700 | – → 18.2 | – → 5.9 s | – → 1,114 | – → 11,471 | 230 W, 86%, 2,179 MHz | – → 0 |

³ Three booking picks got no answer within 600 s: the shared headless Chrome stalled (see below), not the model.

- **The new limit is about 1,400 users at once, measured**, with every interactive reply p95 at or under 8.3 s. Web chat is again the first to cross 10 s, at about 1,550 (interpolated between 1,400 and 1,700). Telegram crosses at about 1,600. That is **2.1× bf16** (680 → 1,400; 750 → 1,550 at the web chat edge).
- **The card now tops out at about 16–17 LLM calls per second of this mix**, up from about 9. Each call is also faster: its p95 at 680 users halved (5.2 → 2.6 s).
- **At the same number of users, AWQ does slightly more work** (8.3 vs 7.3 calls/s at 680). Replies come back sooner, so users move on sooner, and more Lab runs finish within the window: research p95 179 → 116 s and reflection 85 → 57 s at 680.
- **Power is the same and the card is still power-limited.** Under AWQ it averaged 229–230 W and sat at the 230 W limit 78–86% of the time. The clock fell from 2,525 to 2,180 MHz as the load grew. GPU power was not logged during the bf16 usersim runs, but every loaded bf16 run in [capacity_b70.md](capacity_b70.md) also sat at the 230 W limit. So the gain is work per watt: at the planning point the card serves about 6.1 users per W (1,400 / 230 W) against 3.0 (680 / 230 W), and about 4.1 vs 1.9 output tokens per joule.

| | bf16 | AWQ INT4 + FP8 KV |
|---|---:|---:|
| Users at once, planning point (every interactive p95 ≤ 10 s, measured) | 680 | **1,400** |
| Users at once where web chat crosses 10 s (interpolated) | ~750 | ~1,550 |
| Daily active users like these five, planning point (concurrent / 0.25) | ~2,700 | **~5,600** |
| Registered users at DAU/MAU 30% | ~9,000 | **~18,500** |
| At the measured edge (bf16 900, AWQ 1,700: web chat past 10 s): DAU / registered | ~3,600 / ~12,000 | ~6,700 / ~22,500 |

### The booking agent

The load tables count a booking pick as "ok" when a court was offered and the player pressed it. That is not a booking. Every pick, with how it actually ended:

| Users | Model | Picks | Court offered and pressed (ok / n) | No court offered⁴ | **Held a court** | Gave up on the site | Stopped with no message⁵ |
|---:|---|---:|---:|---:|---:|---:|---:|
| 450 | bf16 | 53 | 17 / 53 | 36 | **7 (13%)** | 3 | 7 |
| 680 | bf16 | 85 | 31 / 85 | 54 | **8 (9%)** | 14 | 9 |
| 680 | AWQ | 90 | 35 / 90 | 55 | **10 (11%)** | 18 | 7 |
| 900 | bf16 | 127 | 52 / 127 | 75 | **9 (7%)** | 7 | 36 |
| 900 | AWQ | 114 | 39 / 114 | 72 | **2 (2%)** | 5 | 32 (+3 unanswered after 600 s) |
| 1,150 | bf16 | 160 | 63 / 160 | 97 | **7 (4%)** | 5 | 51 |
| 1,150 | AWQ | 157 | 52 / 157 | 105 | **12 (8%)** | 12 | 28 |
| 1,400 | AWQ | 176 | 61 / 176 | 115 | **10 (6%)** | 9 | 42 |
| 1,700 | AWQ | 230 | 86 / 230 | 144 | **9 (4%)** | 8 | 69 |

⁴ The game request before the pick had been filed as a calendar entry ("In your calendar: … doubles"), so the booking agent never ran. This was true of all 54 at 680 users on bf16, the same misrouting the replay found. It happens to 59–68% of picks on both models.

⁵ The agent had chosen its next action (the LLM step took about 1 s), but the browser action never completed. The run ended about 180 s later, puppeteer's default protocol timeout, and the player got no message. Every booking runs in one shared headless Chrome, and held pages stay open until the friends answer. This grows with load on both models, while the GPU was mostly idle during the drain after each run. The bottleneck is the browser, not the model.

**What this means: switching the model does not fix the booking agent.** It holds a court for only 2–13% of attempts on either model. Two fixes are needed, both outside the model: route "幫我找場地 / 約打球" to the booking agent instead of the calendar, and give each booking its own browser context with a timeout and an error message (or cap concurrent bookings). Both are done now; see [Fixes](#fixes-booking-agent-and-round-table).

### Number check

From the gateway trace of each run. "First draft failed" means the reply's first draft had a number not in the fact it cited. "Fell back" means the reply was replaced by a measured fact after the rewrite also failed.

| | Web chat: first draft failed / fell back | Telegram: first draft failed / fell back | Round table: coach turns dropped⁶ |
|---|---:|---:|---:|
| bf16, 680 users | 24.0% / 13.3% | 12.4% / 8.2% | 8.3% |
| AWQ, 680 users | 16.9% / 11.8% | 13.3% / 8.2% | **24.9%** |
| bf16, 1,150 users | 30.6% / 15.9% | 12.7% / 9.0% | 9.1% |
| AWQ, 1,150 users | 17.7% / 10.5% | 17.3% / 12.3% | **24.8%** |

⁶ A round-table turn that fails the check is retried once; if it fails again, that coach's line is left out of the meeting. The head coach's final ruling passed every time on both models (all 151–267 meetings).

- Coach replies in web chat are no worse on AWQ, in fact slightly better. Telegram is the same at 680 users and a few points worse at 1,150.
- **The round table is worse on AWQ:** 39% of coach turns fail the first check (bf16: 8.5%), and a quarter are dropped. The failures are mostly a number with no fact id cited ("15 (no fact cited)"): the quantized model drops the `[F#]` citation more often in the short turns. A stricter round-table prompt, or a rewrite step like the one coach replies already have, is the place to fix it. Until then a meeting on AWQ keeps about 5 of its 7 coach turns (bf16: about 6.4). Fixed since; see [Fixes](#fixes-booking-agent-and-round-table): 0 turns dropped.

## Fixes: booking agent and round table

After the AWQ runs, both problems above were fixed in the gateway, deployed to the B70 (the production gateway was restarted on the new code) and measured again with the same five user days at 680 and 1,400 users. Data: [`docs/bench/usersim-20261119-fix/before_after.json`](bench/usersim-20261119-fix/before_after.json), collected by [`collect_fix.mjs`](bench/usersim-20261119-fix/collect_fix.mjs).

**What changed**

| File | Change |
|---|---|
| `agent/src/life.js` | A court request ("幫我找場地", "有場地嗎", "find us a court") always goes to the booking agent, even when phrased as a question. Wanting a game with someone ("想約/想跟 … 打雙打", "doubles with Amy") does too, unless it is a question about playing ("晚上還能打雙打嗎"). The model's filing prompt gained a `play` intent, taken only when the message names a game or a court. A calendar entry for a session the player already has ("週三 19:00 球隊練習") stays a calendar entry. Also: a weekday named in the message wins over the model's date (see Tests). |
| `agent/src/browser.js` | Every booking gets its own browser context; at most 4 run at once (`BOOKING_MAX`) and the rest queue, with a message telling the player where they stand. Each browser action has a 20 s limit and the whole booking 150 s (`BOOKING_STEP_MS`, `BOOKING_TOTAL_MS`); the protocol timeout dropped from puppeteer's 180 s default. A booking that waits over 120 s for a slot gives up. Review pages kept open for the final confirm are capped at 24. |
| `agent/src/booking.js` | Every failure sends the player a message: what happened (the site stopped responding, too many bookings at once, it ran out of steps, an error) and what to do next ("Nothing is held or paid. Tap the same option to try again in a minute, or pick another."). An expired hold also closes its page. "Book it" is still only pressed on the player's tap. |
| `agent/src/llm.js` | A third lane, `booking` (vLLM priority 5): the booking agent's model calls go behind live replies (0) and ahead of the station's background work (10). |
| `agent/src/roundtable.js` | The coach prompt now says the fact id goes right after every number and that a number without one is rejected. A number with no fact id that appears in exactly one of the coach's own facts gets that id added by code. Otherwise the turn is rewritten once with what was wrong (missing id, number not in the cited fact, match figure as a drill count); only if the rewrite fails too is the turn replaced by the coach's own fact. The head coach's ruling check is unchanged. |
| `agent/test/intent.mjs`, `roundtable.mjs`, `browser.mjs` | New tests, below. |

The round table already had one retry before this change, with a generic instruction ("say it again using only numbers from the facts"); on AWQ only 36% of those retries passed.

**Tests** (on the B70, final code)

| Test | Result |
|---|---|
| `test/intent.mjs` (new): the 5 game requests from the user days, including the 3 that were filed as calendar entries, plus 4 more; 7 calendar entries; 7 questions and remarks about playing. Rules alone and with the local model | 46 passed (reported as 47 at first: that count included the "ALL PASSED" line) |
| `test/roundtable.mjs` (new, fake model): missing id added without an extra call; a wrong number rewritten once; a turn failing twice dropped; the rewrite says what was wrong | 11 passed |
| `test/browser.mjs` (new, real Chrome): a site that never answers stops in about 3 s with a step limit of 3 s; bookings over the cap queue and are told; a long wait gives up as busy; 16 steps end the run; no page left open; model calls at priority 5 | 8 passed |
| `test/e2e.mjs` (existing) | 20 passed. It failed on the original code under AWQ: "club training on Wednesday" was filed on Monday. `life.js` now moves an entry to the weekday the player named. |
| `test/booking.mjs` (existing): request, pick, court held on the site, friends invited, confirm, booked | all passed |

**Before and after** (AWQ INT4 + FP8 KV; "after" is the final code)

| | 680 before | 680 after | 1,400 before | 1,400 after |
|---|---:|---:|---:|---:|
| Game requests that reached the booking agent | 33 of 83 (40%) | **89 of 89 (100%)** | 63 of 171 (37%) | **182 of 182 (100%)** |
| Court picks that held a court | 10 of 90 (11%) | **27 of 102 (26%)** | 10 of 176 (6%) | **36 of 188 (19%)** |
| Failed picks where the player was told what happened | 18 of 25 | **75 of 75** | 9 of 51 | **152 of 152** |
| … of which: site stopped responding (timeout) / too many bookings / out of steps | – | 0 / 0 / 75 | – | 0 / 27 / 125 |
| Picks with no message at all | 7 | **0** | 42 | **0** |
| Round-table coach turns rewritten | 39% | 0% | 38% | 0% |
| Round-table coach turns dropped | 24.9% | **0%** | 24.4% | **0%** |
| Head coach ruling verified | 168 of 168 | 159 of 159 | 330 of 330 | 305 of 305 |
| Round table p50 / p95 | 12.0 / 15.0 s | 11.7 / 15.9 s | 19.8 / 26.6 s | 20.5 / 25.4 s |
| All interactive replies p95 | 4.1 s | 5.7 s | 7.0 s | 9.7 s (95.9% under 10 s) |
| Web chat p95 | 4.7 s | 6.9 s | 8.3 s | **10.7 s** |
| Telegram message p95 | 4.8 s | 6.7 s | 8.1 s | **10.9 s** |
| LLM calls/s | 8.3 | 9.3 | 15.5 | 16.4 |
| Failed requests | 0 | 0 | 0 | 0 |

- **Routing: fixed.** Every game request reached the booking agent, and no calendar entry was taken for one (regression test).
- **No more silent failures.** Every failed pick told the player what happened and what to do next (before: 7 and 42 got nothing). At 1,400 users nearly every booking had to queue for a browser slot and was told so; 27 waited over 2 minutes and were told to try again. No booking site timed out in these runs (the demo site answers quickly), so the timeout path is covered by `test/browser.mjs` only.
- **Round table: fixed, and no slower.** With the stricter prompt AWQ put the fact id after every number: no coach turn needed a rewrite or was dropped in 3,248 turns over both loads (before: a quarter dropped). Its p95 moved by +0.9 s at 680 users and −1.2 s at 1,400, within run-to-run noise. The rewrite path never fired under load; the unit test covers it.
- **Courts held: up from 6–11% to 19–26% of picks, still low, mostly because of the simulation.** In 61 of the 75 failures at 680 users (98 of 128 at 1,400), the site answered "That court is no longer free" after Review booking: hundreds of virtual copies of the same five players ask for the same Saturday-evening courts within ten minutes. The agent then goes back to the timetable and runs out of its 16 steps, and the message says "ran out of steps" when "someone just took that court" would be more accurate. Real players rarely collide like this, but recognising that page and offering the next slot is the next fix.
- **The cost: 1,400 users no longer fits the 10 s target.** Bookings that used to die at the calendar now run: about 16 model calls each with long page prompts (prompt tokens +13% at 1,400 users). Moving them to the lower-priority booking lane took them out of the live lane (live calls 15.7 → 12.8 per second) but did not bring reply times back (9.6 → 9.7 s overall). vLLM's priority only reorders the waiting queue, and the card is at its throughput limit. Web chat and Telegram cross 10 s at about **1,250–1,300 users** (interpolated between 680 and 1,400, not measured). That is about **5,000–5,200 heavy daily active users, or about 16,500–17,000 registered users**. Overall interactive p95 is still 9.7 s at 1,400. Not measured: a run at 1,250–1,300 to confirm, and a lower `BOOKING_MAX` (fewer bookings at once means more of them queue, but less load on the model). Both are answered in the next section: 1,250 did not pass.

## Second booking fix: court taken, and the Telegram tap

Data: [`docs/bench/usersim-20261119-fix2/`](bench/usersim-20261119-fix2/) (`results.json`, `collect_fix2.mjs`, `sweep.sh`). Same model, settings and user days as above.

| File | Change |
|---|---|
| `agent/src/browser.js` | When the site says the court is no longer free, the run stops there (reason `taken`) instead of going back to the timetable and using up its 16 steps. |
| `agent/src/venue.js` | `nearby()`: the nearest free times at the same venue, for everyone in the game. Up to two on the same day within three hours, then the same time on the next days the site shows. |
| `agent/src/booking.js` | A taken court gets its own message: "… was taken by someone else just before I could hold it … Nothing is held or paid", then the nearest free times as new buttons. Running out of steps keeps its own message ("I used all 16 of my steps without reaching the review page"). The court-pick tap and the final OK are answered at once; the result comes as a message. |
| `agent/src/telegram.js` | Booking taps are answered within 1 s at the latest: the booking answers them itself, and any other tap still running after 1 s gets "Working on it" with its result sent as a message. |
| `agent/src/site.js` | Test-only `SITE_STALL` (pages the demo site never answers), to run the timeout path end to end. |
| `server/usersim.mjs` | A court pick now waits for the booking's run to finish, not for the tap's answer, and records when the tap was answered. |

Tests on the B70, this code: `browser` 9 passed (new: the "no longer free" page), `taken` 18 passed (new, below), `roundtable` 11, `intent` 46, `e2e` 20, `booking` 23 (new: the tap is answered in 143 ms, before the court is held). `test/taken.mjs` runs the gateway with a fake Telegram, the real model, Chrome and the demo site. In the first case other members take the second hour of the slot after the timetable showed it free. The agent stops at the "no longer free" page and the player is told it was taken, with three nearest times. The tap is answered in 289 ms, and one of the alternatives is then held. In the second case the site never answers: the tap is answered in 225 ms, "the booking site stopped responding" follows 5.5 s later, and nothing is held. The load runs had no site timeouts, so this test is where the timeout message runs end to end.

| | 1,400 before | 1,000 | 1,100 | 1,250 | 1,400 |
|---|---|---|---|---|---|
| Game requests that reached the booking agent | 182 of 182 | 110 of 110 | 147 of 147 | 151 of 151 | 187 of 187 |
| Court picks that held a court | 36 of 188 (19%) | 36 of 125 (29%) | 36 of 156 (23%) | 31 of 165 (19%) | 26 of 184 (14%) |
| Failed picks where the player was told what happened | 152 of 152 | 89 of 89 | 120 of 120 | 134 of 134 | 158 of 158 |
| … court taken / out of steps / too many bookings / timeout | 0 / 125 / 27 / 0 | 72 / 17 / 0 / 0 | 84 / 36 / 0 / 0 | 117 / 17 / 0 / 0 | 113 / 37 / 8 / 0 |
| **Share of told failures that were "court taken"** | 0% (reported as out of steps) | 81% | 70% | 87% | 72% |
| Court taken: nearest times offered / none found | – | 73 / 2 | 84 / 0 | 115 / 4 | 113 / 0 |
| Browser actions after the "no longer free" page | 365 | 0 | 0 | 0 | 0 |
| Picks with no message at all | 0 | 0 | 0 | 0 | 0 |
| Court-pick tap answered, p95 (max) | 139 s (142 s) | 17 ms (110 ms) | 19 ms (35 ms) | 25 ms (74 ms) | 35 ms (214 ms) |
| Booking result sent, p95 | 139 s | 24 s | 47 s | 78 s | 134 s |
| All interactive replies p95 | 9.7 s | 7.4 s | 8.5 s | 9.5 s | 10.1 s |
| **Web chat p95** | 10.7 s | **7.8 s** | **9.4 s** | 10.7 s | 12.1 s |
| **Telegram message p95** | 10.9 s | **8.5 s** | **9.9 s** | 10.9 s | 11.4 s |
| Round table p50 / p95 | 20.5 / 25.4 s | 15.3 / 20.7 s | 18.6 / 22.0 s | 21.1 / 26.0 s | 22.1 / 26.8 s |
| Round-table turns dropped | 0 | 0 of 1,666 | 1 of 1,750 | 0 of 2,044 | 1 of 2,016 |
| LLM calls/s (live) | 16.4 (12.8) | 12.2 (9.3) | 13.9 (10.3) | 14.9 (11.5) | 16.0 (12.5) |
| GPU power, share power-limited, clock | – | 229 W, 72%, 2,340 MHz | 227 W, 75%, 2,299 MHz | 226 W, 81%, 2,259 MHz | 229 W, 85%, 2,217 MHz |
| Failed requests | 0 | 0 | 0 | 0 | 1 (a knowledge-base search got a 502 from the embedding server) |

- **Court taken: fixed.** In every run the agent stopped at the site's "no longer free" page. It made no further clicks there (365 before at 1,400 users), and no run ran out of steps after a court was taken (98 before). The player was told the court was taken, with the nearest free times as buttons in all but 6 cases, where nothing was free nearby and the message said so. "Court taken" is now 70–87% of the failures the player hears about. The rest ran out of steps for other reasons (17–37 per run), or were too many bookings at once (8 at 1,400).
- **Telegram tap: fixed.** The court-pick tap was answered in 35 ms at p95 at 1,400 users (214 ms at most), down from 139 s. No tap took over 1 s. The result now arrives as a message 24–134 s later, depending on load.
- **Courts held: 14–29% of picks, lower as load rises.** The demo courts are the bottleneck: hundreds of copies of the same players still ask for the same Saturday evening. The alternatives the agent offers would raise this, but the simulated users pick only once and never take an alternative.
- **Capacity: 1,100 users at the same moment, measured; 1,250 does not pass** (with this code; the third round brings 1,250 under 10 s, see below). At 1,250 web chat is 10.7 s and Telegram 10.9 s at p95; at 1,100 they are 9.4 and 9.9 s. Telegram at 1,100 is just under the target, so that is the limit, not a margin. 1,100 users is about **4,400 heavy daily active users, or about 14,700 registered users** (DAU/MAU 30%). The interpolated 1,250–1,300 from the first fix was too high. At 1,400, this run measured web chat 12.1 s against 10.7 s in the first-fix run. The booking code changed little that should add load (a taken court now ends sooner), so part of the gap is run-to-run noise at a load where the card is power-limited 85% of the time.
- **Round table:** 2 turns dropped in 7,476 over the four runs. Both times the first draft failed the number check and the one rewrite failed it too. It is the first time the rewrite path ran under load.

## Third round: reply latency, booking dates and offered times

Goal: 1,250 users at once with every interactive reply p95 under 10 s, and no open problem left from the second round. Data: [`docs/bench/usersim-20261120-fix3/`](bench/usersim-20261120-fix3/). Same model, vLLM settings and user days. One change to the simulation: a player told the court was taken now taps the first offered time once, as a real player would (before, they never did, so the offered times were never tried).

**Where the time went at 1,250 users (second-round code).** Web chat made one model call, plus a second one for the 22% of replies whose first draft failed the number check; those took p50 7.9 s and p95 13.5 s, and half of the rewrites (97 of 192) failed again and were replaced by a stock fact. Most failures were false alarms: "ice it for 15 minutes" or "eat at 15:00" read as a match figure, a 10-to-15-minute warm-up read as an uncited number. Every Telegram message first waited for "understand the message", which wrote about 70 tokens of JSON even when the answer was just "a question". The booking agent ran out of steps 17 to 37 times per run because the model often answered with two actions on one line (type the password, click Log in) and the parser rejected the whole line, so it logged in again and again.

| File | Change |
|---|---|
| `agent/src/verify.js` | Fewer false alarms: a time or distance after a number in warm-up, stretching, icing or cool-down advice is a prescription; clock times are not numbers; a cited percentage in a drill sentence is that statistic; a target in a drill ("aim for 12 out of 20") is a training value. A match figure used as a rep count is still rejected. New: `addMissingCites` for coach replies (a number left without its fact id, or with the wrong one, gets the id when exactly one of the coach's facts holds it; never for a time, an exercise count or an instruction), and `dropUnsupported` (a sentence with an unsupported number is left out when at least two good sentences remain and no more is dropped than kept). |
| `agent/src/coach.js` | After a failed check: add the fact id by code, else drop the unsupported sentence, and only then rewrite. Replies are asked for in 2 or 3 short sentences (was 2 to 4): what the data shows with its fact id, why it matters, one drill. |
| `agent/src/life.js` | "Understand the message" answers with the intent and only the field that intent uses, and generation stops as soon as it has written `"chat",`. A weekday named in a game request ("週六晚上") is its nearest date, today included, as calendar entries already were. Three regular expressions had a literal backspace where `\b` was meant ("2h", "at 7pm" were missed); fixed. |
| `agent/src/llm.js` | `stop` strings; a `meeting` lane (vLLM priority 1) for the round table, behind web chat and Telegram replies (0) and ahead of bookings (5); a request that fails at once (a dropped kept-alive connection, or a 502 from a proxy) is sent once more. |
| `agent/src/roundtable.js`, `server.js` | The chair's opening and the four coaches' priorities do not read each other, so they are asked at the same time; the round table runs in the meeting lane. |
| `agent/src/browser.js` | Every action in the model's answer is read (up to 3, up to the first click), with a string-aware reader because `{{password}}` has braces; a repeated password is recognised as already typed. 6 bookings drive the browser at once (was 4), since each now needs fewer model calls and players now retry with an offered time. |
| `agent/src/venue.js` | The court finder offers only what the booking site can book: today and the next 6 days, no start time already past. |
| `agent/src/telegram.js` | "Extract what to remember" runs after the reply is sent, at background priority. |
| `agent/src/kb.js` | An embedding request that fails with a 5xx or a dropped connection is tried once more. |
| `server/usersim.mjs` | A player told "taken" takes the first offered time once (`tg_book_alt`); the logging proxy retries a request whose kept-alive connection was already closed. |

**Tests** (B70, final code): `replyfix` 44 passed (new: every rule above, with a fake model), `browser` 9, `roundtable` 11, `intent` 46 (the new "understand the message" format with the real model), `e2e` 20, `booking` 23, `taken` 18. Every intermediate version passed the same 7 suites before it was loaded.

**How it got there.** Each version was loaded at 1,250 users and the result decided the next change ([results.json](bench/usersim-20261120-fix3/results.json), `versions`):

| Version | Web chat p95 at 1,250 | Telegram | Round table p50 / p95 | What the run showed |
|---|---:|---:|---:|---|
| Second round | 10.7 s | 10.9 s | 21.1 / 26.0 s | rewrites and the 70-token intent answer |
| v1: number check, fact-id fixer, short intent answer, booking actions | 9.7 / 10.2 s | 8.2 / 8.9 s | 23.2 / 27.8 s | first run: one round-table turn dropped in every meeting ("stretch" made "64% stretch rate" a drill dose); fixed and rerun |
| v2: + drop the unsupported sentence, intent stops at "chat", 6 booking slots | 9.5 s | 7.5 s | 26.6 / 32.1 s | rewrites 0.8%, but the round table slowed under the extra booking work |
| v3: + round table's first five turns at once | 10.4 s | 8.0 s | 17.4 / 22.2 s | round table fixed; web chat is now one call and its tail is queueing |
| v4: + round table at priority 1 | 9.8 / 10.1 s | 7.7 / 7.7 s | 18.3 / 22.0 s | on the edge: one pass, one 10.1 s |
| v5: + replies in 2 or 3 sentences, memory extraction at background priority | 8.6 s | 7.1 s | 15.4 / 20.3 s | passes; the next two runs showed the date bug below |
| **Final**: + booking dates | **8.8 / 8.9 s** | **8.1 / 7.1 s** | 16.2 / 22.8, 15.5 / 21.0 s | below |

**The date bug.** usersim sets the gateway's clock to just after local midnight so that no scheduled job fires. After 13:00 UTC that moved "today" to Saturday 21 Nov, the day every simulated player asks for. The model read "週六晚上" as next Saturday, the court finder offered it from its 14 days of sample data, and the booking site shows only 7: the agent clicked the Saturday tab until its steps ran out, in all 172 and 169 bookings of those two runs (latency figures from them are not used). Real players booking on the day itself would have hit the same thing. Both causes are fixed (a named weekday is its nearest date, and the finder offers only the site's 7 days), and the final runs were all on a Saturday "today": 1 to 4 bookings per run ran out of steps.

**Final code** (AWQ INT4 + FP8 KV; the second-round runs at 1,250 and 1,400 for comparison)

| | 1,250 before | **1,250** | **1,250 again** | 1,400 before | **1,400** |
|---|---:|---:|---:|---:|---:|
| **Web chat p95** | 10.7 s | **8.8 s** | **8.9 s** | 12.1 s | **9.9 s** |
| **Telegram message p95** | 10.9 s | **8.1 s** | **7.1 s** | 11.4 s | **8.0 s** |
| All interactive replies p95 (under 10 s) | 9.5 s (96.5%) | 7.3 s (99.1%) | 6.7 s (99.5%) | 10.1 s (95.3%) | 7.6 s (98.8%) |
| Round table p50 / p95 | 21.1 / 26.0 s | 16.2 / 22.8 s | 15.5 / 21.0 s | 22.1 / 26.8 s | 17.3 / 22.4 s |
| Failed requests | 0 | 0 | 0 | 1 | 0 |
| Web replies rewritten / fell back to a stock fact | 22% / 11% | 2.1% / 0.6% | 2.7% / 1.2% | 18% / 10% | 3.7% / 2.4% |
| Telegram replies rewritten / fell back | 12% / 7% | 2.1% / 1.5% | 2.5% / 1.4% | 11% / 8% | 2.8% / 1.4% |
| Web reply length, mean (p95), tokens | 109 (195) | 94 (143) | 93 (146) | 110 (211) | 95 (156) |
| "Understand the message": tokens, p50 time | 70, 2.4 s | 26, 0.8 s | 26, 0.7 s | 69, 2.6 s | 26, 0.9 s |
| Round-table turns dropped | 0 of 2,044 | 2 of 2,023 | 0 of 1,939 | 1 of 2,016 | 4 of 2,324 |
| Court picks / courts held (first pick + offered time) | 165 / 31 (19%) | 179 / 67 (37%) | 167 / 67 (40%) | 184 / 26 (14%) | 175 / 61 (35%) |
| Offered time taken / held / taken again | – | 108 / 30 / 74 | 100 / 28 / 70 | – | 104 / 29 / 67 |
| Told: court taken / out of steps / too many bookings / site timeout | 117 / 17 / 0 / 0 | 130 / 1 / 11 / 0 | 118 / 4 / 6 / 0 | 113 / 37 / 8 / 0 | 128 / 4 / 11 / 0 |
| Picks with no message at all | 0 | 0 | 0 | 0 | 0 |
| Booking model calls per run | 12.2 | 10.1 | 10.5 | 12.3 | 10.0 |
| Court-pick tap answered, p95 | 25 ms | 19 ms | 25 ms | 35 ms | 30 ms |
| LLM calls/s | 14.9 | 15.7 | 15.2 | 16.0 | 16.9 |
| GPU power, share power-limited, clock | 226 W, 81% | 229 W, 85%, 2,186 MHz | 229 W, 85%, 2,204 MHz | 229 W, 85% | 230 W, 88%, 2,162 MHz |

- **1,250 users: passes, measured twice**, with about 1.1 s to spare on web chat, the slowest reply. **1,400 passed once**, with web chat at 9.9 s: that is the edge, not a planning figure. Planning on 1,250: about **5,000 heavy daily active users, or about 16,700 registered users** (DAU/MAU 30%); at the 1,400 edge, about 5,600 and 18,700.
- **Replies are faster because there is less work, not because work moved.** The number check now flags what it should (rewrites 22% → about 2%, stock-fact fallbacks 11% → about 1%), "understand the message" writes 26 tokens instead of 70 and takes 0.8 s instead of 2.4 s, and the round table no longer runs eight calls one after the other. The trade-off the player sees: coach replies are about 14% shorter (94 vs 109 tokens on average), 2 or 3 sentences instead of 2 to 4.
- **Courts held: 37–40% of picks at 1,250, up from 19%,** most of the gain from players taking an offered time (28–30 held that way per run). The rest of the offered times were taken again by another of the hundreds of simulated copies of the same five players; real players rarely collide like that.
- **No silent failures, and fewer told ones.** Running out of steps fell from 17–37 per run to 1–4. "Too many bookings at once" (a player waiting over 2 minutes for one of the browser slots) is 6–11 per run: more bookings now run, since players retry with an offered time. Booking results still arrive about 2 minutes after the tap at p95 (the tap itself is answered in 19–30 ms).
- **Round table:** 0–4 turns dropped per run (at most 0.2%). The drops checked were all a coach's challenge turn with an invented number ("50"); the meeting keeps that coach's fixed line instead. The head coach's ruling was verified in every meeting.
- **Not changed:** the model, vLLM's settings, and "Book it" (still only on the player's tap; never pressed in these runs). The GPU is still power-limited 85–88% of the time.

## How it was measured

1. **Five persona agents** (Claude Haiku) each wrote one normal day of one user, 06:00 to midnight, using every feature at least once, in the language that user would write (mostly Traditional Chinese, some English). The scripts use only actions the app really has: the gateway's API and the Telegram bot's commands, buttons and free text.
2. **Replay.** [`server/usersim.mjs`](../server/usersim.mjs) starts a separate copy of the real gateway on test data (the station's own knowledge base, playbooks and courts), with a mock Telegram that records every message and a logging proxy in front of vLLM. The 226 steps run one at a time in clock order. Each step waits until the station is idle, so every LLM call and token is attributed to the step that caused it. The station's own jobs run at their times: the morning plan, the reminder before each session with meal advice, the evening check-in, and the nightly research and reflection runs.
3. **Profile.** [`server/usersim_report.mjs`](../server/usersim_report.mjs) turns the log into per-user and per-feature load, and projects a capacity from the synthetic sweep.
4. **Load runs.** N virtual users run at once for 10 minutes after a 2-minute ramp, each living its persona's day: the script's own gaps as think time (at least 15 s, at most 3 minutes), and a gap over 10 minutes ends a session, with the user back after about a minute. Every virtual user is therefore always in a session; N is the number of people using the app at that moment. Research and reflection are started by one user in five who reach that step; only one of each can run at a time anyway (the gateway answers 409 to the rest).

Nothing left the station. Telegram was mocked, the booking agent worked on the local demo booking site, and the final "Book it" was never pressed (the replayer refuses to send it).

## The five users

| User | Day | Steps | Telegram / web | LLM calls (player / Lab) | Sessions | Active minutes |
|---|---|---:|---:|---:|---:|---:|
| Vivian, 17, school team singles | Short Chinese messages all day; questions to the tactics and technique coaches about her last match; exams this week; a weekend doubles game with team-mates | 44 | 24 / 20 | 38 / 61 | 19 | 102 |
| Kevin, 34, engineer, club doubles | Breakfast, lunch and evening; fatigue in long rallies, food; uploads a club-night match; books a court for Saturday with Amy and Ben | 45 | 20 / 25 | 36 / 47 | 12 | 99 |
| Ryan, 45, youth squad coach | Laptop: match analysis, round table and plan, briefing and scouting, Lab searches, a research run, approves and declines rules, agent trace | 45 | 20 / 25 | 35 / 26 | 23 | 97 |
| Ryan, 28, knee rehab | Long careful Chinese messages to the fitness coach; logs every session with pain levels; recovery food; a gentle doubles game | 42 | 26 / 16 | 47 / 38 | 27 | 77 |
| Henry, 52, club manager | Telegram status and courts, organises games, asks coaches on members' behalf, runs reflection and approves rules, plays Saturday | 45 | 24 / 21 | 55 / 61 | 24 | 94 |

Across the five: 42 LLM calls per user per day as a player, 89 including the Lab runs each persona was asked to start. 240 embedding calls in all.

## Load profile

Per feature, all five users and the station over one day (replay, one step at a time):

| Feature | Steps | LLM calls per step | Prompt / output tokens per step | Share of GPU time | Reply p50 (alone on the card) |
|---|---:|---:|---:|---:|---:|
| Reflection (coaches propose playbook rules) | 5 + 1 nightly | 31 | 25,600 / 2,550 | 40% | 66 s |
| Research agent (reads papers) | 5 + 1 nightly | 15–20 | 7,000 / 1,900 | 27% | 145 s |
| Telegram free text (food, calendar, log, game, question) | 44 | 2.3 | 1,650 / 115 | 13% | 2.9 s |
| Round table | 5 | 9.8 | 2,700 / 540 | 7% | 16 s |
| Web coach chat | 20 | 1.2 | 1,170 / 115 | 6% | 3.0 s |
| Telegram commands (/meal and /summary call the model; the rest do not) | 34 | 0.4 | 590 / 30 | 3% | 0.0 s (3.4 s max) |
| Before-session meal advice (station) | 1 for 5 users | 1.4 per user | – | 2% | 5.8 s |
| Booking agent: pick a court (drives the booking site) | 2 ran | 7 and 16 | – | 2% | 8.5 s (held a court) and 16.5 s (gave up) |
| Browser pages: upload, report, match, 3D, highlights, briefing, scouting, voice, memory, messages, courts, trace, Lab | 44 | 0 | – | 0% | 0.02 s (static files) |
| 👍/👎, location, send plan, knowledge base search, rule decisions, morning plan, check-in | 50 | 0 | – | 0% | under 0.1 s |

- **Two thirds of the GPU time goes to the Lab** (reflection and research), which these personas started five times in one day. On the station they normally run once a night.
- **Of what players do, Telegram is the largest**: one free-text message costs 2.3 LLM calls (file it, answer it, remember it), the same pipeline the synthetic test measured (3.1 calls per question there, because every synthetic message was a question).
- **Number check**: the players got 150 coach replies. 31 of 204 number checks failed; 15 drafts were rewritten and 8 replies fell back to a measured fact.
- **Think time**: within a session, the median gap between actions is 3 to 5 minutes. Sessions are short: 12 to 27 a day, 3 to 7 LLM calls each.
- **Busiest hours**: 07:00 holds 16% of the day's active minutes. The most LLM calls fall at 17:00–18:00 (round tables and research before evening training) and 22:00–23:00.

Projection from this profile, before the load runs: the synthetic edge of 9.4 calls/s divided by one active user's demand (0.012 calls/s, one call every 85 s) gives about 680 users at the edge and 450 at the planning point. The load runs showed more headroom, because only one research and one reflection run at a time; at 680 users the card was at 7.3 calls/s, not 9.4.

## Long-running features under load

bf16 runs; the AWQ figures are in [bf16 vs AWQ](#bf16-vs-awq-int4--fp8-kv-cache).

| Feature | 450 users | 680 | 900 | 1,150 |
|---|---:|---:|---:|---:|
| Round table, p95 | 22.5 s | 26.0 s | 29.9 s | 35.5 s |
| Booking agent run, until it held a court, gave up or stalled, p95 | 188 s | 194 s | 194 s | 196 s |
| Booking attempts that actually held a court | 7 of 53 | 8 of 85 | 9 of 127 | 7 of 160 |
| Research run, p95 | 166 s | 179 s | 160 s | 217 s |
| Reflection run, p95 | 99 s | 85 s | 161 s | 167 s |
| Research / reflection requests refused because one was already running | 12 / 17 | 10 / 22 | 24 / 23 | 38 / 34 |

The booking agent is slow under load because each step of its browser session waits for an LLM call behind the live questions; it is in the live lane, but it makes 7 to 16 calls in a row.

## Comparison with the synthetic test

| | Synthetic ([capacity_b70.md](capacity_b70.md)) | Realistic days (this study) |
|---|---|---|
| Traffic | Short English questions to Telegram, Poisson | Five people's full days, every feature, mostly Chinese |
| LLM calls per user per day | 9.3 (3 questions × 3.1) | 42 as a player, 89 with the Lab runs |
| Prompt / output tokens per Telegram LLM call | – | 876 / 54 |
| Busiest hour | 20% of the day's questions (assumed) | 16% of active minutes (measured, 07:00) |
| Where the card tops out | ~9.4 LLM calls/s | ~9 LLM calls/s |
| Daily active users at planning capacity | ~12,000 | ~2,700 heavy users like these five |

The card's limit agrees: about 9 LLM calls per second of this mix, whether they come from synthetic questions or real days. The difference is entirely in what one person asks of it. These five use the app 94 minutes a day and make 4.5 times the calls of the synthetic player, before the Lab. For the synthetic player's usage, the 12,000 DAU figure stands; for users as engaged as these five, plan on about 2,700.

What the synthetic test could not show:

- **Web chat is the first reply to break**, not Telegram: its replies are longer and carry the conversation history (up to 12 turns), and they cross 10 s at about 750 users.
- **The round table and the booking agent** make 10 to 16 LLM calls in a row; under load they take 20 to 35 s and about 3 minutes.
- **The Lab** is most of the GPU time when people start it by hand. Keeping it a nightly job (or limiting it to coaches) keeps it out of the daytime peak.

## What was not simulated, and why

- **Everything that runs in the browser**: video upload and analysis, the report, 3D body view, rally video with pose overlay, highlight export, between-games briefing, scouting and the voice coach (speech recognition runs in the browser). On the station these only serve static files, which were fetched (0.02 s median, no GPU). The browser's own work was not run.
- **Telegram's network**: the mock answers instantly. Real Telegram adds its own round trip to every reply.
- **The final booking**: stopped before "Book it" on purpose. One court was held and both invited friends answered "in".
- **Three of five game requests never reached the booking agent**: the model filed "週六晚上…幫我找場地" as a calendar entry instead of a game request (coach, rehab and school player). The manager's request reached it, but the agent ran out of steps on the booking site (16 calls) and held nothing. The amateur's succeeded (7 calls, 8.5 s). The friend answers after a failed booking were skipped (11 steps), as was rating a reply that had not arrived yet (1 step).
- **Rule decisions in the load runs** were mostly skipped: proposals only appear after a reflection run, and there was usually nothing pending.
- **The station's clock jobs** (morning plan, reminder before each session, check-in, nightly runs) ran in the replay but not in the load runs. The pre-session burst for 5,000 players is measured in [scheduling_5000_users.md](scheduling_5000_users.md).
- The production gateway shared the vLLM server during the runs; it was idle.

## Caveats

- Five personas are five people, scripted by a language model. They use every feature on one day, which real users rarely do. Treat the per-user numbers as a heavy-user profile.
- Every load point ran once, for 10 minutes. The edges (about 750 users on bf16, about 1,550 on AWQ) are interpolations between measured points.
- The two models ran at different times on the same instance, about five hours apart; nothing else used GPU 0 in either.
- Think times come from the scripts at minute resolution, with a 15-second floor.
- The research agent called the public paper search APIs (read-only).
