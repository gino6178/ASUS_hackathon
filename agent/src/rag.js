// Retrieval over the coaching staff's document corpus (RAG): the BWF Laws of Badminton, the Taiwan FDA food
// composition data, the staff's drill library, the coaches' playbooks, the venues and their booking rules, and the
// research findings of the knowledge base (kb.js). Every agent asks it for a few passages and cites them as [D#].
//   1. the corpus is read from data/rag/ (plus playbooks and venues) and cut into chunks of about 150-400 tokens
//   2. BM25 over words and Chinese character bigrams, and cosine over Qwen3-Embedding vectors (index.json, built by
//      scripts/build_rag.mjs, keyed by content hash), merged by reciprocal rank fusion
//   3. Qwen3-Reranker (vLLM /v1/rerank) orders the best candidates; when it is down, the fused order is kept
// No vector database: a few hundred chunks fit in memory and are scored in a few milliseconds.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import * as kb from "./kb.js";
import * as atomic from "./atomic.js";
import * as trace from "./trace.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIR = path.resolve(process.env.RAG_DIR || path.join(HERE, "../data/rag"));
const INDEX = path.resolve(process.env.RAG_INDEX || path.join(DIR, "index.json"));
const PLAYBOOKS = path.resolve(process.env.PLAYBOOK_FILE || "data/playbooks.json");
const VENUES = path.resolve(process.env.VENUE_FILE || "data/venues.json");
const SEED = path.join(HERE, "venues.seed.json");
const EMBED_MODEL = process.env.EMBED_MODEL || "qwen3-embedding:0.6b";
const RERANK_URL = (process.env.RERANK_URL || "").replace(/\/$/, ""); // e.g. http://127.0.0.1:8002/v1; empty: no reranker
const RERANK_MODEL = process.env.RERANK_MODEL || "qwen3-reranker";
const RERANK_MS = +(process.env.RERANK_TIMEOUT_MS || 2500);
// relevance floors, measured on test/rag.mjs: a reranker score (yes-probability) and, without the reranker, a cosine
const RERANK_MIN = +(process.env.RAG_RERANK_MIN || 0.1);
const COS_MIN = +(process.env.RAG_COS_MIN || 0.45);

