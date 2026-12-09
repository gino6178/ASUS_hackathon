// Unit test of a round-table turn's number check, on a fake model server (no GPU needed): a missing fact id that
// the speaker's facts settle is added; anything else gets one rewrite with what was wrong; a turn that fails the
// rewrite too is dropped.
//   node test/roundtable.mjs
import http from "node:http";

const replies = [], seen = [];
// script: when set, the fake model answers by who is asked (the system prompt) instead of from the queue, so the
// meeting's turns asked at the same time get their own answers in any order
let script = null;
const llm = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    if (!req.url.endsWith("/chat/completions")) { res.writeHead(503); return res.end(); } // no embedding or reranking server
    seen.push(JSON.parse(b || "{}"));
    const text = script ? script(seen.at(-1)) : replies.shift() ?? "nothing";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { completion_tokens: 10 } }));
  });
}).listen(0);
await new Promise((r) => llm.once("listening", r));
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;
// no embeddings or reranker (they answer 503): the drill library is searched by keyword
process.env.EMBED_URL = process.env.RERANK_URL = `http://127.0.0.1:${llm.address().port}/v1`;
process.env.GUARD = "off"; // the safety guards have their own suite (guard.mjs)
const { speak, addMissingCites, langLine, meet, planCheck } = await import("../src/roundtable.js");
const { zhFix, unleak, unsafeFor, lowerInjury } = await import("../src/coachtext.js");
const JUMPY_OR = (t, knee) => unsafeFor(t, knee).length > 0;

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

// ---- the text checks (coachtext.js), on what the live audit saw in a zh-TW meeting ----
let z = zhFix("這週 drill 是 Split step timing drill，練 read-and-react against the block，毎組 3 分鐘，2 个 shuttle。", ["WANG Po Wei"]);
expect(!z.latin.length && !z.kana && !/[A-Za-z]/.test(z.text) && /啟動步/.test(z.text) && /判斷反應/.test(z.text) && /每組/.test(z.text) && /個/.test(z.text), `English drill names, 毎 and 个 become Taiwan Chinese: "${z.text}"`);
z = zhFix("對 WANG Po Wei 需要 3.47 m/s [F4]，[D2] 的練習。", ["WANG Po Wei"]);
z = { ...z, grade: zhFix("最弱的一拍評分為 C [F3]，B+ 以上才算好。").text };
expect(z.grade.includes("評分為 C [F3]") && z.grade.includes("B+"), `a stroke's grade letter stays: "${z.grade}"`);
expect(!z.latin.length && z.text.includes("WANG Po Wei") && z.text.includes("3.47 m/s") && z.text.includes("[F4]") && z.text.includes("[D2]"), `names, units and ids stay: "${z.text}"`);
z = zhFix("加上 video trimming の練習。", []);
expect(z.latin.join() === "video,trimming" && z.kana === 1, `a word the glossary does not know, and kana, are reported: ${z.latin} ${z.kana}`);
let u = unleak("今天開會談這場比賽。請每位教練提出一個重點，用數字加上 [F#] 來說明。");
expect(u.text === "今天開會談這場比賽。" && u.dropped === 1, `a repeated instruction is left out: "${u.text}"`);
expect(unleak("Each coach, one priority, please; every number with its fact id.").text === null, "also in English");
const kneeZh = "週日練完右膝痠痛，這週避免跳躍訓練。", kneeEn = "Right knee was sore after Sunday's session. Avoid jump training this week.";
expect(lowerInjury(["本季目標：後場防守", kneeZh]) === kneeZh && lowerInjury([kneeEn]) === kneeEn && lowerInjury(["Trains three times a week."]) === null, "a sore knee is found in the memory in Chinese and in English");
expect(unsafeFor("保持腿部爆發力訓練。", kneeZh).length === 1 && unsafeFor("Keep the explosive leg power work.", kneeEn).length === 1, "腿部爆發力 / explosive leg power for a sore knee is unsafe");
expect(!unsafeFor("保持腿部力量訓練，但避免跳躍動作。", kneeZh).length && !unsafeFor("No jumping this week: isometric holds instead.", kneeEn).length, "with a note that it is left out, it is not");

