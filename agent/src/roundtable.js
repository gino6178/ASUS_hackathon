// The round table on the local LLM: each coach agent argues for one priority from its own facts, the fitness coach
// checks every request against the player's memory and challenges one that clashes, the challenged coach answers,
// and the head coach rules with fixed priorities (health limits first, then the points each request is worth).
// The web app sends the facts it computed from the match (with ids) and the player's memory; every number a coach
// says is checked against those facts by the verifier, and a turn that fails twice falls back to its fact.
import { chat } from "./llm.js";
import { check } from "./verify.js";
import * as trace from "./trace.js";
import * as rag from "./rag.js";
import * as guard from "./safety/guard.js";

const NAME = { head: "Head Coach", tactics: "Coach Lin (tactics)", technique: "Coach Kai (technique)", fitness: "Coach Ren (fitness)", analyst: "Coach Ada (data)" };
const ORDER = ["tactics", "technique", "fitness", "analyst"];
// the language the meeting is held in: the web app's interface language (zh-TW or en); none: the model's choice
export const langLine = (lang) => (lang === "zh-TW" ? "\nSpeak Traditional Chinese as used in Taiwan; keep names, fact ids like [F3] and document ids like [D1] as they are." : lang === "en" ? "\nSpeak English." : "");
// and again at the end of each request, which the model follows more reliably than the system line alone
export const askLang = (lang) => (lang === "zh-TW" ? "\n請用繁體中文（台灣用語）回答；數字和 [F#]、[D#] 編號照原樣保留。" : lang === "en" ? "\nAnswer in English." : "");
const json = (t, f) => { try { return JSON.parse((t.match(/\{[\s\S]*\}/) || ["{}"])[0]); } catch { return f; } };

// a number with no fact id, that appears in exactly one of the speaker's own facts, gets that fact's id: the
// citation the model left out. Anything else (a wrong fact, an unknown number, a match figure as a drill dose) is
// left for the rewrite.
const NUMS = (s) => (s.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => +n.replace(",", "."));
export function addMissingCites(text, sheet, extra, docs = []) {
  const parts = text.split(/((?<=[.!?])\s+|(?<=[。！？]))/);
  let added = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const v = check(parts[i], sheet, extra, docs);
    if (v.ok || !v.bad.every((b) => b.endsWith("(no fact cited)"))) continue;
    const want = v.bad.map((b) => parseFloat(b));
    const hits = sheet.facts.filter((f) => want.every((n) => NUMS(f.text).includes(n)));
    if (hits.length !== 1) continue;
    parts[i] = parts[i].replace(/\s*([.!?。！？]*)$/, ` [${hits[0].id}]$1`); added++;
  }
  return { text: parts.join(""), added };
}

