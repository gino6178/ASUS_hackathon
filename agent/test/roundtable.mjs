// Unit test of a round-table turn's number check, on a fake model server (no GPU needed): a missing fact id that
// the speaker's facts settle is added; anything else gets one rewrite with what was wrong; a turn that fails the
// rewrite too is dropped.
//   node test/roundtable.mjs
import http from "node:http";

const replies = [], seen = [];
const llm = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    seen.push(JSON.parse(b || "{}"));
    const text = replies.shift() ?? "nothing";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { completion_tokens: 10 } }));
  });
}).listen(0);
await new Promise((r) => llm.once("listening", r));
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;
const { speak, addMissingCites, langLine } = await import("../src/roundtable.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const facts = [{ id: "F7", text: "WANG Po Wei hit 24 winners." }, { id: "F8", text: "7 of his winners landed on the rear forehand." }];
const sheet = { facts, numbers: new Set([24, 7]) };
const say = async (...drafts) => { replies.length = 0; replies.push(...drafts); seen.length = 0; const r = await speak("tactics", sheet, "Your priority?", "", "argue for a priority"); return { r, calls: seen.length, last: seen.at(-1) }; };

// the citation fixer alone
let f = addMissingCites("He hit 24 winners, most of them to the rear. We drill the rear forehand.", sheet, "");
expect(f.added === 1 && f.text.includes("24 winners, most of them to the rear [F7]."), `a missing id is added when one fact holds the number: "${f.text}"`);
f = addMissingCites("他打了 24 個制勝球。", sheet, "");
expect(f.added === 1 && /24 個制勝球 \[F7\]。$/.test(f.text), `also in Chinese: "${f.text}"`);
f = addMissingCites("He hit 31 winners.", sheet, "");
expect(f.added === 0, "a number in no fact is not cited");
f = addMissingCites("He hit 24 winners [F8].", sheet, "");
expect(f.added === 0, "a number cited to the wrong fact is left for the rewrite");

// whole turns
let t = await say("He hit 24 winners [F7]; we drill the rear forehand.");
expect(t.r?.verified && t.calls === 1, "a correct draft passes with one call");
t = await say("He hit 24 winners from the rear court.");
expect(t.r?.verified && t.r.text.includes("[F7]") && t.calls === 1, "a missing id is fixed without a rewrite (no extra call)");
t = await say("He hit 31 winners [F7].", "He hit 24 winners [F7].");
const ask = t.last?.messages?.at(-1)?.content ?? "";
expect(t.r?.verified && t.calls === 2, "a wrong number gets one rewrite, which passes");
expect(/31 is not in the fact you cited/.test(ask) && /Rewrite your turn/.test(ask), `the rewrite says what was wrong: "${ask.slice(0, 120)}"`);
t = await say("He hit 31 winners.", "Still 31 winners.");
expect(t.r === null && t.calls === 2, "a turn that fails the rewrite too is dropped (two calls, no third)");
t = await say("Do 24 reps of rear-court footwork this week.", "Do 3 sets of rear-court footwork this week.");
expect(t.r?.verified && /drill count/.test(t.last?.messages?.at(-1)?.content ?? ""), "a match figure used as a drill count is rewritten with that reason");
const sys = seen[0]?.messages?.[0]?.content ?? "";
expect(/right after the number/.test(sys) && /rejected/.test(sys), "the prompt tells the coach to put the id right after every number");

// the interface language: the meeting is held in it
replies.length = 0; replies.push("他打了 24 個致勝球 [F7]，這週練後場正手。"); seen.length = 0;
const zt = await speak("tactics", sheet, "Your priority?", "", "argue for a priority", [], "zh-TW");
expect(zt?.verified && /Traditional Chinese as used in Taiwan/.test(seen[0]?.messages?.[0]?.content ?? ""), "a zh-TW meeting asks the coach to speak Traditional Chinese, and a Chinese turn is verified");
expect(/繁體中文/.test(seen[0]?.messages?.at(-1)?.content ?? ""), "and repeats it at the end of the request");
expect(/Speak English/.test(langLine("en")) && langLine(null) === "" && langLine("fr") === "", "English when asked; no language line when none is given");
replies.length = 0; replies.push("He hit 24 winners [F7]."); seen.length = 0;
await speak("tactics", sheet, "Your priority?", "", "argue for a priority");
expect(!/Traditional Chinese|Speak English/.test(seen[0]?.messages?.[0]?.content ?? ""), "without a language the prompt is unchanged");

llm.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
