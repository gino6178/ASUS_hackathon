// A coach agent turn: pick the coach, ground it in the facts sheet and the player's memory, generate with the local
// LLM, verify every number, and learn anything durable the player said. If the model is down, answer from facts.
import { chat } from "./llm.js";
import { check, addMissingCites, dropUnsupported } from "./verify.js";
import { factSheet, factsText } from "./facts.js";
import * as store from "./store.js";
import * as kb from "./kb.js";
import * as rag from "./rag.js";
import * as evolve from "./evolve.js";
import * as life from "./life.js";
import * as trace from "./trace.js";
import * as guard from "./safety/guard.js"; // Llama Guard 3 / Prompt Guard 2 on the CPU; skipped when not running

export const COACHES = {
  head: { name: "Head Coach", role: "chairs the coaching staff and keeps the weekly plan", keys: [] },
  tactics: { name: "Coach Lin", role: "tactics: where points are won and lost, positioning, game plans", keys: ["tactic", "zone", "where", "position", "defen", "attack", "opponent", "戰術", "防守", "站位"] },
  technique: { name: "Coach Kai", role: "stroke technique: net play, smashes, clears, errors", keys: ["net", "smash", "clear", "drop", "error", "technique", "grip", "殺球", "網前", "技術", "失誤"] },
  fitness: { name: "Coach Ren", role: "strength, conditioning, fatigue and injury risk", keys: ["tired", "fatigue", "knee", "ankle", "sore", "gym", "injur", "lunge", "膝", "累", "痠", "體能", "受傷"] },
  analyst: { name: "Coach Ada", role: "match data, habits and patterns", keys: ["data", "stat", "pattern", "habit", "percent", "數據", "習慣"] },
  // on Telegram only: meals from what the player has at home, timed around their sessions
  nutrition: { name: "Coach Mei", role: "nutrition and recovery: meals from the food the player has at home, timed around training", keys: ["eat", "food", "meal", "breakfast", "lunch", "dinner", "snack", "diet", "protein", "cook", "fridge", "吃", "餐", "食", "營養", "飲食", "冰箱", "煮"] },
};

const AREA = {
  head: null,
  tactics: ["match", "points", "beaten", "zone", "pattern", "read"],
  technique: ["errors", "errtypes", "net", "netgame", "pattern", "stretch"],
  fitness: ["load", "lunges", "kneedeep", "kneeright", "stretch"],
  analyst: ["read", "readpct", "stretch", "pattern", "zone", "points"],
  nutrition: ["load", "lunges", "match"],
};
// what each coach may look up in the document corpus (rag.js), besides the research findings every coach can cite
const RAG = {
  head: { types: ["drills", "laws", "playbook", "venue"] },
  tactics: { types: ["drills", "laws", "playbook"] },
  technique: { types: ["drills", "laws", "playbook"] },
  fitness: { types: ["drills", "playbook"] },
  analyst: { types: ["drills", "laws", "playbook"] },
  nutrition: { types: ["foods", "drills", "playbook"], areas: ["nutrition"] }, // food data and the fuelling guide
};
const scoped = (sheet, coachId) => (AREA[coachId] ? { ...sheet, facts: sheet.facts.filter((f) => AREA[coachId].includes(f.key)) } : sheet);

export function route(text, fallback = "head") {
  const t = text.toLowerCase();
  let best = fallback, score = 0;
  for (const [id, c] of Object.entries(COACHES)) {
    const s = c.keys.filter((k) => t.includes(k)).length;
    if (s > score) { best = id; score = s; }
  }
  return best;
}

