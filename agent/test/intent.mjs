// Regression test for how a free-text Telegram message is filed: a game or court request must reach the booking
// agent, a calendar entry must stay a calendar entry, and a question about playing stays a question.
// The first part checks the rules alone (no model); the second runs life.read() on the local model when one answers.
//   node test/intent.mjs            (LLM_URL defaults to http://127.0.0.1:8000/v1; RULES_ONLY=1 skips the model)
const { playCue, read, onNamedDay, ymd } = await import("../src/life.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };

// the five game requests from the realistic-usage study (docs/usersim_b70.md); the first three were filed as
// calendar entries before this fix (coach, knee rehab, school player)
const PLAY = [
  "週六晚上 doubles with Amy and Ben, 8點到10點, 幫我找場地",
  "週六晚上想約 Amy 和 Ben 打雙打，輕鬆一點就好，不要衝刺也不要跳高，可以幫我找場地嗎？",
  "週六晚上想跟隊上朋友打雙打 Amy Ben Chris 應該可以 幫我找場地 七點到九點",
  "週六晚上8點左右 想打雙打 找 Amy 跟 Ben 附近有場地嗎",
  "週六晚上想打雙打 找Amy同Ben 兩個鐘 場地幫我揾一下",
  "I want to play doubles with Amy and Ben on Saturday evening",
  "Can we play singles with Carl tomorrow evening",
  "Find us a court on Sunday morning, doubles with Amy",
  "這週末想約 Amy 打單打",
];
// calendar entries: never a game request
const EVENT = [
  "週三 19:00 球隊練習",
  "club training Wed 19:00-21:00",
  "明天晚上7點半到9點 委員會開會 幫我放到行事曆",
  "明天 Friday 15:00-17:00 squad planning meeting 幫我加到行事曆",
  "幫我加行事曆 明天 8:30-10:30 數學考",
  "麻煩幫我記一下：明天晚上 6:30 到 7:00 要去復健門診，請排進行事曆，謝謝",
  "週六下午兩點有比賽",
];
// questions or remarks about playing: for the coaches, not the booking agent
const NOT_PLAY = [
  "Coach Lin 週六雙打我站後場會不會太累？ 我比較喜歡站前",
  "左膝下午有點緊 晚上還能打雙打嗎 要不要先冰敷 還是休息",
  "早 今天晚上要打雙打 早餐吃什麼 才不會晚上沒力",
  "還好啦 大家玩得很開心 週六 Amy 會來",
  "今晚有人說場地太暗 這個要找誰？",
  "Did 90 minutes of smash training today, my right knee is a bit sore",
  "Should I play doubles tonight with my sore knee?",
];

console.log("rules (no model)");
for (const t of PLAY.slice(0, 5)) expect(playCue(t) !== null, `game request is caught by the rules: ${t}`);
for (const t of EVENT) expect(playCue(t) === null, `calendar entry is not a game request: ${t}`);
for (const t of NOT_PLAY.filter((x) => !/should i play/i.test(x))) expect(playCue(t) === null, `remark or question is not a game request: ${t}`);
// a named weekday wins over a wrong date from the model
const thu = new Date("2026-11-19T10:00"), ev = (date) => ({ date, start: "19:00", title: "club training", kind: "training" });
expect(onNamedDay(ev("2026-11-23"), "I have club training on Wednesday from 19:00 to 21:00", thu).date === "2026-11-25", "a Wednesday entry filed on a Monday moves to Wednesday 2026-11-25");
expect(onNamedDay(ev("2026-11-23"), "週三 19:00 球隊練習", thu).date === "2026-11-25", "週三 is Wednesday too");
expect(onNamedDay(ev("2026-11-25"), "club training Wed 19:00", thu).date === "2026-11-25", "a right date is kept");
expect(onNamedDay(ev("2026-12-02"), "club training next week Wednesday", thu).date === "2026-12-02", "next week is left to the model");
expect(onNamedDay(ev("2026-11-20"), "明天 Friday 15:00-17:00 squad planning meeting", thu).date === ymd(new Date("2026-11-20T12:00")), "tomorrow, Friday, stays Friday");

if (process.env.RULES_ONLY !== "1") {
  const url = (process.env.LLM_URL || "http://127.0.0.1:8000/v1").replace(/\/$/, "");
  const up = await fetch(url + "/models", { signal: AbortSignal.timeout(3000) }).then((r) => r.ok).catch(() => false);
  if (!up) { console.log(`\nmodel at ${url} not reachable: the model part is skipped`); }
  else {
    console.log("\nwith the local model (life.read)");
    for (const t of PLAY) { const r = await read(t); expect(r.intent === "play", `-> play (${r.intent}${r.play ? `, ${r.play.format}, ${r.play.friends.join("/") || "no friends named"}` : ""}): ${t}`); }
    for (const t of EVENT) { const r = await read(t); expect(r.intent === "event", `-> event (${r.intent}): ${t}`); }
    for (const t of NOT_PLAY) { const r = await read(t); expect(r.intent !== "play", `-> not play (${r.intent}): ${t}`); }
  }
}
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
