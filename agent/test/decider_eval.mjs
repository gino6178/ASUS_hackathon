// Can Serve's decision model pick the court time for ShuttleCoach's booking agent? 120+ generated cases (a player with
// a profile and habits in words, and 3 or 4 court times that all work, fairest first, the first one proposed), each
// asked of:
//   - the 8B on the L4 (LLM_URL, as the booking agent would ask it: the same facts and options, one letter back), twice:
//     the options as listed, and the other times in reverse order (how often it agrees with itself)
//   - the decision model on the CPU (DECIDER_URL: decider/worker.py, Llama-3.2-1B-Serve-Decision-v4 int4), in Serve's
//     own prompt format (decider/prompt.py)
// Reports agreement, the picks' spread and latency p50/p95 for each. The switch (BOOKING_DECIDER) may only be on by
// default if agreement is at least 90% and the decision model is faster.
//   node test/decider_eval.mjs [--n 120] [--out file.json]
import fs from "node:fs";
import { caseOf, options } from "../src/decider/decider.js";

const arg = (k, d) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const N = +arg("n", 120), OUT = arg("out", null);
const LLM = (process.env.LLM_URL || "http://127.0.0.1:8000/v1").replace(/\/$/, ""), MODEL = process.env.LLM_MODEL || "qwen3-8b";
const DEC = (process.env.DECIDER_URL || "http://127.0.0.1:11447").replace(/\/$/, "");
// mulberry32: the same seed gives the same cases
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const r = rng(+arg("seed", 7)), pick = (xs) => xs[Math.floor(r() * xs.length)];
const VENUES = JSON.parse(fs.readFileSync(new URL("../src/venues.seed.json", import.meta.url), "utf8")).venues.map((v) => v.name);
const NAMES = ["Mei", "Kai", "Amy", "Ben", "Leo", "Hana", "Ren", "Yu-Ting", "Wei", "Chloe", "Jun", "Sara"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], FULL = { Sun: "Sunday", Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };
const HABITS = [
  (n) => `${n} prefers evenings.`, (n) => `${n} likes early weekend mornings.`, (n) => `${n} would rather start later in the evening.`, (n) => `${n} prefers weeknights to weekends.`,
  (n) => `${n} likes short trips.`, (n) => `${n} doesn't mind a longer trip for a good court.`, (n) => `${n} is flexible; early starts are fine.`, (n) => `${n} likes a late start at weekends.`,
  (n) => `${n} prefers playing at ${pick(VENUES)}.`, (n) => `${FULL[pick(DAYS)]} is best for ${n}.`, (n) => `${n} plays ${FULL[pick(DAYS)]} evenings by preference.`, (n) => `${n} wants to be home by 21:30 on weeknights.`,
];
const base = new Date("2026-12-08T12:00:00");
const ymd = (d) => d.toISOString().slice(0, 10);
function gen(k) {
  const name = pick(NAMES), format = pick(["singles", "doubles"]), hours = pick([1, 1.5, 2, 2]), n = 3 + (r() < 0.4 ? 1 : 0);
  const slots = [], seen = new Set();
  while (slots.length < n) {
    const d = new Date(base); d.setDate(d.getDate() + Math.floor(r() * 7)); const day = DAYS[d.getDay()], wk = day === "Sat" || day === "Sun";
    const h = wk ? 8 + Math.floor(r() * 12) : 17 + Math.floor(r() * 4), start = `${String(h).padStart(2, "0")}:${r() < 0.3 ? "30" : "00"}`;
    const key = `${ymd(d)} ${start}`; if (seen.has(key)) continue; seen.add(key);
    slots.push({ name: pick(VENUES), date: ymd(d), start, trip: 8 + Math.floor(r() * 40), day });
  }
  slots.sort((a, b) => a.trip - b.trip); // the booking agent's fairness: the shortest longest trip first
  const habits = [...new Set([pick(HABITS)(name), ...(r() < 0.5 ? [pick(HABITS)(name)] : [])])];
  const free = [...new Set(slots.map((s) => s.day))].map((d) => `${d} ${d === "Sat" || d === "Sun" ? "08-22" : "17-23"}`);
  const limit = r() < 0.15 ? "sore knee: no jump smashes" : null;
  return { k, c: caseOf({ name, format, hours, level: pick(["club", "club", "school"]), free, habits, limit, slots }) };
}
const cases = Array.from({ length: N }, (_, k) => gen(k));