function system(coachId, sheet, player, evidence, ruleSet, ref = { text: "" }) {
  const c = COACHES[coachId];
  const mem = player?.memories?.length ? player.memories.slice(-12).map((m) => `- ${m.text}`).join("\n") : "- (nothing yet)";
  const plan = player?.plan?.goals?.length ? player.plan.goals.map((g) => `- ${g}`).join("\n") : "- (no plan agreed yet)";
  return `You are ${c.name}, the ${c.role}, on ShuttleCoach, a badminton coaching staff of AI agents that runs on the player's own hardware.
You are talking with ${sheet.name} after their match.

FACTS you may use (cite them like [F2]); these are the only numbers you may state:
${factsText(scoped(sheet, coachId))}

WHAT YOU REMEMBER ABOUT THE PLAYER:
${mem}

THIS WEEK'S PLAN:
${plan}

${life.context(player)}

YOUR PLAYBOOK (rules your coaching staff has agreed; follow them):
${ruleSet.map((r) => `- ${r.text}`).join("\n") || "- (none)"}

EVIDENCE from sports-science papers (cite like [E14] when it supports your advice; these are other people's studies, never present their numbers as the player's):
${evidence.map((e) => `[${e.id}] ${e.claim} Coaching use: ${e.practice} (${kb.cite(e.paper)})`).join("\n") || "(none found for this question)"}

REFERENCE documents (the Laws of Badminton, the staff's drill library, food data, playbooks, venues; cite like [D2] when you use one; general references, never the player's own numbers; the Laws in force now apply, a law from 4 January 2027 is only a coming change):
${ref.text || "(none found for this question)"}

Rules:
- Use only numbers that appear in FACTS or that the player wrote, or that a cited EVIDENCE or REFERENCE item states. Never invent statistics.
- A number from EVIDENCE or REFERENCE goes with its id in the same sentence ("below 1.15 m [D1]") and is never said to be the player's own.
- Put the fact id in the same sentence as every number it supports, like "14 net errors [F4]". For drills use small counts only (sets, reps, minutes up to 10).
- Respect what you remember: if they report pain or an injury, adapt the advice and never push through pain.
- Read each fact exactly as written: do not merge numbers from different facts or change what a number counts.
- Never advise deep knee bends or jumping when the player reports knee or ankle pain; lower the load instead.
- Reply in the language the player writes in (if they write Chinese, use Traditional Chinese as used in Taiwan), warm and direct, in 2 or 3 short sentences: ${coachId === "nutrition" ? "which meal or snack, from which foods they have, and when to eat it relative to their next session; cite a fact only if it changes the advice" : "what the data shows (with its number and fact id), why it matters for their game, and one concrete drill or action for this week"}.
- If the player asks about the rules or another general question (not about their own match), answer that question first and directly from the REFERENCE item that covers it, with its [D#]; then at most one sentence linking it to their game.
- Plan around their calendar: never schedule hard work on a match or exam day or just before one.
- For food, build meals from FOOD THEY HAVE AT HOME and say when to eat them relative to their next session; give portions as palms, fists or cups, never grams or calories. No supplements, no weight-cutting. Use the food data in REFERENCE to choose protein-rich or carbohydrate-rich foods, not to quote amounts.
- No markdown headings or tables.`;
}

const FALLBACK = (sheet, coachId, player) => {
  if (coachId === "nutrition") {
    const have = (player?.pantry || []).slice(-6).map((x) => x.item);
    return `I could not check a full meal plan, so here is the safe default: eat a simple meal${have.length ? ` from what you have (${have.join(", ")})` : ""} 2 to 3 hours before training, and a protein food with water afterwards.`;
  }
  const pick = { tactics: "zone", technique: "net", fitness: "load", analyst: "read", head: "points", nutrition: "load" }[coachId];
  const f = sheet.facts.find((x) => x.key === pick) ?? sheet.facts[1];
  return `Here is the measured fact I can stand behind: ${f.text.replace(/\.$/, "")} [${f.id}].`;
};

// one reply; history is [{role, content}] for the web chat, or taken from the store for a Telegram player
// lang: the interface language of the web app (zh-TW | en); the player's own message still decides when it is clearly
// in another language
export const replyLang = (lang) => (lang === "zh-TW" ? "\n- The app is shown in Traditional Chinese: reply in Traditional Chinese as used in Taiwan, unless the player clearly writes in another language."
  : lang === "en" ? "\n- The app is shown in English: reply in English, unless the player clearly writes in another language." : "");
