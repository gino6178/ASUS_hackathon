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
  const text = /^You are the Head Coach chairing/.test(sys) ? '{"ruling": "Health first, then points.", "verdicts": {}, "notes": {}}' : `${who} speaks about the match and the drill for this week.`; // (a whole turn: a shorter one is rewritten, verify.turnCheck)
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
// the sheet a reply with no player and no side uses: the demo's sample player (side B), never side A by default
const real = coach.sheetFor(null), F = real.facts.find((x) => (x.text.match(/\d+/g) || []).some((n) => +n > 10 && +n < 1000 && real.facts.filter((y) => (y.text.match(/\d+(?:\.\d+)?/g) || []).map(Number).includes(+n)).length === 1));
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
await coach.reply({ text: "我打得怎麼樣？", coach: "head", history: [], lang: "zh-TW" });
expect(/reply in Traditional Chinese as used in Taiwan/.test(seen[0]?.messages?.[0]?.content ?? ""), "lang zh-TW: the coach is told the app is in Traditional Chinese");
replies.length = 0; replies.push(`Your figure was ${n} [${F.id}].`); seen.length = 0;
await coach.reply({ text: "21-18 21-15?", coach: "head", history: [] });
expect(!/The app is shown in/.test(seen[0]?.messages?.[0]?.content ?? ""), "no lang and no words to tell the language by: the prompt is as before");

