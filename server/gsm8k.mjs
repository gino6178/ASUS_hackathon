// Accuracy check for a served model: the first N grade-school maths problems of GSM8K (test split), greedy, no thinking.
// Used to see whether a faster serving option (quantization, speculative decoding) changes the answers.
//   node server/gsm8k.mjs [N=200] [url=http://127.0.0.1:8000/v1] [model=qwen3-8b]     prints one JSON object
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const N = +(process.argv[2] || 200), URL_ = (process.argv[3] || "http://127.0.0.1:8000/v1").replace(/\/$/, ""), MODEL = process.argv[4] || "qwen3-8b";
const CACHE = path.join(os.homedir(), ".cache", "gsm8k_test.jsonl");
if (!fs.existsSync(CACHE)) {
  const r = await fetch("https://raw.githubusercontent.com/openai/grade-school-math/master/grade_school_math/data/test.jsonl");
  if (!r.ok) throw new Error(`GSM8K download failed: ${r.status}`);
  fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, await r.text());
}
const items = fs.readFileSync(CACHE, "utf8").trim().split("\n").slice(0, N).map((l) => JSON.parse(l));
const nums = (s) => (String(s).replace(/(\d),(\d{3})/g, "$1$2").match(/-?\d+(\.\d+)?/g) || []).map(Number);
const num = (s) => nums(s).at(-1) ?? null;
// the reply's answer: the first number after the last "Answer:", else the last number in the reply
const answerOf = (text) => { const i = text.toLowerCase().lastIndexOf("answer:"); return i >= 0 && nums(text.slice(i + 7)).length ? nums(text.slice(i + 7))[0] : num(text); };

const ask = async (it) => {
  const t = performance.now();
  const r = await fetch(`${URL_}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    model: MODEL, temperature: 0, max_tokens: 512, chat_template_kwargs: { enable_thinking: false },
    messages: [{ role: "user", content: `${it.question}\nSolve it step by step, then give the final answer on the last line as "Answer: <number>".` }] }) });
  const j = await r.json().catch(() => ({}));
  const text = j.choices?.[0]?.message?.content || "", got = answerOf(text), want = num(it.answer.split("####")[1]);
  const ok = got !== null && Math.abs(got - want) < 1e-6;
  if (!ok) console.error(JSON.stringify({ want, got, finish: j.choices?.[0]?.finish_reason, tail: text.slice(-160) })); // wrong answers, for checking the parser
  return { ok, err: r.ok ? null : JSON.stringify(j).slice(0, 200),
    tokens: j.usage?.completion_tokens || 0, s: (performance.now() - t) / 1000 };
};

// one user on real text: what speculative decoding is for (random-token benchmarks give drafts nothing to match)
const solo = [];
for (const it of items.slice(0, 10)) solo.push(await ask(it));
const soloTok = solo.reduce((a, r) => a + r.tokens, 0), soloS = solo.reduce((a, r) => a + r.s, 0);

const t0 = performance.now(), rows = new Array(items.length);
let next = 0;
async function worker() { while (next < items.length) { const i = next++; rows[i] = await ask(items[i]); } }
await Promise.all(Array.from({ length: 16 }, worker));
const s = (performance.now() - t0) / 1000, tokens = rows.reduce((a, r) => a + r.tokens, 0), errs = rows.filter((r) => r.err);
console.log(JSON.stringify({ n: rows.length, correct: rows.filter((r) => r.ok).length, accuracy: +(rows.filter((r) => r.ok).length / rows.length).toFixed(3),
  errors: errs.length, firstError: errs[0]?.err ?? null, seconds: +s.toFixed(1), output_tokens: tokens, tok_s_16_users: +(tokens / s).toFixed(1),
  single_user: { requests: solo.length, tok_s: +(soloTok / soloS).toFixed(1), mean_s: +(soloS / solo.length).toFixed(2) } }));