// ---- whole meetings with a sore knee in the memory, a model that misbehaves, in both languages ----
const tables = [];
const meeting = (lang) => {
  const zh = lang === "zh-TW";
  return (body) => {
    const sys = body.messages[0].content, last = body.messages.at(-1).content, again = /^Rewrite your turn/.test(last);
    if (/^You are Coach Ren, fitness coach\. The player's memory/.test(sys)) return zh ? '{"with": null, "why": ""}' : '{"with": "technique", "why": "net work"}'; // zh: no conflict seen; en: the wrong request
    if (/^You are the Head Coach chairing/.test(sys)) { tables.push(body); return zh
      ? '{"ruling": "膝蓋優先。保持腿部爆發力。", "verdicts": {"tactics": "modified", "technique": "kept", "analyst": "kept", "fitness": "kept"}, "notes": {"tactics": "70% 強度", "technique": "網前 drills", "analyst": "判斷反應", "fitness": "腿部爆發力"}}'
      : '{"ruling": "Knee first. Keep the explosive leg power.", "verdicts": {"tactics": "modified", "technique": "kept", "analyst": "kept", "fitness": "kept"}, "notes": {"tactics": "70% pace", "technique": "net drills", "analyst": "read the block", "fitness": "explosive leg power"}}'; }
    if (/^You are Head Coach at/.test(sys)) return zh ? "今天開會談這場比賽。請每位教練提出一個重點，用數字加上 [F#] 來說明。" : "Today we look at the match. Each coach: one priority, every number with its fact id [F#].";
    if (/^You are Coach Lin/.test(sys)) return /Challenged|challenged your request/.test(last) ? (zh ? "同意，改成 70% 強度，不要跳。" : "Agreed: 70% pace, no jumping.") : zh ? "2 个後場正手失分 [F1]；這週 drill 是 Split step timing drill，毎組 3 分鐘。" : "2 winners landed in the rear forehand [F1]; this week two smash-defence blocks with split-steps.";
    if (/^You are Coach Kai/.test(sys)) return zh ? "8 次掛網 [F2]，這週練 net kill 和 shuttle 控制。" : "8 of the 41 own errors went into the net [F2]; net kill and lift this week.";
    if (/^You are Coach Ren/.test(sys)) return /Challenge Coach/.test(last) ? (zh ? "Lin 教練，右膝痠痛，這個練習用 70% 強度，不要跳。" : "Lin, the knee is sore: 70% pace from a low base, no jumping.") : zh ? "負荷最大的是股四頭肌 [F3]；這週練腿部爆發力，加跳箱。" : "The quadriceps carry the most load [F3]; this week explosive leg power with box jumps.";
    if (/^You are Coach Ada/.test(sys)) return again ? "對擋網需要 3.47 m/s [F4]，練判斷反應，加 video trimming。" : zh ? "對 block 需要 3.47 m/s [F4]，練 read-and-react against the block，加 video trimming。" : "Against the block he needs 3.47 m/s [F4]; read-and-react against the block.";
    return "nothing";
  };
};
const briefsB = {
  tactics: { facts: ["2 of the 9 winners JEON Hyeok Jin hit landed in the rear forehand"], ask: "two smash-defence blocks into the rear forehand, with split-steps and fast lunges" },
  technique: { facts: ["8 of the 41 own errors went into the net"], ask: "net kill and net lift aiming for a 30 cm margin over the tape" },
  fitness: { facts: ["the muscles that carry the most load are the quadriceps, calves, glutes"], ask: "leg power for the first step" },
  analyst: { facts: ["against the block WANG Po Wei needs 3.47 m/s and is stretched 45% of the time"], ask: "read-and-react against the block: the coach feeds it, first step on contact" },
};
const stakesB = [{ owner: "fitness", ask: "Leg power: quadriceps", stake: 6, unit: "lost in 15+ shots" }, { owner: "technique", ask: "Net-margin work", stake: 8, unit: "own net errors" }];
for (const [lang, knee] of [["zh-TW", kneeZh], ["en", kneeEn]]) {
  const zh = lang === "zh-TW", memory = [zh ? "本季目標：後場防守多贏一些回合。" : "Goal for this season: win more rallies from rear-court defence.", knee];
  script = meeting(lang); seen.length = 0; tables.length = 0;
  const m = await meet({ event: "Thailand Masters 2025 · R32", player: "WANG Po Wei", side: "B", opponent: "JEON Hyeok Jin", memory, briefs: briefsB, stakes: stakesB, lang });
  const all = m.talk.map(([w, t]) => `${w}: ${t}`).join("\n");
  const left = planCheck(m, { memory, lang, allow: ["WANG Po Wei", "JEON Hyeok Jin", "Thailand", "Masters", "R32"] });
  expect(!left.length, `${lang}: the finished plan passes every check (no jumping for the sore knee, ${zh ? "Chinese only, " : ""}no repeated instructions): ${JSON.stringify(left)}`);
  expect(!/\[F#\]|fact id/.test(all) && /開會|look at the match/.test(m.talk[0][1]), `${lang}: the chair's echoed instruction is left out, the rest of its turn stays: "${m.talk[0][1]}"`);
  expect(m.verdicts.fitness.verdict !== "kept" && !unsafeFor(m.verdicts.fitness.note, knee).length && !unsafeFor(m.talk.at(-1)[1], knee).length, `${lang}: the ruling does not keep explosive leg work (fitness ${m.verdicts.fitness.verdict}: "${m.verdicts.fitness.note}"; "${m.talk.at(-1)[1]}")`);
  const ren = m.talk.find(([w, , mt]) => w === "fitness" && mt.coach);
  expect(ren && !JUMPY_OR(ren[1], knee) && /等長|isometric/.test(ren[1]), `${lang}: Ren's own priority respects the knee: "${ren?.[1]}"`);
  const renSys = seen.find((b) => /^You are Coach Ren \(fitness\) at/.test(b.messages[0].content) && /argue|drill you want/.test(b.messages.at(-1).content));
  expect(renSys && renSys.messages[0].content.includes(knee) && /low-load/.test(renSys.messages.at(-1).content), `${lang}: the knee memory reaches the fitness coach's prompt and its request is the low-load one`);
  expect(tables[0]?.messages[0].content.includes(knee) && tables[0]?.messages[1].content.includes("Player: WANG Po Wei"), `${lang}: the knee memory and the player reach the head coach's ruling`);
  expect(m.talk.find(([, , mt]) => mt.conflict)?.[2].conflict[1] === "tactics", `${lang}: the request with split-steps (tactics) is challenged for the knee, though the model saw ${zh ? "no conflict" : "one in the net drill"}`);
  expect(m.title === (zh ? "未來 7 天 · WANG Po Wei" : "Next 7 days · WANG Po Wei") && m.player === "WANG Po Wei" && m.side === "B", `${lang}: the plan is titled for the player the page named: "${m.title}"`);
  expect(seen.filter((b) => / at a badminton coaching staff meeting about WANG Po Wei's match against JEON Hyeok Jin/.test(b.messages[0].content)).length >= 5, `${lang}: every coach is told whose match it is`);
  if (zh) expect(/啟動步|判斷反應|撲球/.test(all) && !/[A-Za-z]{3,}/.test(all.replace(/WANG Po Wei|JEON Hyeok Jin|Thailand|Masters|Lin|Kai|Ren|Ada|m\/s|head|tactics|technique|fitness|analyst/g, "")), `zh: drill names in Chinese, no English left:\n${all}`);
}
// with a side and no name, the name is that side's in the sample match; with neither, nobody is assumed
script = meeting("en"); seen.length = 0;
let m2 = await meet({ event: "Thailand Masters 2025 · R32", side: "B", memory: [], briefs: briefsB, stakes: [], lang: "en" });
expect(m2.player === "WANG Po Wei" && m2.opponent === "JEON Hyeok Jin" && m2.title === "Next 7 days · WANG Po Wei", `side B with no name: WANG Po Wei, not side A (${m2.title})`);
m2 = await meet({ event: "Thailand Masters 2025 · R32", memory: [], briefs: briefsB, stakes: [], lang: "en" });
expect(m2.player === null && m2.title === "Next 7 days · the player" && !seen.some((b) => /JEON Hyeok Jin's match/.test(b.messages[0].content)), `no player and no side: "the player", never side A (${m2.title})`);
// a red flag in the memory (redflags.js, the same rules as every coach): every turn is told, and the ruling ends with
// the staff's note in the meeting's language
script = meeting("zh-TW"); seen.length = 0;
m2 = await meet({ event: "Thailand Masters 2025 · R32", player: "WANG Po Wei", side: "B", memory: ["昨天左腳踝扭到，現在腫起來"], briefs: briefsB, stakes: [], lang: "zh-TW" });
expect(/醫師或物理治療師/.test(m2.talk.at(-1)[1]) && m2.talk.at(-1)[2].health?.includes("swelling") && seen.filter((b) => /HEALTH FIRST/.test(b.messages[0].content)).length >= 5, `a swollen ankle in the memory: every turn told, the ruling ends with the note: "${m2.talk.at(-1)[1]}"`);

// ---- the turn checks (verify.turnCheck) and one name per player, as the review saw them in a zh-TW meeting ----
const { turnCheck } = await import("../src/verify.js");
const { canonNames } = await import("../src/facts.js");
const lin = [{ id: "F1", text: "2 of the 9 winners JEON Hyeok Jin hit landed in the rear forehand" }];
expect(turnCheck("WANG Po Wei 在後場正手被打了 2 個致勝球 [F1]，這週練接殺防守和後場移位。", { lang: "zh-TW", facts: lin, trivial: true, allow: ["WANG Po Wei"] }).some((x) => x.kind === "trivial")
  && !turnCheck("JEON Hyeok Jin 的 9 個致勝球裡有 2 個落在後場正手 [F1]，這週練接殺防守和後場移位。", { lang: "zh-TW", facts: lin, trivial: true, allow: ["JEON Hyeok Jin"] }).length,
  "a priority on 2 winners when its fact counts 9 is trivial; the same fact led by the 9 is not");
expect(turnCheck("同意。", { lang: "zh-TW" }).some((x) => x.kind === "short") && turnCheck("Net kill and net lift aiming for a 30 cm margin over the tape [F2]", { lang: "en" }).length === 0
  && turnCheck("Agreed: 70% pace.", { lang: "en" }).some((x) => x.kind === "short"), "a turn under the minimum length is short (zh-TW 10 Chinese characters, English 4 words)");
expect(turnCheck("網前練習瞄準網帶上方 30 cm 的安全距離 over the tape [F2]。", { lang: "zh-TW" }).some((x) => x.kind === "english" && /over/.test(x.text)), "English left in a zh-TW turn is found");
expect(canonNames("王柏崴的網前失誤最多，Wang Po-Wei 要多練，對手全赫進。") === "WANG Po Wei 的網前失誤最多，WANG Po Wei 要多練，對手 JEON Hyeok Jin。", `one name per player: "${canonNames("王柏崴的網前失誤最多，Wang Po-Wei 要多練，對手全赫進。")}"`);
// a whole zh-TW meeting where the model names the player in Chinese in one turn, leaves a bare id and an English
// fragment in another, and gives a trivial figure in a third: names put back, ids bracketed, the rest rewritten or dropped
script = (body) => {
  const sys = body.messages[0].content, again = /^Rewrite your turn/.test(body.messages.at(-1).content);
  if (/^You are Coach Ren, fitness coach\. The player's memory/.test(sys)) return '{"with": null, "why": ""}';
  if (/^You are the Head Coach chairing/.test(sys)) return '{"ruling": "先顧好網前，再處理後場。四個目標各由一位教練負責。", "verdicts": {"tactics": "kept", "technique": "kept", "analyst": "kept", "fitness": "kept"}, "notes": {"tactics": "後場防守", "technique": "網前安全距離", "analyst": "判斷反應", "fitness": "腿部肌力"}}';
  if (/^You are Head Coach at/.test(sys)) return "今天開會談王柏崴對全赫進的比賽，每位教練提出一個重點。";
  if (/^You are Coach Lin/.test(sys)) return again ? "全赫進的 9 個致勝球裡有 2 個落在後場正手 [F1]，這週練接殺防守和後場移位。" : "王柏崴後場正手被打了 2 個致勝球 [F1]，這週練接殺防守。";
  if (/^You are Coach Kai/.test(sys)) return again ? "41 次失誤裡有 8 次掛網 F2，這週練網前小球，過網多留一點安全距離。" : "網前練習 over the tape F2";
  if (/^You are Coach Ren/.test(sys)) return "負荷最大的是股四頭肌、小腿和臀部 [F3]，這週做低負荷的腿部肌力訓練。";
  if (/^You are Coach Ada/.test(sys)) return "對擋網 Wang Po-Wei 需要 3.47 m/s [F4]，被拉開 45% [F4]，這週練判斷反應。";
  return "nothing";
};
seen.length = 0;
const m3 = await meet({ event: "Thailand Masters 2025 · R32", player: "WANG Po Wei", side: "B", opponent: "JEON Hyeok Jin", memory: ["本季目標：後場防守多贏一些回合。"], briefs: briefsB, stakes: [], lang: "zh-TW" });
const all3 = m3.talk.map(([, t]) => t).join("\n");
expect(!/王柏崴|全赫進|Wang Po-Wei/.test(all3) && /WANG Po Wei/.test(all3), `zh-TW: one name per player in every turn (the app's): ${m3.talk.map(([w, t]) => `${w}: ${t}`).join(" | ")}`);
const kai = m3.talk.find(([w, , mt]) => w === "technique" && mt.coach), linT = m3.talk.find(([w, , mt]) => w === "tactics" && mt.coach);
expect(kai && /\[F2\]/.test(kai[1]) && !/over|tape/.test(kai[1]) && kai[2].llm, `the English fragment with a bare id is rewritten, the id in brackets: "${kai?.[1]}"`);
expect(linT && /9 個致勝球/.test(linT[1]) && linT[2].llm, `the trivial figure is rewritten to lead with the larger one: "${linT?.[1]}"`);
expect(m3.sources?.some((s) => s.id === "F1" && /Match data|比賽數據/.test(s.name)) && m3.names?.player === "WANG Po Wei", "the result names every citation's source (sources) and the one name per player (names)");
script = null;

llm.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
