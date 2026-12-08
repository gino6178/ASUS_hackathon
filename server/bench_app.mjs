// Application-level benchmark of the ShuttleCoach backend: coach chat through the agent gateway (sequential and
// concurrent), and the embedding server the knowledge base uses. Prints one JSON object.
//   node server/bench_app.mjs [gateway=http://127.0.0.1:8787] [embed=http://127.0.0.1:8001/v1] [embedModel=qwen3-embedding]
const G = (process.argv[2] || "http://127.0.0.1:8787").replace(/\/$/, "");
const E = (process.argv[3] || "http://127.0.0.1:8001/v1").replace(/\/$/, "");
const EM = process.argv[4] || "qwen3-embedding";
const ROUNDS = +(process.env.ROUNDS || 3);

const QUESTIONS = {
  fitness: "My legs feel heavy late in the third game. What should I change in my training this week?",
  tactics: "Why do I keep losing points at the net?",
  technique: "How can I make my backhand clear reach the back line?",
  analyst: "Which numbers from this match should I worry about most?",
};

const post = async (url, body) => {
  const t0 = performance.now();
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${url} ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return { ms: performance.now() - t0, j };
};
const chat = async (coach) => {
  const { ms, j } = await post(`${G}/api/chat`, { coach, message: QUESTIONS[coach], history: [] });
  return { coach, ms: Math.round(ms), llm_s: j.timing?.seconds ?? null, tok_s: j.timing?.tokens_per_s ?? null, chars: (j.text || "").length, ok: !!j.text };
};
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length), p50: q(0.5), p90: q(0.9), max: s[s.length - 1] };
};

const out = { when: new Date().toISOString(), gateway: G };
out.status = await fetch(`${G}/api/status`).then((r) => r.json()).then((s) => s.llm);

await chat("tactics"); // warm-up
const seq = [];
for (let i = 0; i < ROUNDS; i++) for (const c of Object.keys(QUESTIONS)) seq.push(await chat(c));
out.chat_sequential = { per_request: seq, latency_ms: stats(seq.map((x) => x.ms)),
  tokens_per_s: stats(seq.filter((x) => x.tok_s).map((x) => x.tok_s)), all_answered: seq.every((x) => x.ok) };

out.chat_concurrent = [];
for (const n of [4, 8]) {
  const coaches = Array.from({ length: n }, (_, i) => Object.keys(QUESTIONS)[i % 4]);
  const t0 = performance.now(), rs = await Promise.all(coaches.map(chat));
  out.chat_concurrent.push({ users: n, wall_ms: Math.round(performance.now() - t0), latency_ms: stats(rs.map((x) => x.ms)), all_answered: rs.every((x) => x.ok) });
}

const texts = Array.from({ length: 32 }, (_, i) => `Finding ${i}: players who recover to the base within 0.6 s after a net shot concede fewer smashes.`);
await post(`${E}/embeddings`, { model: EM, input: texts.slice(0, 2) });
const emb = [];
for (let i = 0; i < 5; i++) emb.push((await post(`${E}/embeddings`, { model: EM, input: texts })).ms);
const one = [];
for (let i = 0; i < 10; i++) one.push((await post(`${E}/embeddings`, { model: EM, input: ["How do I stop losing net rallies?"] })).ms);
out.embeddings = { batch32_ms: stats(emb), texts_per_s: Math.round(32 / (stats(emb).mean / 1000)), single_query_ms: stats(one) };

console.log(JSON.stringify(out, null, 2));