// one spoken turn, verified: numbers must come from the cited facts (or the memory and stakes passed in extra).
// Like a coach reply: a draft that fails is rewritten once with what was wrong; only if the rewrite fails too is
// the turn dropped (the meeting then uses the coach's own fact).
// docs: reference documents [D#] for this turn (rag.reference), e.g. the drill the coach argues for
async function speak(who, sheet, prompt, extra, purpose, docs = [], lang = null) {
  const facts = sheet.facts.map((f) => `[${f.id}] ${f.text}`).join("\n");
  const ref = docs.length ? `\nREFERENCE (cite like [${docs[0].id}] if you use one; a general reference, never the player's own numbers):\n${docs.map((d) => `[${d.id}] ${d.title}: ${d.text}`).join("\n")}` : "";
  const msgs = [
    { role: "system", content: `You are ${NAME[who]} at a badminton coaching staff meeting about one player's match. Speak in 1 or 2 short sentences, plain and direct, to the other coaches.
Numbers: use only numbers from these facts, exactly as written, and put the fact id in brackets right after the number, in the same sentence, like "24 winners [F7]". A number without its fact id is rejected. For a drill use small counts (up to 10), never a match figure.${langLine(lang)}${facts ? `\n${facts}` : ""}${ref}` },
    { role: "user", content: prompt + askLang(lang) },
  ];
  let text = "", v = null;
  for (let k = 0; k < 2; k++) {
    text = (await chat(msgs, { maxTokens: 120, temperature: k ? 0.1 : 0.3, purpose: `${k ? "rewrite the turn" : purpose} (${NAME[who]})` })).text.replace(/\n+/g, " ").trim();
    v = check(text, sheet, extra, docs);
    trace.step("check", "verify every number", { coach: NAME[who], ok: v.ok, numbers: v.numbers, bad: v.bad.join("; ") || null });
    if (v.ok) break;
    const fixed = addMissingCites(text, sheet, extra, docs);
    if (fixed.added) {
      const v2 = check(fixed.text, sheet, extra, docs);
      trace.step("check", "add the missing fact id", { coach: NAME[who], added: fixed.added, ok: v2.ok });
      if (v2.ok) { text = fixed.text; v = v2; break; }
    }
    if (k) break;
    const how = v.bad.map((b) => (b.endsWith("(no fact cited)") ? `${parseFloat(b)} has no fact id: put the id of the fact it comes from right after it, like [F2], or leave the number out`
      : /training dose/.test(b) ? `${parseFloat(b)} is a match figure used as a drill count: use a small count (up to 10) for the drill`
      : `${parseFloat(b)} is not in the fact you cited: use the number exactly as that fact states it, or leave it out`));
    msgs.push({ role: "assistant", content: text }, { role: "user", content: `Rewrite your turn. ${how.join("; ")}. Same point, 1 or 2 sentences, every number followed by its fact id.${askLang(lang)}` });
  }
  const used = docs.filter((d) => text.includes(`[${d.id}]`)).map(rag.public_);
  return v.ok ? { text, verified: true, numbers: v.numbers, documents: used } : null;
}

// up to two documents for a turn (a drill, a law); numbered later from the meeting's running count, so every [D#]
// in the meeting is unique
const TYPES = { tactics: ["drills", "laws"], technique: ["drills", "laws"], fitness: ["drills"], analyst: ["drills", "laws"] };
const lookup = (query, coach) => rag.search(query, { k: 2, types: TYPES[coach] ?? ["drills"], prefer: coach }).catch(() => []);

export { speak };