// checked: the caller has already started the safety check of this text (Telegram, Messenger), or the text is code's
export async function reply({ text, coach, playerId, history = [], rulesOverride = null, record = true, lang = null, checked = false, channel = "web" }) {
  const player = playerId ? store.get(playerId) : null;
  // the player's message is checked (Llama Guard 3, CPU) while the coach's model writes; awaited after the draft
  const screened = checked ? guard.peek(text, { lang: lang ?? player?.prefs?.lang }) : guard.checkIn(text, { lang: lang ?? player?.prefs?.lang, channel });
  const sheet = factSheet(player?.athlete || "A");
  const coachId = coach && COACHES[coach] ? coach : route(text, player?.prefs?.coach || "head");
  const past = (player ? player.history.slice(-8) : history.slice(-8)).map((h) => ({ role: h.role, content: h.content }));
  trace.step("tool", "route to a coach", { coach: COACHES[coachId].name, facts: scoped(sheet, coachId).facts.length, memories: player?.memories?.length ?? 0 });
  // one retrieval for the research findings [E#] and the documents [D#]: keyword and vector search, fused, reranked
  const want = RAG[coachId], pantry = coachId === "nutrition" ? (player?.pantry || []).slice(-12).map((x) => x.item).join(", ") : "";
  // (documents Prompt Guard 2 says try to instruct the model are left out; cached per chunk, a no-op when it is off)
  const hits = await guard.screenDocs(await rag.search(pantry ? `${text} (food at home: ${pantry})` : text,
    { k: 8, types: [...want.types, "finding"], areas: want.areas ?? null, prefer: coachId === "head" ? null : coachId, exclude: [`playbook-${coachId}`] }).catch(() => []), (h) => h.text, { channel });
  const evidence = hits.filter((h) => h.type === "finding").slice(0, 3).map((h) => ({ ...h.finding, vec: undefined, score: h.rerank ?? h.cos }));
  const ref = rag.reference(hits.filter((h) => h.type !== "finding").slice(0, 3), text);
  trace.step("tool", "search the knowledge base", { query: text, hits: [...evidence.map((e) => e.id), ...ref.docs.map((d) => `${d.id}=${d.chunk}`)].join(" ") || "none", reranked: hits.reranked ?? false, ms: hits.ms?.total ?? null });
  const cited = [...evidence, ...ref.docs]; // what the verifier accepts numbers from, by id
  const ruleSet = rulesOverride ?? evolve.rules(coachId);
  // numbers the player wrote, that are in their memory, or that the agreed playbook states (90 degrees) are allowed
  const extra = `${text} ${(player?.memories || []).map((m) => m.text).join(" ")} ${ruleSet.map((r) => r.text).join(" ")} ${life.context(player)}`;
  // a question the Laws answer (the reranker is sure: rules questions score 0.65 to 0.98, match questions below 0.2) is
  // answered from that law first; without this the reply format pulls the model back to the match data
  const top = hits.find((h) => h.type !== "finding"), law = top?.type === "laws" && (top.rerank ?? 0) >= 0.5 ? ref.docs[0]?.id : null;
  const focus = law ? `\n- This question is about the Laws of Badminton: answer it first, directly, from [${law}].` : "";
  const msgs = [{ role: "system", content: system(coachId, sheet, player, evidence, ruleSet, ref) + focus + replyLang(lang) }, ...past, { role: "user", content: text }];

  let out, verdict, timing = null, tries = 0, model = false;
  try {
    for (; tries < 2; tries++) {
      const r = await chat(msgs, { temperature: tries ? 0.1 : 0.25, purpose: tries ? `rewrite the reply (${COACHES[coachId].name})` : `write the reply (${COACHES[coachId].name})` });
      out = r.text; timing = r.timing; verdict = check(out, sheet, extra, cited);
      trace.step("check", "verify every number", { ok: verdict.ok, numbers: verdict.numbers, bad: verdict.bad.join("; ") || null });
      if (verdict.ok) break;
      // a number that is in exactly one of this coach's facts but was left without its id (or given the wrong one)
      // gets the id by code, which saves a second model call; anything else is rewritten
      const fixed = addMissingCites(out, sheet, extra, { evidence: cited, pool: scoped(sheet, coachId).facts, wrongCite: true });
      if (fixed.added) {
        const v2 = check(fixed.text, sheet, extra, cited);
        trace.step("check", "add the missing fact id", { added: fixed.added, ok: v2.ok });
        if (v2.ok) { out = fixed.text; verdict = v2; break; }
      }
      // a sentence that still has an unsupported number is left out when enough of the reply passes; a rewrite
      // passed only about a third of the time under load and cost a second model call
      const cut = dropUnsupported(fixed.added ? fixed.text : out, sheet, extra, cited);
      if (cut) {
        const v3 = check(cut.text, sheet, extra, cited);
        trace.step("check", "drop the unsupported sentence", { dropped: cut.dropped, ok: v3.ok });
        if (v3.ok) { out = cut.text; verdict = v3; break; }
      }
      msgs.push({ role: "assistant", content: out }, { role: "user", content: `These numbers are not supported by the fact cited in their sentence: ${verdict.bad.join("; ")}. Rewrite the reply: every number must come from a fact, study or document cited in the same sentence, like [F4], [E14] or [D2].` });
    }
    model = verdict.ok;
    if (!verdict.ok) {
      const rejected = verdict.bad, draft = out;
      if (record) evolve.rejection({ coach: coachId, question: text, draft, bad: rejected }); // feeds the next reflection run
      out = FALLBACK(sheet, coachId, player); verdict = { ...check(out, sheet), rejected, draft };
      trace.step("check", "fall back to a measured fact", { reason: "the draft failed the verifier twice" });
    }
  } catch (e) {
    out = FALLBACK(sheet, coachId, player); verdict = { ...check(out, sheet), offline: String(e.message || e) };
  }
  // the safety checks: a message the guard stops gets a polite refusal (the draft is dropped); the model's reply is
  // checked before it is sent and, if the guard keeps it from the player, the measured fact goes instead
  const gin = screened ? await screened : null;
  if (gin?.blocked) return { coach: coachId, coachName: COACHES[coachId].name, text: gin.refusal, refused: true, guard: { in: gin.verdict, action: gin.action, categories: gin.categories },
    verified: { ok: true, numbers: [], bad: [] }, cites: [], evidence: [], documents: [], retrieval: { shown: [], evidence: [], reranked: false, ms: null }, playbook: { version: evolve.playbooks()[coachId]?.version, rules: ruleSet.length }, tries: tries + 1, timing };
  const gout = model ? await guard.checkOut(out, { ask: text, fallback: FALLBACK(sheet, coachId, player), channel, after: gin }) : null;
  if (gout?.replaced) { out = gout.text; verdict = { ...check(out, sheet), guarded: gout.categories }; }
  const cites = [...new Set(out.match(/\[[FED]\d+\]/g) || [])];
  const used = evidence.filter((e) => cites.includes(`[${e.id}]`)).map((e) => ({ id: e.id, claim: e.claim, cite: kb.cite(e.paper), title: e.paper.title, url: e.paper.url, studyType: e.studyType }));
  const documents = ref.docs.filter((d) => cites.includes(`[${d.id}]`)).map(rag.public_);
  return { coach: coachId, coachName: COACHES[coachId].name, text: out, verified: verdict, cites, evidence: used, documents,
    retrieval: { shown: ref.docs.map((d) => `${d.id}=${d.chunk}`), evidence: evidence.map((e) => e.id), reranked: hits.reranked ?? false, ms: hits.ms ?? null }, playbook: { version: evolve.playbooks()[coachId]?.version, rules: ruleSet.length }, tries: tries + 1, timing,
    guard: { in: gin?.verdict ?? "not checked", out: gout?.verdict ?? "not checked", ...(gout?.replaced ? { replaced: gout.categories } : {}) } };
}

