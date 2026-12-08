// Retrieval test for the document corpus (src/rag.js): 20 hand-written questions, in English and in Traditional
// Chinese, each with the passages that answer it. Scores keyword search alone, vector search alone, the two fused,
// and fused + reranker (hit@1, hit@3, MRR@5, latency); then checks the [D#] citation rules of the verifier and, when
// the local model answers, that a coach cites a document for a rules question and passes the verifier.
//   node test/rag.mjs        (EMBED_URL, RERANK_URL and LLM_URL as for the gateway; build the index first:
//                             node scripts/build_rag.mjs)
const rag = await import("../src/rag.js");
const { check } = await import("../src/verify.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };

// what answers each question: a test on the chunk (document id and section heading)
const law = (n) => (c) => /^bwf-laws/.test(c.doc) && new RegExp(`^Law ${n}\\.`).test(c.heading);
const drill = (...names) => (c) => c.doc === "drills" && names.some((n) => c.heading.startsWith(n));
const foods = (tag) => (c) => c.doc === "tfda-foods" && c.heading.includes(tag);
const rules = (h) => (c) => c.doc === "venue-rules" && c.heading.startsWith(h);
const KNEE = drill("Knee-friendly session plan", "Isometric wall sit", "Spanish squat", "Lunge with control", "Step-down control");
const NET = drill("Net lift and net kill", "Net shot spin", "Net kill reaction");
const Q = [
  ["How high can the shuttle be when I serve?", law(9)],
  ["發球時球的高度限制是多少？", law(9)],
  ["How many points do you need to win a game?", law(7)],
  ["一局打幾分？20平之後怎麼算？", law(7)],
  ["Is it a fault if my racket touches the net during a rally?", law(13)],
  ["第三局什麼時候換邊？", law(8)],
  ["How long is the break between games?", law(16)],
  ["My right knee is sore. What can I still train this week?", KNEE],
  ["膝蓋痛的時候還可以做什麼訓練？", KNEE],
  ["How do I stop making so many errors at the net?", NET],
  ["網前失誤太多要怎麼練？", NET],
  ["A drill to make my first step faster", drill("Split step timing", "Six-corner footwork")],
  ["雙打輪轉怎麼跑位？", drill("Doubles rotation")],
  ["What should I eat a couple of hours before training?", drill("Fuelling around training")],
  ["Which foods are high in protein for recovery?", foods("protein-rich")],
  ["哪些食物蛋白質比較高？", foods("protein-rich")],
  ["Which sports centre is in Da'an?", (c) => c.doc === "venues" && /Da'an/.test(c.text)],
  ["How long is the court held before I have to confirm the booking?", rules("How a booking works")],
  ["運動中心幾點開到幾點？場地費多少？", rules("Opening hours")],
  ["How should I warm up before playing?", drill("Warm-up before play")],
];

const byId = new Map(rag.chunks().map((c) => [c.id, c]));
async function score(label, opts) {
  let h1 = 0, h3 = 0, mrr = 0; const ms = [], rr = [], miss = [];
  for (const [q, ok] of Q) {
    const hits = await rag.search(q, { k: 5, types: ["laws", "drills", "foods", "venue"], ...opts });
    const r = hits.findIndex((h) => ok(byId.get(h.id)));
    if (r === 0) h1++; if (r >= 0 && r < 3) h3++; if (r >= 0) mrr += 1 / (r + 1); else miss.push(q);
    ms.push(hits.ms.total); rr.push(hits.ms.rerank);
  }
  const n = Q.length, med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  console.log(`  ${label.padEnd(22)} hit@1 ${(h1 / n).toFixed(2)}  hit@3 ${(h3 / n).toFixed(2)}  MRR@5 ${(mrr / n).toFixed(2)}  median ${med(ms)} ms (rerank ${med(rr)} ms), max ${Math.max(...ms)} ms${miss.length ? `\n    missed: ${miss.join(" | ")}` : ""}`);
  return { hit1: h1 / n, hit3: h3 / n, mrr: mrr / n };
}

console.log(`corpus: ${JSON.stringify(rag.stats().types)}`);
const vectors = rag.chunks().filter((c) => c.vec).length;
console.log(`\nretrieval, ${Q.length} questions (${Q.filter(([q]) => /[一-鿿]/.test(q)).length} in Chinese)`);
const kw = await score("keyword (BM25)", { mode: "keyword", rerank: false });
expect(kw.hit3 >= 0.6, `keyword search alone finds the answer in the top 3 for most questions (${kw.hit3.toFixed(2)})`);
if (vectors) {
  const vec = await score("vector", { mode: "vector", rerank: false });
  const fused = await score("hybrid (RRF)", { rerank: false });
  const re = await score("hybrid + rerank", {});
  expect(fused.hit3 >= Math.max(kw.hit3, vec.hit3) - 0.05, "fusion is at least as good as either list alone (within one question)");
  expect(re.hit3 >= 0.85 && re.hit1 >= 0.7, `hybrid + rerank: hit@3 ${re.hit3.toFixed(2)}, hit@1 ${re.hit1.toFixed(2)}`);
  const off = await rag.search("What is the capital of France?", { k: 3, types: ["laws", "drills", "foods", "venue"] });
  console.log(`  off-topic question: ${off.length} hits (${off.map((h) => `${h.id} ${h.rerank ?? h.cos}`).join(", ") || "none"})`);
  expect(off.length <= 1, "an off-topic question brings back at most one document");
} else console.log("  (no vectors in the index: run node scripts/build_rag.mjs with the embedding server up for the vector, hybrid and rerank scores)");

console.log("\nfood lookup for the pantry");
for (const [item, want] of [["eggs", "protein"], ["chicken breast", "protein"], ["rice", "carbs"], ["地瓜", "carbs"], ["tofu", "protein"], ["bananas", "carbs"], ["peanut butter", "fat"]]) {
  const r = rag.foodLookup(item);
  expect(r?.tag === want, `${item} -> ${r ? `${r.zh} ${r.en}` : "nothing"} (${r?.tag})`);
}

console.log("\n[D#] citations in the verifier");
const sheet = { facts: [{ id: "F4", text: "You made 14 net errors in the whole match." }], numbers: new Set([14]) };
const serve = await rag.search("How high can the shuttle be when I serve?", { k: 3, types: ["laws"] });
const ref = rag.reference(serve.filter((h) => /1\.15/.test(h.text)).slice(0, 1), "How high can the shuttle be when I serve?");
console.log(`  laws found: ${serve.map((h) => h.id).join(", ")}\n  ${ref.text.slice(0, 240)}…`);
const D = ref.docs[0] ?? { id: "D1", text: "" };
expect(/1\.15/.test(D.text), "the service law with the 1.15 m limit is in the top 3, and its excerpt keeps the limit");
expect(check(`Hit the serve below 1.15 metres [${D.id}].`, sheet, "", ref.docs).ok, "a number from the cited document is allowed in that sentence");
expect(!check("Hit the serve below 1.15 metres.", sheet, "", ref.docs).ok, "the same number without the citation is rejected");
expect(!check(`Hit the serve below 1.15 metres [F4].`, sheet, "", ref.docs).ok, "citing a fact that does not hold the number is rejected");
expect(!check(`You made 1.15 net errors per game [${D.id}].`, sheet, "", ref.docs).ok, "a document number presented as the player's own statistic is rejected");
expect(!check(`你打了 1.15 次失誤 [${D.id}]。`, sheet, "", ref.docs).ok, "also in Chinese");
expect(check(`You made 14 net errors [F4]. Keep the serve below 1.15 metres [${D.id}].`, sheet, "", ref.docs).ok, "a fact and a document, each in its own sentence");
const E = [{ id: "E3", claim: "Elite singles players performed 42 lunges per game." }];
expect(!check("You made 42 lunges per game [E3].", sheet, "", E).ok && check("Elite players make 42 lunges per game [E3].", sheet, "", E).ok, "the same rule for a study [E#]");

// the coach, end to end, when the local model answers
let llm = false;
try { llm = (await fetch(`${(process.env.LLM_URL || "http://127.0.0.1:8000/v1").replace(/\/$/, "")}/models`, { signal: AbortSignal.timeout(3000) })).ok; } catch {}
if (llm && vectors) {
  console.log("\ncoach replies with documents (local model)");
  const coach = await import("../src/coach.js");
  for (const [q, c, want] of [["How high can my serve be? I keep getting called for service faults.", "technique", /bwf-laws/], ["膝蓋痠，這週還能練什麼？", "fitness", /drills/], ["一局到底打幾分？", "head", /bwf-laws/]]) {
    const t0 = Date.now(), r = await coach.reply({ text: q, coach: c, history: [], record: false });
    console.log(`  > ${q}\n  < ${r.text}\n    shown ${r.retrieval.shown.join(", ") || "none"}; cited ${r.documents.map((d) => d.id).join(", ") || "none"}; retrieval ${r.retrieval.ms?.total ?? "?"} ms (rerank ${r.retrieval.ms?.rerank ?? "?"} ms); total ${Date.now() - t0} ms`);
    expect(r.verified.ok, "the reply passed the number verifier");
    expect(r.retrieval.shown.some((s) => want.test(s)), `the prompt held a ${want.source} document`);
  }
} else console.log(`\n(coach replies skipped: ${llm ? "no vectors" : "no local model"})`);

console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