export async function meet({ event, player, opponent, memory = [], briefs, stakes = [], lang = null }) {
  const zh = lang === "zh-TW";
  // one facts sheet for the meeting, ids per coach so each can cite its own
  let n = 0; const sheet = { facts: [], numbers: new Set() }, mine = {};
  for (const c of ORDER) mine[c] = (briefs[c]?.facts ?? []).map((t) => { const f = { id: `F${++n}`, text: t }; sheet.facts.push(f); return f; });
  for (const f of sheet.facts) for (const x of f.text.match(/\d+(?:\.\d+)?/g) ?? []) sheet.numbers.add(+x);
  const memText = memory.join(" "), stakeText = stakes.map((s) => `${s.owner}: ${s.ask} (${s.stake} ${s.unit})`).join("; ");
  const extra = `${event} ${memText} ${stakeText} 70 10 30`;
  const scoped = (c) => ({ facts: c === "head" ? sheet.facts : mine[c], numbers: sheet.numbers });
  const talk = [], said = {};
  // safety (Llama Guard 3 on the CPU, safety/guard.js): all the text the request brings (the event, the player's notes,
  // each coach's ask and facts) is checked once, while the coaches talk. A turn a model wrote is checked again only when
  // that check found something or code finds something risky in it (GUARD_OUT=auto, as for a coach's reply; with
  // GUARD_OUT=all every turn is), as soon as it is said. All of it is awaited at the end.
  const brought = [event, ...memory, ...ORDER.flatMap((c) => [briefs[c]?.ask, ...(briefs[c]?.facts ?? [])])].filter(Boolean).join("\n");
  const screened = brought ? guard.checkIn(brought, { lang, channel: "roundtable" }) : Promise.resolve(null), checks = [];
  const add = (who, r, meta = {}, fallback) => {
    const text = r?.text ?? fallback, i = talk.length;
    talk.push([who, text, { ...meta, llm: !!r, verified: r?.verified ?? false, ...(r?.documents?.length ? { documents: r.documents.map((d) => d.id) } : {}) }]);
    if (r) checks.push(screened.then((after) => guard.checkOut(text, { ask: `Round table on ${event}`, fallback, channel: "roundtable", on: "meeting", after })).then((g) => g.replaced && Object.assign(talk[i], { 1: fallback, 2: { ...talk[i][2], llm: false, guard: g.categories } })));
    return text;
  };

  // the chair opens and each coach argues for one priority from its own facts. None of these five turns reads
  // another, so they are asked at the same time (one model round trip instead of five); they are said in order.
  const goal = memory.find((m) => /goal/i.test(m));
  // each coach gets the drill library entries (and laws) closest to the drill it asks for
  let nDoc = 0; const given = [];
  const number = (hits, q) => { const d = rag.reference(hits, q, { start: nDoc + 1, max: 360 }).docs; nDoc += d.length; given.push(...d); return d; };
  const found = await Promise.all(ORDER.map((c) => lookup(`${briefs[c]?.ask ?? ""} ${c === "fitness" ? memory.join(" ") : ""}`.trim() || c, c)));
  const docsOf = Object.fromEntries(ORDER.map((c, k) => [c, number(found[k], briefs[c]?.ask ?? "")]));
  const [opening, ...priorities] = await Promise.all([
    speak("head", { facts: [], numbers: new Set() }, `Open the meeting on ${event} for ${player} in one or two sentences, without citing facts: ask each coach for one priority backed by the numbers.${goal ? ` Mention the player's stated goal: "${goal}".` : ""}`, extra + " " + (goal ?? ""), "open the meeting", [], lang),
    ...ORDER.map((c) => speak(c, scoped(c), `In two sentences: first what your data shows, with its number and fact id; then the drill you want this week: ${briefs[c]?.ask ?? "your drill"}. Do not turn match numbers into drill counts. The opponent is ${opponent}.${c === "fitness" && memory.length ? ` What you know about the player: ${memory.join("; ")}.` : ""}`, extra, "argue for a priority", docsOf[c], lang)),
  ]);
  add("head", opening, {}, zh ? `${event} 的圓桌會議。每位教練提出一個有數據支持的重點，然後一起訂出這一週。` : `Round table on ${event}. One priority each, backed by the numbers, then we agree the week.`);
  talk[0][1] = talk[0][1].replace(/\s*\[F\d+\]/g, "");
  ORDER.forEach((c, k) => {
    said[c] = add(c, priorities[k], { coach: c }, `${briefs[c]?.ask ?? (zh ? "我的重點以數據為準。" : "My priority stands on the numbers.")} [${mine[c][0]?.id ?? ""}]`.replace(" []", ""));
  });

  // the fitness coach checks every request against the player's memory
  let conflict = null;
  const hurtMem = memory.find((m) => /(knee|ankle|shoulder|back|wrist|calf)/i.test(m) && /(sore|pain|hurt|injur|strain|sprain)/i.test(m));
  if (memory.length) {
    const r = await chat([
      { role: "system", content: `You are Coach Ren, fitness coach. The player's memory: ${memory.join("; ")}. Read the other coaches' requests. If the memory reports pain or an injury, challenge the one request whose drill most needs jumping, split-steps, explosive footwork or deep lunges; a drill without those is safe. If the memory reports no pain or injury, challenge nobody. Answer JSON only: {"with": "tactics"|"technique"|"analyst"|null, "why": "one short reason"}.` },
      { role: "user", content: ORDER.filter((c) => c !== "fitness").map((c) => `${c}: ${said[c]} (planned drill: ${briefs[c]?.ask ?? ""})`).join("\n") },
    ], { maxTokens: 80, temperature: 0, purpose: "check the requests against the player's memory (Coach Ren)" });
    const j = json(r.text, {});
    if (ORDER.includes(j.with) && j.with !== "fitness") conflict = { with: j.with, why: String(j.why || "") };
    trace.step("check", "health check of every request", { conflict: conflict ? `${conflict.with}: ${conflict.why}` : "none" });
  }
  if (conflict) {
    // the safer version comes from the library's knee- and ankle-friendly variants
    const safer = number(await lookup(`safer, low-impact version of: ${briefs[conflict.with]?.ask ?? said[conflict.with]}; ${conflict.why}; ${hurtMem ?? memory.join(" ")}`, "fitness"), `${conflict.why} ${hurtMem ?? ""}`);
    add("fitness", await speak("fitness", scoped("fitness"), `Challenge ${NAME[conflict.with]} directly: their request ("${said[conflict.with]}") clashes with what you know about the player (${memory.join("; ")}): ${conflict.why}. Propose a safer version with numbers like 70% pace.`, extra, "challenge a request", safer, lang),
      { conflict: ["fitness", conflict.with] }, zh ? `${NAME[conflict.with].split(" (")[0]}，記憶裡寫著「${hurtMem ?? memory[0]}」，所以這個練習我會用 70% 的強度、從較低的重心做，不要跳。` : `${NAME[conflict.with].split(" (")[0]}, memory says "${hurtMem ?? memory[0]}", so I'd keep that drill at 70% pace from a lower base, with no jumping.`);
    add(conflict.with, await speak(conflict.with, scoped(conflict.with), `Coach Ren challenged your request on health grounds: ${talk.at(-1)[1]} Answer: agree to a modified version and say how you will judge it.`, extra, "answer the challenge", safer, lang),
      { resolve: true }, zh ? "同意：降低強度，用恢復狀況而不是強度來評估。" : "Agreed: lower intensity, and we judge it by recovery rather than intensity.");
  }

  // the head coach rules: health limits first, then the points at stake
  const r = await chat([
    { role: "system", content: `You are the Head Coach chairing the meeting. Rules: health limits from the player's memory are hard constraints; inside them, rank requests by the points they cost in this match. Answer JSON only: {"ruling": "two sentences, no new numbers", "verdicts": {"tactics": "kept"|"modified"|"deferred", "technique": "...", "analyst": "...", "fitness": "..."}, "notes": {"tactics": "few words", "technique": "...", "analyst": "...", "fitness": "..."}}${zh ? "\nWrite the ruling and the notes in Traditional Chinese as used in Taiwan; keep the JSON keys and the verdict words in English." : ""}` },
    { role: "user", content: `Memory: ${memory.join("; ") || "nothing"}\nRequests and what they are worth: ${stakeText}\nMeeting:\n${talk.map(([w, t]) => `${NAME[w]}: ${t}`).join("\n")}` },
  ], { maxTokens: 260, temperature: 0.2, purpose: "rule on the requests (Head Coach)" });
  const j = json(r.text, {});
  const rv = j.ruling ? check(j.ruling, sheet, extra) : { ok: false };
  trace.step("check", "verify the ruling", { ok: rv.ok });
  add("head", rv.ok ? { text: `${zh ? "裁定：" : "Ruling. "}${j.ruling.replace(/^(Ruling\.?|裁定[:：]?)\s*/i, "")}`, verified: true } : null, { resolve: true, ruling: true },
    zh ? "裁定：記憶中的健康限制是硬性條件；在這個範圍內，我依每個要求在這場比賽中丟掉的分數排序。四個目標，各由一位教練負責。" : "Ruling. Health limits from memory are hard constraints; inside them I rank every request by the points it cost us in this match. Four goals, one owner each.");
  const verdicts = Object.fromEntries(ORDER.map((c) => [c, { verdict: ["kept", "modified", "deferred"].includes(j.verdicts?.[c]) ? j.verdicts[c] : "kept", note: String(j.notes?.[c] ?? "").slice(0, 80) }]));
  // the ruling's notes are model text too; then every check started above has had the meeting to finish
  const notes = ORDER.map((c) => verdicts[c].note).filter(Boolean).join("; ");
  if (notes) checks.push(screened.then((after) => guard.checkOut(notes, { ask: `Round table on ${event}`, fallback: "", channel: "roundtable", on: "meeting", after })).then((g) => g.replaced && ORDER.forEach((c) => { verdicts[c].note = ""; })));
  const [gin] = await Promise.all([screened, ...checks]);
  if (gin?.blocked) return { talk: [["head", gin.refusal, { llm: false, verified: false, refused: true }]], verdicts: Object.fromEntries(ORDER.map((c) => [c, { verdict: "deferred", note: "" }])), facts: [], documents: [], refused: true, guard: { in: gin.verdict, categories: gin.categories } };
  trace.step("human", "plan goes to the player for the week", { verdicts: ORDER.map((c) => `${c} ${verdicts[c].verdict}`).join(", ") });
  return { talk, verdicts, facts: sheet.facts, documents: given.map(rag.public_) };
}
