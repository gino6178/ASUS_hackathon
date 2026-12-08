// Unit test of the third round of fixes (no GPU needed; a fake model server where a reply is involved):
//   - the booking agent reads every action in a model answer, also two on one line and values with braces
//   - the number check treats warm-up, stretching and icing advice with a time unit as a prescription, not a
//     match figure, and still rejects a match figure used as a count
//   - a coach reply whose number has no fact id, or the wrong one, gets the id by code when exactly one of the
//     coach's facts holds it, without a second model call; a time or count is never given a fact id
//   node test/replyfix.mjs
import http from "node:http";
import fs from "node:fs";

const replies = [], seen = [];
let stopReason = null, slowMode = false;
// slow mode: every answer takes 300 ms, and names the coach the system prompt speaks to
const slowAnswer = (body, res) => {
  const sys = body.messages[0].content, who = (sys.match(/You are (Head Coach|Coach \w+)/) || [, "?"])[1];
  const text = /^You are the Head Coach chairing/.test(sys) ? '{"ruling": "Health first, then points.", "verdicts": {}, "notes": {}}' : `${who} speaks.`;
  setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { completion_tokens: 3 } })); }, 300);
};
const llm = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    if (!req.url.endsWith("/chat/completions")) { res.writeHead(503); return res.end(); } // the embedding server is down
    seen.push(JSON.parse(b || "{}"));
    if (slowMode) return slowAnswer(JSON.parse(b), res);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: replies.shift() ?? "nothing" }, stop_reason: stopReason }], usage: { completion_tokens: 10 } }));
  });
}).listen(0);
await new Promise((r) => llm.once("listening", r));
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;
process.env.LLM_PRIORITY = "1"; // lanes become vLLM priorities
delete process.env.SMALL_LLM_URL; // the mock above stands in for every model: no call goes to a real small-model server
process.env.EMBED_URL = `http://127.0.0.1:${llm.address().port}/v1`; // answers 503: the knowledge base search fails, the reply goes on
const { actions } = await import("../src/browser.js");
const { check, addMissingCites } = await import("../src/verify.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };

// 1. the booking agent's action reader
let a = actions('{"action": "type", "id": 1, "value": "{{password}}"} {"action": "click", "id": 2, "value": "Log in"}');
expect(a.length === 2 && a[0].value === "{{password}}" && a[1].action === "click" && a[1].id === 2, `two actions on one line are both read: ${JSON.stringify(a)}`);
a = actions('Next: {"action": "click", "id": 40, "value": "Free"}');
expect(a.length === 1 && a[0].id === 40, "an action after some prose is read");
expect(actions('{"action": "scroll"} nothing {"id": 3}').length === 0, "objects without a known action are not actions");
expect(actions('{"action": "type", "id": 0, "value": "a \\"quoted\\" } brace"}')[0]?.value === 'a "quoted" } brace', "a brace or an escaped quote inside a value does not end the object");
expect(actions('{"action":"click","id":1}{"action":"click","id":2}{"action":"click","id":3}{"action":"click","id":4}').length === 3, "at most 3 actions per answer");

// 2. the number check
const sheet = { facts: [{ id: "F2", text: "You won 50 points and lost 51." }, { id: "F4", text: "27 of your errors were at the net." }, { id: "F5", text: "You made 15 net errors." }], numbers: new Set([50, 51, 27, 15]) };
expect(check("左膝有些緊張，建議先冰敷 15 分鐘再訓練。", sheet).ok, "icing for 15 minutes is advice, even with 15 net errors on the sheet");
expect(check("建議熱身時間控制在10到15分鐘內，重點放在動態伸展。", sheet).ok, "a 10 to 15 minute warm-up is advice");
expect(check("Warm up for 15 minutes before the session.", sheet).ok, "a 15 minute warm-up in English is advice");
let v = check("This week do 15 reps of net kills.", sheet);
expect(!v.ok && /15 \(match figure used as a training dose\)/.test(v.bad[0]), `a match figure as a rep count is still rejected: ${v.bad}`);
v = check("這週練習時記得你上場輸了15分。", sheet);
expect(!v.ok, "15 分 (points, not minutes) in a practice sentence is still checked");
expect(!check("Hold the stretching position for 90 seconds.", sheet).ok, "a time over 60 in a prescription is still rejected");
// the round-table data coach's line from the 1,250-user run: "stretch rate" is a statistic, not a stretching drill
const rt = { facts: [{ id: "F5", text: "Against the block he needs 3.69 m/s and is stretched 64% of the time." }], numbers: new Set([3.69, 64]) };
expect(check("The block against WANG Po Wei has a 64% stretch rate [F5]. Drill: Read-and-react against the block, coach feeds, first step on contact.", rt).ok, "a cited 64% stretch rate is a statistic, not a drill dose");
expect(!check("You lost 27 points.", sheet).ok, "a number with no fact id outside a prescription is still rejected");

expect(check("Your next session is at 19:00, so eat a full meal at 15:00.", sheet).ok, "clock times (15:00) are not numbers to check");
expect(check("This week, aim for 12 out of 20 clean blocks.", sheet).ok, "a target in a drill (12 out of 20) is a training value");
expect(!check("This week, aim for 15 clean blocks.", sheet).ok, "a match figure as a target count is still rejected");
expect(check("This week the net is where you lose most: 64% of your errors [F9].", { facts: [{ id: "F9", text: "64% of your errors are at the net." }], numbers: new Set([64]) }).ok, "a cited percentage in a drill sentence is that statistic");

// 3b. dropping the sentence with an unsupported number
const { dropUnsupported } = await import("../src/verify.js");
let d = dropUnsupported("You won 50 points and lost 51 [F2]. You also hit 33 smashes. Work on the net this week.", sheet);
expect(d && d.dropped === 1 && d.text === "You won 50 points and lost 51 [F2]. Work on the net this week." && check(d.text, sheet).ok, `the sentence with an unknown 33 is left out: "${d?.text}"`);
d = dropUnsupported("你輸了 51 分 [F2]。你打了 33 個殺球。這週練網前。", sheet);
expect(d && d.text === "你輸了 51 分 [F2]。這週練網前。", `also in Chinese: "${d?.text}"`);
expect(dropUnsupported("You hit 33 smashes. Work on it.", sheet) === null, "not when fewer than two good sentences would remain");
expect(dropUnsupported("You hit 33 smashes. And 44 clears. And 55 drops. Work on it. Rest.", sheet) === null, "not when more would be dropped than kept");

// 3. the citation fixer for coach replies
let f = addMissingCites("You won 50 points and lost 51 [F4]. Work on the net.", sheet, "", { wrongCite: true });
expect(f.added === 1 && check(f.text, sheet).ok && f.text.includes("[F4] [F2]."), `a wrong fact id is completed when one fact holds the numbers: "${f.text}"`);
f = addMissingCites("You won 50 points and lost 51 [F4].", sheet, "");
expect(f.added === 0, "without wrongCite only a missing id is added (the round table keeps its rule)");
f = addMissingCites("You made 15 net errors. Work on it.", sheet, "", { wrongCite: true });
expect(f.added === 1 && check(f.text, sheet).ok, `a missing id is added: "${f.text}"`);
f = addMissingCites("Do 27 lunges at the net.", sheet, "", { wrongCite: true });
expect(f.added === 0, "an instruction (Do 27 lunges) is never given a fact id, though 27 is in a fact");
f = addMissingCites("Then 27 split-step lunges.", sheet, "", { wrongCite: true });
expect(f.added === 0, "an exercise count (27 split-step lunges) is never given a fact id");
f = addMissingCites("Rest for 15 minutes after playing.", sheet, "", { wrongCite: true });
expect(f.added === 0, "a time (15 minutes) is never given a fact id");
f = addMissingCites("Do 15 reps after playing.", sheet, "", { wrongCite: true });
expect(f.added === 0, "a count with a unit (15 reps) is never given a fact id");
f = addMissingCites("You made 15 net errors and 27 at the net.", sheet, "", { wrongCite: true });
expect(f.added === 0, "numbers from two different facts in one sentence are left for the rewrite");

// 4. a coach reply: the fixer saves the second model call
const coach = await import("../src/coach.js");
const { factSheet } = await import("../src/facts.js");
const real = factSheet("A"), F = real.facts.find((x) => (x.text.match(/\d+/g) || []).some((n) => +n > 10 && +n < 1000 && real.facts.filter((y) => (y.text.match(/\d+(?:\.\d+)?/g) || []).map(Number).includes(+n)).length === 1));
const n = (F.text.match(/\d+/g) || []).find((x) => +x > 10 && +x < 1000 && real.facts.filter((y) => (y.text.match(/\d+(?:\.\d+)?/g) || []).map(Number).includes(+x)).length === 1);
replies.length = 0; seen.length = 0;
replies.push(`Your figure was ${n} in that match. Work on it this week with 3 sets.`);
const r = await coach.reply({ text: "How did I do?", coach: "head", history: [] });
expect(seen.length === 1 && r.verified.ok && r.text.includes(`[${F.id}]`) && r.tries === 1, `uncited ${n} gets [${F.id}] by code, one model call (calls ${seen.length}, ok ${r.verified.ok}): "${r.text}"`);
seen.length = 0;
replies.length = 0; replies.push(`You lost 999 points.`, `Here it is: ${n} [${F.id}].`);
const r2 = await coach.reply({ text: "How did I do?", coach: "head", history: [] });
expect(seen.length === 2 && r2.verified.ok, `a number no fact holds still gets one rewrite (calls ${seen.length})`);
seen.length = 0;
replies.length = 0; replies.push("You lost 999 points in total. Your net play decides the match. Work on net lifts this week with 3 sets.", "Should not be needed.");
const r3 = await coach.reply({ text: "How did I do?", coach: "head", history: [] });
expect(seen.length === 1 && r3.verified.ok && !r3.text.includes("999") && r3.text.startsWith("Your net play"), `a reply with one bad sentence of three keeps the other two, one model call (calls ${seen.length}): "${r3.text}"`);

// 4b. the web app's interface language reaches the coach's prompt
replies.length = 0; replies.push(`你的數據是 ${n} [${F.id}]。這週練 3 組。`); seen.length = 0;
await coach.reply({ text: "How did I do?", coach: "head", history: [], lang: "zh-TW" });
expect(/reply in Traditional Chinese as used in Taiwan/.test(seen[0]?.messages?.[0]?.content ?? ""), "lang zh-TW: the coach is told the app is in Traditional Chinese");
replies.length = 0; replies.push(`Your figure was ${n} [${F.id}].`); seen.length = 0;
await coach.reply({ text: "How did I do?", coach: "head", history: [] });
expect(!/The app is shown in/.test(seen[0]?.messages?.[0]?.content ?? ""), "no lang: the prompt is as before");

// 5. "understand the message": a question stops right after the intent
const life = await import("../src/life.js");
stopReason = '"chat",'; replies.length = 0; replies.push('{"intent": ');
seen.length = 0;
const u = await life.read("我今天膝蓋有點緊，晚上還適合練步法嗎？");
expect(u.intent === "chat" && seen[0]?.stop?.includes('"chat",'), `a question is read as chat from the stop string alone (stop sent: ${JSON.stringify(seen[0]?.stop)})`);
stopReason = null; replies.push('{"intent": "pantry", "items": ["eggs", "milk"]}');
const u2 = await life.read("bought eggs and milk");
expect(u2.intent === "pantry" && u2.items.join() === "eggs,milk", "any other intent is read in full");

// 5b. the round table: the opening and the four priorities are asked at the same time and said in order
slowMode = true;
const { meet } = await import("../src/roundtable.js"), { meetingLane } = await import("../src/llm.js");
seen.length = 0;
const t0 = Date.now();
const m = await meetingLane(() => meet({ event: "Test Open", player: "A", opponent: "B", memory: [], briefs: { tactics: { facts: ["7 winners."], ask: "drill" }, technique: { facts: ["14 errors."] }, fitness: { facts: ["3 lunges."] }, analyst: { facts: ["5 reads."] } } }));
const took = Date.now() - t0;
expect(took < 1400 && m.talk.slice(0, 5).map((x) => x[0]).join() === "head,tactics,technique,fitness,analyst" && /Coach Lin/.test(m.talk[1][1]), `opening and four priorities in one round trip, in order (${took} ms for 6 calls of 300 ms): ${m.talk.map((x) => x[0]).join(",")}`);
slowMode = false;
expect(seen.length >= 6 && seen.every((x) => x.priority === 1), `every round-table call goes in the meeting lane, priority 1 (${seen.map((x) => x.priority).join(",")})`);
seen.length = 0; replies.push("A reply.");
await (await import("../src/llm.js")).chat([{ role: "user", content: "hi" }]);
expect(seen[0]?.priority === 0, `a coach reply stays at priority 0 (${seen[0]?.priority})`);

// 6. a connection dropped at once (or a proxy's 502) is sent once more; a second failure is reported
let hits = 0, mode = "drop";
const flaky = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    hits++;
    if (hits === 1 && mode === "drop") return req.socket.destroy();
    if (hits <= 2 && mode === "502") { res.writeHead(502); return res.end(); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "ok after retry" } }], usage: { completion_tokens: 3 } }));
  });
}).listen(0);
await new Promise((r) => flaky.once("listening", r));
process.env.LLM_URL = `http://127.0.0.1:${flaky.address().port}/v1`;
const { chat: chat2 } = await import(`../src/llm.js?flaky`);
const c1 = await chat2([{ role: "user", content: "hi" }]).catch((e) => ({ text: `error ${e.message}` }));
expect(c1.text === "ok after retry" && hits === 2, `a dropped connection is sent once more (${hits} requests): ${c1.text}`);
hits = 0; mode = "502";
const c2 = await chat2([{ role: "user", content: "hi" }]).catch((e) => ({ text: `error ${e.message}` }));
expect(/502/.test(c2.text) && hits === 2, `two 502s in a row are reported, not retried forever (${hits} requests): ${c2.text}`);
flaky.close();