// the 8B: the same facts, the options in the same letters, one letter back (reverse: the other times listed backwards)
async function askLLM(c, reverse = false) {
  const opts = options(c), byId = Object.fromEntries(c.offers.map((o) => [o.id, o])), shown = reverse ? [opts[0], ...opts.slice(1, -1).reverse(), opts.at(-1)] : opts;
  const say = (o) => (o.kind === "decline" ? `${c.name} can't play this week` : `${o.kind === "accept" ? "yes to " : ""}${byId[o.id].text}, trip ${byId[o.id].trip} min`);
  const msgs = [
    { role: "system", content: `You are ${c.name}'s booking agent. Every court time below fits ${c.name}'s calendar and the other players'. Choose the one ${c.name} would like best, judging by what you know of ${c.name} (their habits, their trips, their week). Answer with the option letter only.` },
    { role: "user", content: `${c.profile}\nGame: ${c.sport} ${c.format}, ${c.minutes} minutes. Proposed (the fairest trip for everyone): ${byId[c.cur].text}.\nOptions:\n${shown.map((o) => `${o.letter} = ${say(o)}`).join("\n")}\nAnswer:` },
  ];
  const t0 = Date.now();
  const res = await fetch(`${LLM}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: MODEL, messages: msgs, max_tokens: 4, temperature: 0 }) });
  const j = await res.json(), letter = (String(j.choices?.[0]?.message?.content ?? "").match(/\b([A-MZ])\b/) || [])[1] ?? null;
  return { pick: opts.find((o) => o.letter === letter) ?? null, ms: Date.now() - t0 };
}
async function askDecider(c) {
  const t0 = Date.now();
  const res = await fetch(`${DEC}/decide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c) });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error);
  return { pick: j.pick, ms: Date.now() - t0, modelMs: j.ms, tokens: j.tokens };
}

const rows = [];
await askDecider(cases[0].c); await askLLM(cases[0].c); // warm both
for (const { k, c } of cases) {
  const [a, a2, d] = [await askLLM(c), await askLLM(c, true), await askDecider(c)];
  const same = a.pick && d.pick && a.pick.letter === d.pick.letter;
  rows.push({ k, llm: a.pick?.letter ?? null, llmReversed: a2.pick?.letter ?? null, decider: d.pick.letter, p: d.pick.p, same, llmMs: a.ms, deciderMs: d.ms, deciderModelMs: d.modelMs, tokens: d.tokens });
  if (k % 20 === 0) console.log(`${k}: 8B ${a.pick?.letter} (${a.ms} ms) · 8B reversed ${a2.pick?.letter} · 1B ${d.pick.letter} p=${d.pick.p} (${d.ms} ms) · ${c.profile.slice(0, 110)}`);
}
const pct = (xs, p) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const share = (key) => Object.fromEntries(Object.entries(rows.reduce((m, x) => ({ ...m, [x[key] ?? "none"]: (m[x[key] ?? "none"] || 0) + 1 }), {})).sort());
const agree = rows.filter((x) => x.same).length, self = rows.filter((x) => x.llm && x.llm === x.llmReversed).length, sure = rows.filter((x) => x.p >= 0.6);
const result = {
  n: rows.length, agreement: +(agree / rows.length).toFixed(3), llmSelfAgreement: +(self / rows.length).toFixed(3),
  agreementWhenSure: { threshold: 0.6, answered: sure.length, agreement: sure.length ? +(sure.filter((x) => x.same).length / sure.length).toFixed(3) : null },
  picks: { llm: share("llm"), decider: share("decider") },
  latencyMs: { llm: { p50: pct(rows.map((x) => x.llmMs), 0.5), p95: pct(rows.map((x) => x.llmMs), 0.95) }, decider: { p50: pct(rows.map((x) => x.deciderMs), 0.5), p95: pct(rows.map((x) => x.deciderMs), 0.95) },
    deciderForward: { p50: pct(rows.map((x) => x.deciderModelMs), 0.5), p95: pct(rows.map((x) => x.deciderModelMs), 0.95) } },
  promptTokens: { p50: pct(rows.map((x) => x.tokens), 0.5) },
};
result.passes = result.agreement >= 0.9 && result.latencyMs.decider.p50 < result.latencyMs.llm.p50;
console.log(JSON.stringify(result, null, 1));
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ ...result, rows, sample: cases.slice(0, 3).map((x) => x.c) }, null, 1));
process.exit(0);