// ---------------------------------------------------------------- text
const CJK = /[㐀-鿿豈-﫿]/;
export const tokensOf = (s) => Math.ceil((s.match(/[㐀-鿿豈-﫿]/g) || []).length + s.replace(/[㐀-鿿豈-﫿]/g, "").length / 4);
const STOP = new Set("a an the and or of to in on at for with by from is are was were be been am do does did i me my we our you your it its this that these those what which who how when where why can could should would will shall may might any some there their them they he she his her as if not no so than then just about into over up out more most very".split(" "));
const stem = (w) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(oes|ches|shes|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
// words for English, character bigrams for Chinese (a single character when the run is one character long)
export function terms(s) {
  const out = [];
  for (const m of String(s).toLowerCase().matchAll(/[a-z0-9]+(?:[.'][a-z0-9]+)*|[㐀-鿿豈-﫿]+/g)) {
    const w = m[0];
    if (!CJK.test(w)) { if (!STOP.has(w)) out.push(stem(w.replace(/'s$/, ""))); }
    else if (w.length === 1) out.push(w);
    else for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}
const hash = (s) => crypto.createHash("sha1").update(EMBED_MODEL + "\n" + s).digest("hex").slice(0, 16);

// ---------------------------------------------------------------- corpus
// a markdown document: "key: value" front matter between --- lines (title, source, url, type, areas), then "## " sections
function readMd(file) {
  const raw = fs.readFileSync(file, "utf8").replace(/\r/g, "");
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const meta = Object.fromEntries((m?.[1] ?? "").split("\n").map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2].trim()]));
  const body = (m?.[2] ?? raw).replace(/^# .*\n/, "");
  const doc = { id: meta.id || path.basename(file, ".md"), title: meta.title || path.basename(file), source: meta.source || "", url: meta.url || "", type: meta.type || "doc",
    areas: (meta.areas || "").split(/[,\s]+/).filter(Boolean) };
  const sections = body.split(/\n(?=## )/).map((s) => s.trim()).filter(Boolean);
  // a section may name its own areas on its first line ("Area: fitness"), as each drill does
  return { doc, sections: sections.map((s) => {
    const [h, ...rest] = s.split("\n"), text = h.startsWith("## ") ? rest.join("\n").trim() : s;
    const area = text.match(/^Area:\s*(.+)$/m)?.[1];
    return { heading: h.startsWith("## ") ? h.slice(3).trim() : "", text, ...(area ? { areas: area.split(/[,\s]+/).filter(Boolean) } : {}) };
  }).filter((s) => s.text) };
}

// a section longer than max tokens is cut at line boundaries into parts of about equal size; each part keeps the
// section heading. Laws are cut finer (260): a law is a list of separate rules, and a prompt needs only one of them.
const MAX = 400, MAX_BY_TYPE = { laws: 260 };
function split(text, max = MAX) {
  const total = tokensOf(text);
  if (total <= max) return [text];
  const target = total / Math.ceil(total / max), lines = text.split(/\n+/);
  // a first line in brackets with Chinese words (a law's Chinese name and terms) goes with every part
  const note = /^\(.*[㐀-鿿].*\)$/.test(lines[0]) ? lines[0] : "";
  const out = []; let cur = "";
  for (const l of lines) { if (cur && cur !== note && tokensOf(cur + "\n" + l) > target * 1.15) { out.push(cur); cur = note ? `${note}\n${l}` : l; } else cur = cur ? cur + "\n" + l : l; }
  if (cur) out.push(cur);
  return out;
}

// the food records (Taiwan FDA), grouped by food group and what they mostly supply: a chunk lists up to 12 foods
const TAG = { protein: "protein-rich", carbs: "carbohydrate-rich", fat: "fat-rich", light: "light (low energy density)", mixed: "mixed" };
// what a food mostly supplies, from the share of its energy: protein-rich (tofu and eggs too), carbohydrate-rich,
// fat-rich, or light (vegetables, most fruit and drinks)
export const foodTag = (r) => { const e = r.protein * 4 + r.carbs * 4 + r.fat * 9 || 1, p = (r.protein * 4) / e;
  return (r.protein >= 10 && p >= 0.25) || (r.protein >= 5 && p >= 0.3) ? "protein" : r.carbs >= 12 && (r.carbs * 4) / e >= 0.5 ? "carbs" : (r.fat * 9) / e >= 0.5 && r.fat >= 8 ? "fat" : r.kcal < 70 ? "light" : "mixed"; };
const foodLine = (r) => `${r.zh} ${r.en}${r.canon ? ` (${r.canon})` : ""}: ${r.kcal} kcal, protein ${r.protein} g, carbohydrate ${r.carbs} g, fat ${r.fat} g${r.fibre ? `, fibre ${r.fibre} g` : ""}`;
let FOODS = [];
function foodDocs() {
  const f = path.join(DIR, "tfda_foods.json");
  if (!fs.existsSync(f)) return [];
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  FOODS = j.records.map((r, i) => ({ ...r, i, tag: foodTag(r), terms: new Set(terms(`${r.zh} ${r.en} ${r.alias ?? ""}`)),
    canonSet: new Set((r.canon || "").split(/,\s*/).filter(Boolean).map((x) => x.toLowerCase())) }));
  const doc = { id: "tfda-foods", title: j.title, source: j.source, url: j.url, type: "foods", areas: ["nutrition"] };
  const groups = {};
  for (const r of FOODS) (groups[`${r.group}|${r.tag}`] ??= []).push(r);
  const sections = [];
  for (const [k, rs] of Object.entries(groups)) {
    const [group, tag] = k.split("|");
    for (let i = 0; i < rs.length; i += 12) {
      const part = rs.slice(i, i + 12);
      sections.push({ heading: `${group} (${part[0].groupEn}), ${TAG[tag]}`,
        text: `Per 100 g edible portion:\n${part.map(foodLine).join("\n")}`,
        // what a coach sees: the foods and what they supply, no grams or calories (portions are given as palms and fists)
        brief: `${TAG[tag]} ${part[0].groupEn}: ${part.map((r) => `${r.en} (${r.zh})`).join(", ")}` });
    }
  }
  return [{ doc, sections }];
}

// the coaches' playbooks (they evolve at night, so they are re-read when the file changes)
const COACH = { head: "Head Coach", tactics: "Coach Lin (tactics)", technique: "Coach Kai (technique)", fitness: "Coach Ren (fitness)", analyst: "Coach Ada (data)", nutrition: "Coach Mei (nutrition)" };
function playbookDocs() {
  if (!fs.existsSync(PLAYBOOKS)) return [];
  const pb = JSON.parse(fs.readFileSync(PLAYBOOKS, "utf8"));
  return Object.entries(pb).filter(([, p]) => p.rules?.length).map(([c, p]) => ({
    doc: { id: `playbook-${c}`, title: `${COACH[c] ?? c} playbook, version ${p.version}`, source: "ShuttleCoach coaching staff, internal (agreed rules, evolved nightly)", url: "agent/data/playbooks.json", type: "playbook", areas: [c] },
    sections: [{ heading: "Rules", text: p.rules.map((r) => `${r.id}${r.locked ? " (locked)" : ""}: ${r.text}`).join("\n") }],
  }));
}

// the 18 sports centres: names and places from OpenStreetMap, courts, prices and hours from the station's schedule
function venueDocs() {
  const seed = JSON.parse(fs.readFileSync(SEED, "utf8"));
  const live = fs.existsSync(VENUES) ? JSON.parse(fs.readFileSync(VENUES, "utf8")).venues : [];
  const vs = seed.venues.map((v) => ({ ...v, ...(live.find((x) => x.id === v.id) ?? {}) }));
  const line = (v) => `${v.name} (${v.local})${v.courts ? `: ${v.courts} badminton courts, ${v.currency}${v.price} per court per hour` : ""}${v.hours ? `, open Mon-Fri ${v.hours.Mon.join("-")}, Sat ${v.hours.Sat.join("-")}, Sun ${v.hours.Sun.join("-")}` : ""}; location ${v.lat.toFixed(3)}, ${v.lon.toFixed(3)}.`;
  const sections = [];
  for (let i = 0; i < vs.length; i += 6) sections.push({ heading: `Sports centres ${i + 1}-${Math.min(vs.length, i + 6)} (運動中心)`, text: vs.slice(i, i + 6).map(line).join("\n") });
  return [{ doc: { id: "venues", title: "Taipei and New Taipei sports centres with badminton courts", source: seed.source, url: "https://www.openstreetmap.org/", type: "venue", areas: ["booking"] }, sections }];
}

let CHUNKS = [], DF = new Map(), AVGDL = 1, stamp = "", vectors = {}, vecDirty = false, filling = null;
function load() {
  const docs = [
    ...fs.readdirSync(DIR).filter((f) => f.endsWith(".md")).sort().map((f) => readMd(path.join(DIR, f))),
    ...foodDocs(), ...playbookDocs(), ...venueDocs(),
  ];
  CHUNKS = [];
  for (const { doc, sections } of docs) {
    let n = 0;
    for (const s of sections) for (const part of split(s.text, MAX_BY_TYPE[doc.type])) {
      const title = s.heading ? `${doc.title} · ${s.heading}` : doc.title;
      const embedText = `${title}\n${part}`;
      CHUNKS.push({ id: `${doc.id}#${++n}`, doc: doc.id, type: doc.type, areas: s.areas ?? doc.areas, docTitle: doc.title, heading: s.heading, title, source: doc.source, url: doc.url,
        text: part, brief: s.brief ?? null, tokens: tokensOf(embedText), embedText, hash: hash(embedText) });
    }
  }
  // BM25 statistics; the heading counts as part of the chunk (a law's name, a drill's name)
  DF = new Map();
  for (const c of CHUNKS) { c.tf = new Map(); for (const t of terms(c.embedText)) c.tf.set(t, (c.tf.get(t) || 0) + 1); c.len = [...c.tf.values()].reduce((a, b) => a + b, 0); for (const t of c.tf.keys()) DF.set(t, (DF.get(t) || 0) + 1); }
  AVGDL = CHUNKS.reduce((a, c) => a + c.len, 0) / Math.max(1, CHUNKS.length);
  if (fs.existsSync(INDEX)) { try { const j = JSON.parse(fs.readFileSync(INDEX, "utf8")); if (j.model === EMBED_MODEL) vectors = j.vectors || {}; } catch { vectors = {}; } }
  for (const c of CHUNKS) c.vec = vectors[c.hash] ? decode(vectors[c.hash]) : null;
}
// re-read when a source changes (playbooks evolve at night; the venue file is written once)
function fresh() {
  if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
  const files = [PLAYBOOKS, VENUES, INDEX, ...fs.readdirSync(DIR).filter((f) => /\.(md|json)$/.test(f) && f !== "index.json").map((f) => path.join(DIR, f))];
  const s = files.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join(",");
  if (s !== stamp) { stamp = s; load(); }
  return CHUNKS;
}
export const chunks = () => fresh();

// vectors are stored as base64 float32, about 5 KB each
const encode = (v) => Buffer.from(new Float32Array(v).buffer).toString("base64");
const decode = (b) => { const buf = Buffer.from(b, "base64"); return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4); };
const norm = (v) => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s) || 1; };
const cos = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d / (norm(a) * norm(b)); };

// fill in missing vectors (the build script, or a chunk that changed since the build); returns how many were embedded
export async function embedMissing({ batch = 32, max = Infinity, log = () => {} } = {}) {
  const todo = fresh().filter((c) => !c.vec).slice(0, max);
  for (let i = 0; i < todo.length; i += batch) {
    const part = todo.slice(i, i + batch), vecs = await kb.embed(part.map((c) => c.embedText));
    part.forEach((c, k) => { c.vec = Float32Array.from(vecs[k]); vectors[c.hash] = encode(vecs[k]); });
    vecDirty = true; log(`embedded ${Math.min(i + batch, todo.length)} of ${todo.length}`);
  }
  if (vecDirty) saveIndex();
  return todo.length;
}
export function saveIndex() {
  const keep = new Set(CHUNKS.map((c) => c.hash)); // vectors of chunks that no longer exist are dropped
  const out = Object.fromEntries(Object.entries(vectors).filter(([h]) => keep.has(h)));
  atomic.writeSync(INDEX, JSON.stringify({ model: EMBED_MODEL, built: new Date().toISOString(), chunks: Object.keys(out).length, vectors: out }));
  vecDirty = false; stamp = "";
}

// ---------------------------------------------------------------- search
const K1 = 1.2, B = 0.75;
// statistics over the whole corpus (so a filter on types does not change what a rare word is worth)
function bm25(qt, items) {
  const N = CHUNKS.length || 1, q = [...new Set(qt)];
  const idf = Object.fromEntries(q.map((t) => { const n = DF.get(t) || 0; return [t, Math.log(1 + (N - n + 0.5) / (n + 0.5))]; }));
  return items.map((c) => {
    let s = 0;
    for (const t of q) { const f = c.tf.get(t); if (f) s += idf[t] * (f * (K1 + 1)) / (f + K1 * (1 - B + (B * c.len) / AVGDL)); }
    return s;
  });
}

// the knowledge-base findings take part in every search, as type "finding" (cited [E#] by the coaches)
function findingItems() {
  return kb.findingsWithVectors().map((f) => {
    const text = `${f.claim} ${f.practice ?? ""}`.trim(), tf = new Map();
    for (const t of terms(text + " " + (f.paper?.title ?? ""))) tf.set(t, (tf.get(t) || 0) + 1);
    return { id: f.id, doc: f.paper?.key ?? f.paper, type: "finding", areas: f.areas ?? [], title: f.paper?.title ?? "study", docTitle: f.paper?.title ?? "study", source: kb.cite(f.paper ?? {}),
      url: f.paper?.url ?? "", text, tf, len: [...tf.values()].reduce((a, b) => a + b, 0), vec: f.vec ? Float32Array.from(f.vec) : null, finding: f };
  });
}

// Qwen3-Reranker is a yes/no judge: vLLM needs the query and each document in the model's own prompt format
const RR_PREFIX = '<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the Instruct provided. Note that the answer can only be "yes" or "no".<|im_end|>\n<|im_start|>user\n';
const RR_SUFFIX = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n";
const RR_TASK = "Given a question from a badminton player or coach, judge whether the document helps answer it";
let rerankDownUntil = 0;
export async function rerank(query, texts) {
  if (!RERANK_URL || Date.now() < rerankDownUntil || !texts.length) return null;
  try {
    const r = await fetch(`${RERANK_URL}/rerank`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(RERANK_MS),
      body: JSON.stringify({ model: RERANK_MODEL, query: `${RR_PREFIX}<Instruct>: ${RR_TASK}\n<Query>: ${query}\n`, documents: texts.map((t) => `<Document>: ${t}${RR_SUFFIX}`) }) });
    if (!r.ok) throw new Error(`rerank ${r.status}`);
    const out = new Array(texts.length).fill(0);
    for (const x of (await r.json()).results ?? []) out[x.index] = x.relevance_score;
    return out;
  } catch { rerankDownUntil = Date.now() + 30000; return null; } // down: use the fused order, try again in 30 s
}
const Q_TASK = "Instruct: Given a question from a badminton player or coach, retrieve passages from rules, drills, food data, playbooks and studies that help answer it\nQuery: ";

// options: types (doc types to search: laws, drills, foods, playbook, venue, rules, finding), areas (keep chunks
// tagged with one of these), prefer (an area that ranks a little higher), exclude (doc ids), k, rerank, and mode
// (hybrid; keyword or vector alone, for the retrieval test)
export async function search(query, { k = 3, types = null, areas = null, prefer = null, exclude = [], rerank: useRerank = true, pool = 16, mode = "hybrid" } = {}) {
  const t0 = Date.now();
  const all = [...fresh(), ...(types && !types.includes("finding") ? [] : findingItems())];
  const cand = all.filter((c) => (!types || types.includes(c.type)) && (!areas || c.type === "finding" || c.areas.some((a) => areas.includes(a))) && !exclude.includes(c.doc));
  const qt = terms(query);
  let qv = null;
  try { if (mode !== "keyword" && cand.some((c) => c.vec)) qv = Float32Array.from((await kb.embed([Q_TASK + query]))[0]); } catch { /* the embedding server is down: keyword search only */ }
  const tEmbed = Date.now();
  const kw = qt.length && mode !== "vector" ? bm25(qt, cand) : cand.map(() => 0);
  const vs = cand.map((c) => (qv && c.vec ? cos(qv, c.vec) : null));
  // reciprocal rank fusion of the two lists (k = 60), the coach's own area slightly ahead
  const rank = (scores, ok) => { const r = new Map(); scores.map((s, i) => [s, i]).filter(([s]) => ok(s)).sort((a, b) => b[0] - a[0]).slice(0, 30).forEach(([, i], n) => r.set(i, n)); return r; };
  const rk = rank(kw, (s) => s > 0), rv = rank(vs, (s) => s != null);
  const fused = cand.map((c, i) => ({ c, i, bm25: kw[i], cos: vs[i], kwRank: rk.get(i), vecRank: rv.get(i),
    score: (rk.has(i) ? 1 / (60 + rk.get(i)) : 0) + (rv.has(i) ? 1 / (60 + rv.get(i)) : 0) + (prefer && c.areas.includes(prefer) ? 0.003 : 0) }))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, pool);
  const tFuse = Date.now();
  trace.step("tool", "retrieve documents", { query, candidates: cand.length, keyword: rk.size, vector: qv ? rv.size : "embedding down", top: fused.slice(0, 4).map((x) => x.c.id).join(" ") || "none", ms: tFuse - t0 });
  // the reranker reads the query with each candidate; without it, a hit needs a close vector or, with no vectors
  // at all, a keyword match
  let scores = useRerank ? await rerank(query, fused.map((x) => `${x.c.title}\n${x.c.text}`.slice(0, 2000))) : null;
  const tRerank = Date.now();
  if (useRerank && RERANK_URL) trace.step("tool", "rerank", { model: RERANK_MODEL, candidates: fused.length, ok: !!scores, ms: tRerank - tFuse, ...(scores ? {} : { fallback: "fused ranking" }) });
  let hits;
  if (scores) hits = fused.map((x, n) => ({ ...x, rerank: scores[n] })).filter((x) => x.rerank >= RERANK_MIN).sort((a, b) => b.rerank - a.rerank);
  else hits = fused.filter((x) => (qv ? x.cos != null && x.cos >= COS_MIN : x.bm25 > 0));
  const out = hits.slice(0, k).map(({ c, score, bm25: b, cos: s, rerank: rr, kwRank, vecRank }) => ({
    id: c.id, doc: c.doc, type: c.type, areas: c.areas, title: c.title, heading: c.heading, docTitle: c.docTitle, source: c.source, url: c.url, text: c.text, brief: c.brief,
    finding: c.finding, score: +score.toFixed(4), bm25: +b.toFixed(2), cos: s == null ? null : +s.toFixed(3), rerank: rr == null ? null : +rr.toFixed(3), kwRank, vecRank }));
  out.ms = { embed: tEmbed - t0, fuse: tFuse - tEmbed, rerank: tRerank - tFuse, total: Date.now() - t0 };
  out.reranked = !!scores;
  // chunks without a vector (changed since the last build) are embedded in the background for next time
  if (qv && !filling && CHUNKS.some((c) => !c.vec)) filling = embedMissing({ max: 32 }).catch(() => {}).finally(() => { filling = null; });
  return out;
}

// the few sentences of a chunk that match the question best, in their order, so a REFERENCE block stays short;
// the first line (a drill's area, a law's subject) is always kept
export function excerpt(text, query, max = 600) {
  if (text.length <= max) return text;
  // words match on their first 4 letters (serve, server, service), Chinese on bigrams
  const key = (t) => (CJK.test(t) ? t : t.slice(0, 4)), q = new Set(terms(query).map(key));
  // lines first (a law's items, a drill's fields), then sentences; "9.1.4." is a number, not the end of a sentence
  const parts = text.split(/\n+|(?<=[a-z)\]'%][.;:]|[。；])\s+/).map((s) => s.trim()).filter(Boolean);
  const scored = parts.map((s, i) => ({ s, i, v: i === 0 ? 1e9 : new Set(terms(s).map(key).filter((t) => q.has(t))).size }));
  const keep = new Set(); let len = 0;
  for (const x of [...scored].sort((a, b) => b.v - a.v || a.i - b.i)) { if (len + x.s.length > max && keep.size) continue; keep.add(x.i); len += x.s.length + 1; }
  return scored.filter((x) => keep.has(x.i)).map((x) => x.s).join(" ");
}

// a short source label for a prompt: "BWF Laws of Badminton", "ShuttleCoach drill and technique library"
const cite = (h) => h.docTitle.split(" (")[0];
// documents numbered [D#] for a prompt, from `start`; food chunks are shown without their numbers (portions are
// palms and fists). Returns the block and the list (what the verifier checks and the API returns).
export function reference(hits, query = "", { start = 1, max = 600 } = {}) {
  const docs = hits.filter((h) => h.type !== "finding").map((h, i) => {
    // a law the reranker is sure answers the question is shown whole: a Chinese question shares few words with the
    // English text, so an excerpt could miss the very clause (9.1.6, 1.15 m) the answer needs and the verifier checks
    const whole = h.type === "laws" && (h.rerank ?? 0) >= 0.5 ? 2400 : max;
    const shown = h.brief ?? excerpt(h.text, query, whole).replace(/\s*\n\s*/g, " ");
    return { id: `D${start + i}`, chunk: h.id, doc: h.doc, type: h.type, title: h.title, heading: h.heading, cite: cite(h), source: h.source, url: h.url, text: shown, rerank: h.rerank, cos: h.cos };
  });
  return { docs, text: docs.map((d) => `[${d.id}] ${d.heading || d.title} (${d.cite}): ${d.text}`).join("\n") };
}
// what the API and the trace show of a used document
export const public_ = (d) => ({ id: d.id, chunk: d.chunk, type: d.type, title: d.title, source: d.source, url: d.url, text: d.text });

// a pantry item ("chicken breast", "雞蛋") to the closest food record: every word of the item must be in its name
// (an everyday name, "eggs" or 地瓜, first; then the record whose name the item covers best, earlier in the list on a tie)
export function foodLookup(name) {
  fresh();
  const n = String(name).trim().toLowerCase(), q = terms(n);
  if (!q.length || !FOODS.length) return null;
  const canon = FOODS.find((r) => r.canonSet.has(n) || r.canonSet.has(stem(n)));
  if (canon) return canon;
  const hits = FOODS.filter((r) => q.every((t) => r.terms.has(t) || [...r.canonSet].some((c) => terms(c).includes(t))));
  const own = (r) => q.every((t) => r.terms.has(t));
  return hits.sort((a, b) => own(b) - own(a) || a.terms.size - b.terms.size || a.i - b.i)[0] ?? null;
}
export const tagName = (t) => TAG[t] ?? t;

export function stats() {
  const c = fresh(), by = {};
  for (const x of c) { const b = (by[x.type] ??= { docs: new Set(), chunks: 0, tokens: 0, embedded: 0 }); b.docs.add(x.doc); b.chunks++; b.tokens += x.tokens; b.embedded += x.vec ? 1 : 0; }
  return { chunks: c.length, embedded: c.filter((x) => x.vec).length, foods: FOODS.length, findings: kb.stats().findings, reranker: RERANK_URL ? { url: RERANK_URL, model: RERANK_MODEL, down: Date.now() < rerankDownUntil } : null,
    types: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { docs: v.docs.size, chunks: v.chunks, tokens: v.tokens, embedded: v.embedded }])) };
}