// 7. dates: one weekday named in a game request is its nearest date (today included); the court finder offers only
//    the 7 days the booking site shows
const os = await import("node:os"), path = await import("node:path");
process.env.VENUE_FILE = path.join(os.tmpdir(), `replyfix-venues-${process.pid}.json`);
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;
replies.length = 0; replies.push('{"days": ["2026-11-28"], "from": "18:00", "to": "22:00", "hours": 2, "format": "doubles", "friends": ["Amy", "Ben"]}');
const sat = new Date(2026, 10, 21, 0, 41); // a Saturday, just after midnight
const pr = await life.readPlay("週六晚上想打雙打 找Amy同Ben 兩個鐘 場地幫我揾一下", sat);
expect(pr.days.join() === "2026-11-21", `on a Saturday, "週六晚上" is today, not next Saturday (model said 2026-11-28): ${pr.days}`);
replies.push('{"days": ["2026-11-28"], "from": "18:00", "to": "22:00", "hours": 2, "format": "doubles", "friends": []}');
const pr2 = await life.readPlay("下週六晚上想打雙打", sat);
expect(pr2.days.join() === "2026-11-28", `"下週六" (next week) keeps the model's date: ${pr2.days}`);
const venue = await import("../src/venue.js");
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const inDays = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return ymd(d); };
expect(venue.search({ days: [inDays(7)], from: "08:00", to: "22:00" }).slots.length === 0, "no court is offered 7 days ahead (the site shows today and the next 6)");
expect(venue.search({ days: [inDays(6)], from: "08:00", to: "22:00" }).slots.length > 0, "courts 6 days ahead are offered");
expect(venue.search({ days: [inDays(-1), inDays(7), inDays(6)], from: "08:00", to: "22:00" }).slots.every((x) => x.date === inDays(6)), "dates outside the window are dropped, the rest kept");
fs.rmSync(process.env.VENUE_FILE, { force: true });

llm.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