// after a turn: ask the model for durable facts about the player (injuries, goals, schedule, preferences)
const BODY = /(knee|ankle|shoulder|back|wrist|elbow|hip|calf|hamstring|膝|腳踝|肩|腰|手腕|小腿)/i, HURT = /(sore|pain|hurt|injur|strain|sprain|tight|痛|痠|傷|拉傷|扭)/i;
export async function learn(playerId, text) {
  // health first: an injury or pain report is stored at once, without waiting for the model
  const quick = text.split(/(?<=[.!?。！？])\s*/).filter((x) => BODY.test(x) && HURT.test(x)).map((x) => x.trim().replace(/[.。]$/, ""));
  const saved = quick.length ? store.remember(playerId, quick.map((x) => `Player said: ${x}`)) : [];
  if (!/\b(i|i'm|im|my|me)\b|我|膝|痠|痛|目標|每週|想要|喜歡/i.test(text)) return saved;
  try {
    const r = await chat([
      { role: "system", content: "Extract durable facts a coach should remember about the player from their message: injuries or pain, goals, training schedule, availability, preferences. Return a JSON array of short English strings, or [] if none. JSON only." },
      { role: "user", content: text },
    ], { maxTokens: 120, temperature: 0, purpose: "extract what to remember" });
    const arr = JSON.parse((r.text.match(/\[[\s\S]*\]/) || ["[]"])[0]);
    const kept = store.remember(playerId, arr.filter((x) => typeof x === "string").slice(0, 3));
    if (kept.length || saved.length) trace.step("tool", "save to player memory", { items: [...saved, ...kept].join("; ") });
    return [...saved, ...kept];
  } catch { return saved; }
}