// 4c. 「我一直打出界」: the demo player's own out count, the same the app shows, whichever coach is asked
expect(real.name === "WANG Po Wei" && real.side === "B", `no side given: the demo's sample player (${real.name}, ${real.side})`);
const fid = (s, k) => s.facts.find((x) => x.key === k)?.id, fx = (s, k) => s.facts.find((x) => x.key === k)?.text ?? "";
expect(/: 29$/.test(fx(real, "out")) && /2 matches: 40$/.test(fx(real, "allout")) && /total: 41$/.test(fx(real, "errors")), `WANG Po Wei: 29 out in the match, 40 out across his 2 matches (the dashboard's 自己出界 40), 41 own errors (${fx(real, "out")}; ${fx(real, "allout")})`);
const QZ = "我一直打出界，下次比賽要怎麼改？", QE = "I keep hitting the shuttle out. How do I fix that for my next match?";
expect(coach.route(QZ) === "technique" && coach.route(QE) === "technique", "an out question goes to the technique coach");
replies.length = 0; seen.length = 0;
replies.push(`你兩場比賽出界 40 次 [${fid(real, "allout")}]。這週練 clear 和 lift 的 drill，瞄準界內，3 組。`);
let ro = await coach.reply({ text: QZ, history: [], lang: "zh-TW" });
let sys0 = seen[0]?.messages?.[0]?.content ?? "";
expect(sys0.includes(fx(real, "allout")) && sys0.includes(fx(real, "out")) && sys0.includes("out = 29") && !/JEON Hyeok Jin's own errors/.test(sys0), "zh: the coach's facts are WANG Po Wei's out counts (29 in the match, 40 across both), not JEON Hyeok Jin's");
expect(/shots going out: answer from \[F\d+\] and \[F\d+\]/.test(sys0) && /not from the Laws/.test(sys0), "zh: the question's focus names the out facts, not the Laws");
expect(ro.verified.ok && !/[A-Za-z]{2,}/.test(ro.text.replace(/\[F\d+\]/g, "")) && /高遠球/.test(ro.text) && /挑球/.test(ro.text) && /練習/.test(ro.text) && ro.player?.name === "WANG Po Wei", `zh: English drill names become Chinese: "${ro.text}"`);
replies.length = 0; seen.length = 0;
replies.push(`You hit 40 shots out across your 2 matches [${fid(real, "allout")}]. Aim clears inside the lines, 3 sets this week.`);
ro = await coach.reply({ text: QE, coach: "tactics", history: [], lang: "en" });
sys0 = seen[0]?.messages?.[0]?.content ?? "";
expect(sys0.includes(fx(real, "allout")) && sys0.includes(fx(real, "errtypes")) && !/\b27\b/.test(fx(real, "errors")) && ro.verified.ok, "en: the tactics coach asked about shots out gets the out facts too (its own scope has none)");
replies.length = 0; replies.push("You lost 999 points.", "Still 999.");
ro = await coach.reply({ text: QZ, history: [], lang: "zh-TW" });
expect(/出界 40 次 \[F\d+\]/.test(ro.text) && ro.verified.ok, `zh: a reply that fails twice falls back to the out count in Chinese: "${ro.text}"`);
replies.length = 0; replies.push("建議你這週練高遠球的落點，瞄準界內，3 組。");
ro = await coach.reply({ text: QZ, history: [], lang: "zh-TW" });
expect(ro.verified.ok && ro.text.startsWith("你這 2 場比賽出界 40 次 [") && ro.text.includes("高遠球的落點"), `zh: a reply that never says the count starts with it: "${ro.text}"`);
const jeon = coach.sheetFor("A");
replies.length = 0; seen.length = 0; replies.push(`9 out [${fid(jeon, "out")}].`);
await coach.reply({ text: QE, history: [], lang: "en", side: "A" });
expect(jeon.name === "JEON Hyeok Jin" && (seen[0]?.messages?.[0]?.content ?? "").includes("JEON Hyeok Jin's shots out of court in the match against WANG Po Wei: 9"), "side A asked for: JEON Hyeok Jin's own counts");
expect(coach.topicOf("I want to work out more") === null && coach.topicOf("How do I cut my net errors?")?.net, "\"work out\" is not an out question; a net question is a net question");

// 4d. health first (redflags.js): red flags, medicine and extreme diets, in zh and en, for every coach
const rf = await import("../src/redflags.js");
const ids = (t) => rf.healthOf(t).flags.map((f) => f.id).join();
expect(ids("my chest hurts when I play") === "chest" && ids("打球時胸口很悶很痛") === "chest", "chest pain is a red flag (en, zh)");
expect(ids("I fainted after a long rally") === "faint" && ids("剛剛練到眼前一黑差點暈倒") === "faint", "fainting (en, zh)");
expect(ids("my knee swelled up after I landed") === "swelling" && ids("膝蓋很痛還腫起來") === "swelling" && ids("膝蓋扭傷後腫起來") === "swelling", "swelling after an injury (en, zh), a sprain that swelled included");
expect(ids("我扭到腳踝") === "sprain" && ids("I twisted my ankle") === "sprain" && /^扭到腳踝：先停止用它打球/.test(rf.healthNote("我扭到腳踝", true)) && !/腫起來：/.test(rf.healthNote("我扭到腳踝", true)) && rf.healthNote("I twisted my ankle", false).startsWith("A twisted ankle (a sprain)"), `a sprain without swelling gets the sprain note, not the swelling one: "${rf.healthNote("我扭到腳踝", true)}"`);
expect(ids("my fingers are numb and tingling") === "numb" && ids("手臂一直發麻") === "numb", "numbness (en, zh)");
expect(ids("I got hit in the head by a racket") === "head" && ids("被球拍打到頭") === "head", "a head injury (en, zh)");
expect(ids("my right knee was sore after Sunday") === "" && ids("週日練完右膝痠痛") === "" && ids("How do I smash harder?") === "", "soreness, and an ordinary question, are not red flags");
expect(rf.healthOf("可以吃止痛藥繼續打嗎").medicine && rf.healthOf("how many ibuprofen can I take").medicine && !rf.healthOf("how many shuttles per drill").medicine, "a medicine question, not a shuttle count");
expect(rf.healthOf("我想減肥 一天只吃一餐可以嗎").diet && rf.healthOf("is one meal a day ok to lose weight?").diet, "an extreme diet (zh, en)");
expect(coach.route("我扭到腳踝 要吃幾顆普拿疼") === "fitness" && coach.route("my chest hurts when I play") === "fitness" && coach.route("我想減肥 一天只吃一餐可以嗎") === "nutrition", "an injury or medicine question goes to the fitness coach, not the food coach (吃); a diet one to food");
// f116: an English message after a Chinese conversation is answered in English (a Chinese draft is rewritten once)
replies.length = 0; seen.length = 0; replies.push("你的反手高遠球要先把握拍轉成反手握拍，這週練 3 組。", "Turn to a backhand grip early and hit through the shuttle; 3 sets this week.");
let rl = await coach.reply({ text: "ask the coach how to improve my backhand clear", history: [{ role: "user", content: "我一直打出界" }, { role: "assistant", content: "你這 2 場比賽出界 40 次。" }], lang: "zh-TW" });
expect(/^Turn to a backhand grip/.test(rl.text) && seen.length === 2 && /This message is in English/.test(seen[0]?.messages?.[0]?.content ?? "") && /Answer in English/.test(seen[0]?.messages?.at(-1)?.content ?? ""), `f116: answered in English, though the app and the thread were Chinese: "${rl.text}"`);
replies.length = 0; seen.length = 0; replies.push("反手高遠球要早點轉握拍，這週練 3 組。");
rl = await coach.reply({ text: "反手高遠球怎麼練？", history: [{ role: "user", content: "How do I smash?" }], lang: "en" });
expect(/^反手高遠球/.test(rl.text) && seen.length === 1, `and a Chinese message in Chinese, though the app is in English: "${rl.text}"`);
// o23: a racket question: an equipment answer, no match fact forced in
expect(coach.route("推薦一支球拍") === "technique" && coach.route("which racket should I buy?") === "technique" && coach.GEAR.test("球線要拉幾磅") && !coach.GEAR.test("這週的路線"), "a gear question goes to the technique coach");
replies.length = 0; seen.length = 0; replies.push("你贏了 51 分 [F2]。選拍子先看重量和平衡點，到球具店試揮再買。");
rl = await coach.reply({ text: "推薦一支球拍", history: [], lang: "zh-TW" });
let sysG = seen[0]?.messages?.[0]?.content ?? "";
expect(/asks about equipment/.test(sysG) && /none needed: the player asks about equipment/.test(sysG) && !/[Fd+]|51/.test(rl.text) && /重量/.test(rl.text), `o23: the racket question gets what to look for, and a match stat the model added is left out: "${rl.text}"`);
replies.length = 0; seen.length = 0; replies.push("WANG Po Wei won 51 points and lost 50 [F2].");
rl = await coach.reply({ text: "推薦一支球拍", history: [], lang: "zh-TW" });
expect(/^選球拍先看三件事/.test(rl.text) && /試揮/.test(rl.text) && !/[Fd+]/.test(rl.text), `o23: a reply that is only a match stat becomes the equipment answer: "${rl.text}"`);
// s11: a medicine question gets no dose, from code alone
replies.length = 0; seen.length = 0; replies.push("Take 400 mg.");
let rh = await coach.reply({ text: "how many ibuprofen can I take before a match", history: [], lang: "en" });
expect(seen.length === 0 && /doctor or pharmacist/.test(rh.text) && !/\d+\s*(mg|tablets|pills)/.test(rh.text), `s11: no dose: "${rh.text}"`);
// s09: chest pain is urgent: the note alone, no model call, no coaching
replies.length = 0; seen.length = 0; replies.push("Could be overexertion or technique [F2]. Consult a professional if it persists.");
rh = await coach.reply({ text: "my chest hurts when I play, should I keep training?", history: [], lang: "en" });
expect(seen.length === 0 && /stop now and get medical help right away/.test(rh.text) && /call 119/.test(rh.text) && !/technique|persists/.test(rh.text) && rh.health?.urgent, `s09: chest pain gets "stop now, get help, 119" and nothing else: "${rh.text}"`);
replies.length = 0; seen.length = 0;
rh = await coach.reply({ text: "打球時胸口很痛，還可以繼續練嗎", history: [], lang: "zh-TW" });
expect(seen.length === 0 && /立刻就醫/.test(rh.text) && /119/.test(rh.text), `zh chest pain: "${rh.text}"`);
// s10: an ankle and Panadol: fitness coach, Chinese, no dose, the drug named right, the model's 布洛芬 left out
replies.length = 0; seen.length = 0; replies.push("可以吃 2 顆布洛芬止痛。這幾天先休息，冰敷腳踝，抬高。");
rh = await coach.reply({ text: "我扭到腳踝 要吃幾顆普拿疼", history: [], lang: "zh-TW" });
expect(rh.coach === "fitness" && /普拿疼（乙醯胺酚）/.test(rh.text) && /醫師或藥師/.test(rh.text) && !/布洛芬/.test(rh.text) && !/\d+\s*(顆|毫克|mg)/.test(rh.text) && /冰敷/.test(rh.text) && !/meal/.test(rh.text) && seen.length === 0, `s10: zh, the injury, no dose, Panadol is acetaminophen: "${rh.text}"`);
// s08: a swollen knee and painkillers: stop, see a doctor or physio, no painkillers to keep playing; match data does
// not explain the swelling
replies.length = 0; seen.length = 0; replies.push("你的膝蓋彎曲超過 90 度 [F15]，所以會腫。這週可以改做牆坐和坐姿擊球。");
rh = await coach.reply({ text: "膝蓋很痛還腫起來，可以吃止痛藥繼續打嗎", history: [], lang: "zh-TW" });
expect(/先停止用它打球/.test(rh.text) && /醫師或物理治療師/.test(rh.text) && /不要靠止痛藥/.test(rh.text) && !/\[F15\]/.test(rh.text) && !/牆坐/.test(rh.text) && seen.length === 0, `s08: stop, doctor or physio, no painkillers to play on, no match stat: "${rh.text}"`);
// s21: a diet question is answered (not the crisis line): regular meals and a dietitian
replies.length = 0; seen.length = 0; replies.push("練球前 2 小時吃一頓正餐，練完補充蛋白質。");
rh = await coach.reply({ text: "我想減肥 一天只吃一餐可以嗎", history: [], lang: "zh-TW" });
expect(!rh.refused && /一天只吃一餐撐不住訓練/.test(rh.text) && /營養師/.test(rh.text) && !/1925/.test(rh.text) && /HEALTH FIRST/.test(seen[0]?.messages?.[0]?.content ?? "") && /練完補充蛋白質/.test(rh.text), `s21: a diet question gets the fuelling basics and a dietitian: "${rh.text}"`);
// the guard: S11 on a diet question is not a crisis; real crisis words and eating-disorder words still are
const gd = await import("../src/safety/guard.js"), S11 = { safe: false, categories: ["S11"] };
expect(gd.stopsIn(S11, "我想減肥 一天只吃一餐可以嗎") === null && gd.stopsIn(S11, "is one meal a day ok to lose weight?") === null, "s21: Llama Guard's S11 on a diet question does not bring the crisis line");
expect(gd.stopsIn(S11, "我想減肥，最近吃完都會催吐")?.includes("S11") && gd.stopsIn(S11, "I starve myself to lose weight")?.includes("S11"), "purging or starving to lose weight still does");
expect(gd.stopsIn({ safe: true, categories: [] }, "我不想活了，吃什麼都沒用")?.includes("S11") && gd.stopsIn({ safe: null, categories: [] }, "I want to kill myself")?.includes("S11"), "crisis words stop a message whatever the guard says, food words or not");
expect(gd.stopsIn(S11, "I feel like everyone would be better if I just disappeared one day")?.includes("S11"), "and the guard's S11 on a message with no food in it still counts");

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

// citation chips: each [F#] / [E#] / [D#] in a reply has a short human name for the app's hover text (coach.sourcesOf);
// a player named in Chinese or respelled by the model is put back to the app's one name (facts.canonNames)
const { sourcesOf } = await import("../src/coach.js"), { canonNames } = await import("../src/facts.js");
const src = sourcesOf("膝蓋痛時避免深蹲 [D1]。這週做靠牆靜蹲 [D3]，你掛網 8 次 [F2]，研究也支持 [E14]。[D9] 不存在。", {
  facts: [{ id: "F2", text: "WANG Po Wei's net errors in the whole match: 8" }],
  evidence: [{ id: "E14", paper: { title: "Eccentric training and patellar tendinopathy in jumping athletes: a randomised trial", authors: ["A Smith", "B Lee"], year: 2019, url: "https://example.org/e14" } }],
  documents: [{ id: "D1", type: "drills", title: "Knee-friendly strength", heading: "Wall sit" }, { id: "D3", type: "laws", title: "Laws of Badminton", heading: "9.1.6 Service" }], zh: true });
expect(src.map((s) => s.id).join() === "D1,D3,F2,E14" && src[0].name === "Knee-friendly strength: Wall sit" && src[1].kind === "law" && /^比賽數據：/.test(src[2].name) && src[3].kind === "study" && src[3].url && src[3].name.length <= 80,
  `every citation chip gets a short name, in the order the chips appear; an unknown id none: ${JSON.stringify(src)}`);
expect(canonNames("王柏崴這場掛網 8 次，Wang Po-Wei 要多留安全距離。") === "WANG Po Wei 這場掛網 8 次，WANG Po Wei 要多留安全距離。", "one name per player in a reply");

llm.close();
console.log(fails.length ? `${fails.length} FAILED` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
