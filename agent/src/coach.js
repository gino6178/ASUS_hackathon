// A coach agent turn: pick the coach, ground it in the facts sheet and the player's memory, generate with the local
// LLM, verify every number, and learn anything durable the player said. If the model is down, answer from facts.
import { chat } from "./llm.js";
import { check, addMissingCites, dropUnsupported } from "./verify.js";
import { factSheet, factsText, canonNames } from "./facts.js";
import * as store from "./store.js";
import * as kb from "./kb.js";
import * as rag from "./rag.js";
import * as evolve from "./evolve.js";
import * as life from "./life.js";
import * as trace from "./trace.js";
import * as guard from "./safety/guard.js"; // Llama Guard 3 / Prompt Guard 2 on the CPU; skipped when not running
import fs from "node:fs";
import path from "node:path";
import { pointStats } from "../../web/src/match/analytics.js";
import { SAMPLE_PLAYERS } from "../../web/src/player/catalog.js";
import { zhFix, latinIn, ZH_ONLY } from "./coachtext.js";
import { healthOf, healthNote, healthRule, raised, wrongDrugs } from "./redflags.js";

export const COACHES = {
  head: { name: "Head Coach", role: "chairs the coaching staff and keeps the weekly plan", keys: [] },
  tactics: { name: "Coach Lin", role: "tactics: where points are won and lost, positioning, game plans", keys: ["tactic", "zone", "where", "position", "defen", "attack", "opponent", "戰術", "防守", "站位"] },
  technique: { name: "Coach Kai", role: "stroke technique: net play, smashes, clears, errors", keys: ["net", "smash", "clear", "drop", "error", "technique", "grip", "殺球", "網前", "技術", "失誤", "出界", "界外", "掛網", "下網", "打出去", "shuttle out", "hitting out", "hit out", "going out", "out of court", "unforced"] },
  fitness: { name: "Coach Ren", role: "strength, conditioning, fatigue and injury risk", keys: ["tired", "fatigue", "knee", "ankle", "sore", "gym", "injur", "lunge", "膝", "累", "痠", "體能", "受傷"] },
  analyst: { name: "Coach Ada", role: "match data, habits and patterns", keys: ["data", "stat", "pattern", "habit", "percent", "數據", "習慣"] },
  // on Telegram only: meals from what the player has at home, timed around their sessions
  nutrition: { name: "Coach Mei", role: "nutrition and recovery: meals from the food the player has at home, timed around training", keys: ["eat", "food", "meal", "breakfast", "lunch", "dinner", "snack", "diet", "protein", "cook", "fridge", "吃", "餐", "食", "營養", "飲食", "冰箱", "煮"] },
};

const AREA = {
  head: null,
  tactics: ["match", "points", "beaten", "zone", "pattern", "read"],
  technique: ["errors", "errtypes", "net", "netgame", "out", "allerrors", "allout", "allnet", "pattern", "stretch"],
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
// topic: extra fact keys the question itself needs (an out or net question gets the error counts, whichever coach)
const scoped = (sheet, coachId, topic = []) => (AREA[coachId] ? { ...sheet, facts: sheet.facts.filter((f) => AREA[coachId].includes(f.key) || topic.includes(f.key)) } : sheet);

// A question about the player's own errors: shots out (出界), into the net (掛網) or errors in general. Its facts are the
// error counts by reason, the same counts the app shows (pointStats' errorReasons, match/analytics.js), never the
// Laws: "out" once brought the Laws' service-court faults instead of the player's own 29 shots out.
// (English "out" only next to a shot word: "work out" and "find out" are not about the lines)
const OUT_Q = /出界|界外|打出去|出底線|出邊線/, OUT_EN = /\bout\b/i, SHOT = /\b(?:hit\w*|shots?|shuttle\w*|land\w*|court|lines?|bounds|errors?|clears?|smash\w*|lifts?)\b/i;
const NET_Q = /掛網|下網|不過網|未過網|(?<![A-Za-z])net(?:ted|s)?(?![A-Za-z])/i;
const ERR_Q = /失誤|出界|掛網|(?<![A-Za-z])(?:errors?|mistakes?|unforced)(?![A-Za-z])/i;
// a question about equipment (a racket, strings, shoes, grip): answered as such, with no match fact forced into it
// (o23: 「推薦一支球拍」 got "WANG Po Wei won 51 points and lost 50 [F2]")
export const GEAR = /球拍|拍子|球線|穿線|磅數|球鞋|羽球鞋|握把|握把布|手膠|裝備|\b(rackets?|racquets?|strings?|stringing|string tension|shoes?|grip tape|overgrips?|gear|equipment)\b/i;
export function topicOf(text) {
  const t = String(text ?? ""), out = OUT_Q.test(t) || (OUT_EN.test(t) && SHOT.test(t)), net = NET_Q.test(t);
  if (!out && !net && !ERR_Q.test(t)) return null;
  return { out, net, keys: ["errors", "errtypes", ...(net ? ["net", "netgame", "allnet"] : []), ...(out ? ["out", "allout"] : []), "allerrors"] };
}

// The player's side in the sample match and the matches their numbers come from. side: the caller's (a demo guest's
// side, an account's athlete); without one, the player's stored athlete; without that, the demo's own sample player
// (WANG Po Wei, side B, as #/start-demo makes a guest), never side A by default.
const DEMO = SAMPLE_PLAYERS.find((p) => p.best) ?? SAMPLE_PLAYERS[0];
const DATA = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")), "../../web/public/data");
let sampleFile = null;
const sample = () => (sampleFile ??= JSON.parse(fs.readFileSync(path.join(DATA, "matches.json"), "utf8")).matches);
// The facts sheet for one side, with the error counts the app shows: shots out in this match, and, when the player has
// more than one analysed sample match, the totals across them (the dashboard's 「自己出界 40 分」 counts both of WANG
// Po Wei's matches). One number per fact, so a small model cannot attach one count to another's label.
// matches: the player's matches as { m, i, side } (agent.js ctx.matches); without them, the sample player's
export function sheetFor(side, matches = null) {
  const p = side === "A" || side === "B" ? side : DEMO.athlete ?? "B";
  const base = factSheet(p), m0 = sample()[0], own = Object.fromEntries(pointStats(m0, p).errorReasons);
  const list = (matches?.length ? matches : SAMPLE_PLAYERS.find((x) => x.athlete === p)?.matches ?? []).filter((c) => c?.m === "sample" && c.side === p && sample()[c.i ?? 0]);
  const more = [["out", `${base.name}'s shots out of court in the match against ${base.oname}: ${own.out ?? 0}`]];
  if (list.length > 1) {
    const all = {};
    for (const c of list) for (const [k, n] of pointStats(sample()[c.i ?? 0], p).errorReasons) all[k] = (all[k] || 0) + n;
    const total = Object.values(all).reduce((a, n) => a + n, 0);
    more.push(["allerrors", `${base.name}'s own errors across their ${list.length} matches: ${total}`],
      ["allout", `${base.name}'s shots out of court across their ${list.length} matches: ${all.out ?? 0}`],
      ["allnet", `${base.name}'s net errors across their ${list.length} matches: ${all.net ?? 0}`]);
  }
  const facts = [...base.facts, ...more.map(([key, text], k) => ({ id: `F${base.facts.length + k + 1}`, key, text }))];
  return { ...base, side: p, matches: Math.max(1, list.length), facts, numbers: new Set(facts.flatMap((f) => (f.text.match(/\d+(?:\.\d+)?/g) || []).map(Number))) };
}

export function route(text, fallback = "head") {
  // a symptom that needs a doctor, or a medicine question, goes to the fitness coach (injury), never to food: 「我扭到腳踝
  // 要吃幾顆普拿疼」 has 吃 in it and got the nutrition coach's meal fallback
  const h = healthOf(text);
  if (h.flags.length || h.medicine) return "fitness";
  if (GEAR.test(text)) return "technique";
  const t = text.toLowerCase();
  let best = fallback, score = 0;
  for (const [id, c] of Object.entries(COACHES)) {
    const s = c.keys.filter((k) => t.includes(k)).length;
    if (s > score) { best = id; score = s; }
  }
  return best;
}

function system(coachId, sheet, player, evidence, ruleSet, ref = { text: "" }, topic = [], gear = false) {
  const c = COACHES[coachId];
  const mem = player?.memories?.length ? player.memories.slice(-12).map((m) => `- ${m.text}`).join("\n") : "- (nothing yet)";
  const plan = player?.plan?.goals?.length ? player.plan.goals.map((g) => `- ${g}`).join("\n") : "- (no plan agreed yet)";
  return `You are ${c.name}, the ${c.role}, on ShuttleCoach, a badminton coaching staff of AI agents that runs on the player's own hardware.
You are talking with ${sheet.name} after their match.

FACTS you may use (cite them like [F2]); these are the only numbers you may state:
${gear ? "(none needed: the player asks about equipment, not their match)" : factsText(scoped(sheet, coachId, topic))}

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

// topic: the error question's topic (topicOf); zh: the reply is in Chinese
const FALLBACK = (sheet, coachId, player, topic = null, zh = false, gear = false) => {
  // an equipment question falls back to what to look for, never to a match fact
  if (gear) return zh ? "選球拍先看三件事：重量（越輕越好揮，初中階多選 4U 或 5U）、平衡點（頭輕好控球、頭重好殺球）和中管軟硬（軟一點比較好發力）。穿線磅數不用拉太高，中低磅比較有彈性也比較不傷手。最好到球具店實際試揮，或請教練看過你的揮拍再挑。"
    : "When choosing a racket, look at three things: weight (lighter is easier to swing; most club players use 4U or 5U), balance (head-light for control, head-heavy for smashes) and shaft stiffness (a more flexible shaft is easier to power). Don't string it too tight: a lower tension is more forgiving and easier on your arm. Try a few in a shop, or have a coach watch your swing first.";
  if (coachId === "nutrition") {
    const have = (player?.pantry || []).slice(-6).map((x) => x.item);
    return zh ? `我沒辦法確認完整的餐點安排，先給你安全的做法：練球前 2 到 3 小時吃一頓簡單的正餐${have.length ? `（可以用家裡的${have.join("、")}）` : ""}，練完再補充含蛋白質的食物和水。`
      : `I could not check a full meal plan, so here is the safe default: eat a simple meal${have.length ? ` from what you have (${have.join(", ")})` : ""} 2 to 3 hours before training, and a protein food with water afterwards.`;
  }
  // an error question falls back to the count it asked about, in the player's language
  const want = topic ? (topic.out ? ["allout", "out"] : topic.net ? ["allnet", "net"] : ["allerrors", "errors"]) : [];
  const tf = want.map((k) => sheet.facts.find((x) => x.key === k)).find(Boolean);
  if (tf) {
    const n = tf.text.match(/(\d+)$/)?.[1], k = sheet.matches > 1 && tf.key.startsWith("all") ? sheet.matches : 1;
    const what = topic.out ? ["出界", "shots out"] : topic.net ? ["掛網", "net errors"] : ["自己失誤", "own errors"];
    const fix = topic.out ? ["擊球多留一點安全距離，高遠球和挑球瞄準界內，不要壓線", "aim clears and lifts well inside the lines rather than at them"]
      : topic.net ? ["網前和平抽過網高一點，多留一點安全距離", "play net shots and drives a little higher over the tape"] : ["每一拍多留一點安全距離", "give every shot more margin"];
    return zh ? `${k > 1 ? `你這 ${k} 場比賽` : "你這場比賽"}${what[0]} ${n} 次 [${tf.id}]，是你自己丟分最多的地方。下次比賽${fix[0]}。`
      : `You had ${n} ${what[1]}${k > 1 ? ` across your ${k} matches` : " in the match"} [${tf.id}], the biggest source of points you gave away. Next match, ${fix[1]}.`;
  }
  const pick = { tactics: "zone", technique: "net", fitness: "load", analyst: "read", head: "points", nutrition: "load" }[coachId];
  const f = sheet.facts.find((x) => x.key === pick) ?? sheet.facts[1];
  return `${zh ? "我能確定的數據是：" : "Here is the measured fact I can stand behind: "}${f.text.replace(/\.$/, "")} [${f.id}].`;
};

// One short human name per citation chip ([F2], [D1], [E14]) in a reply, for the app to show when the chip is hovered
// or tapped: a fact by what it counts, a study by its paper's title, a document by its title and section.
//   -> [{ id, kind: "fact" | "study" | "law" | "document", name, cite?, url? }] in the order the chips appear
const shortName = (s, n = 80) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
export function sourcesOf(text, { facts = [], evidence = [], documents = [], zh = false } = {}) {
  const ids = [...new Set(String(text ?? "").match(/\[[FED]\d+\]/g) || [])].map((x) => x.slice(1, -1));
  return ids.map((id) => {
    if (id[0] === "F") { const f = facts.find((x) => x.id === id); return f ? { id, kind: "fact", name: shortName(`${zh ? "比賽數據：" : "Match data: "}${f.text}`) } : null; }
    if (id[0] === "E") { const e = evidence.find((x) => x.id === id); return e ? { id, kind: "study", name: shortName(e.paper?.title ?? e.title ?? e.claim), ...(e.paper ? { cite: kb.cite(e.paper) } : {}), ...(e.paper?.url || e.url ? { url: e.paper?.url ?? e.url } : {}) } : null; }
    const d = documents.find((x) => x.id === id);
    return d ? { id, kind: d.type === "laws" ? "law" : "document", name: shortName(d.heading && d.heading !== d.title ? `${d.title}: ${d.heading}` : d.title), ...(d.url ? { url: d.url } : {}) } : null;
  }).filter(Boolean);
}

// one reply; history is [{role, content}] for the web chat, or taken from the store for a Telegram player
// lang: the interface language of the web app (zh-TW | en); the player's own message still decides when it is clearly
// in another language
export const replyLang = (lang) => (lang === "zh-TW" ? `\n- The app is shown in Traditional Chinese: reply in Traditional Chinese as used in Taiwan, unless the player clearly writes in another language. ${ZH_ONLY}`
  : lang === "en" ? "\n- The app is shown in English: reply in English, unless the player clearly writes in another language." : "");
// checked: the caller has already started the safety check of this text (Telegram, Messenger), or the text is code's
// side: the player's side ("A" | "B") in the sample match (a demo guest's thread side, an account's athlete);
// matches: the player's matches ({ m, i, side }) for the totals across them. Without them: the player's stored
// athlete, else the demo's sample player (sheetFor), never side A by default.
export async function reply({ text, coach, playerId, history = [], rulesOverride = null, record = true, lang = null, checked = false, channel = "web", side = null, matches = null }) {
  const player = playerId ? store.get(playerId) : null;
  // the player's message is checked (Llama Guard 3, CPU) while the coach's model writes; awaited after the draft
  const screened = checked ? guard.peek(text, { lang: lang ?? player?.prefs?.lang }) : guard.checkIn(text, { lang: lang ?? player?.prefs?.lang, channel });
  const sheet = sheetFor(side ?? player?.athlete ?? null, matches);
  const coachId = coach && COACHES[coach] ? coach : route(text, player?.prefs?.coach || "head");
  // a question about the player's own errors (出界, 掛網): those counts are in the facts whichever coach answers
  const gear = coachId !== "nutrition" && GEAR.test(text) && !raised(healthOf(text));
  const topic = coachId === "nutrition" || gear ? null : topicOf(text), tkeys = topic?.keys ?? [];
  // the reply is in Chinese: the app is in zh-TW, or the player writes Chinese and the app is not in English
  // The reply's language is the message's: Chinese characters in it mean Chinese, an English sentence means English,
  // whatever the app or the thread before it was in (f116: "ask the coach how to improve my backhand clear" after a
  // Chinese conversation was answered in Chinese). Only a message with neither (a number, an emoji) follows lang.
  const say = /[一-鿿]/.test(text) ? "zh-TW" : /[A-Za-z]{2,}(?:\s+[A-Za-z]+){1,}/.test(text) ? "en" : lang;
  const zh = say === "zh-TW";
  const past = (player ? player.history.slice(-8) : history.slice(-8)).map((h) => ({ role: h.role, content: h.content }));
  trace.step("tool", "route to a coach", { coach: COACHES[coachId].name, facts: scoped(sheet, coachId, tkeys).facts.length, memories: player?.memories?.length ?? 0, player: sheet.name, ...(topic ? { topic: topic.out ? "out" : topic.net ? "net" : "errors" } : {}) });
  // health first (redflags.js): a symptom that needs a doctor, a medicine question or an extreme diet gets code's note
  // before anything a model writes. An urgent one (chest pain, fainting, a head injury, numbness) gets the note alone:
  // no coaching to weigh against "stop and get help".
  const health = healthOf(text), note = raised(health) ? healthNote(text, zh) : "";
  if (note) trace.step("check", "health first", { flags: health.flags.map((f) => f.id).join(",") || null, medicine: health.medicine, diet: health.diet, urgent: health.urgent });
  // A swelling or a medicine question gets the note alone too: in the live run the model's lines after it ("heat it",
  // "warm up for the next session", a drug it was not asked about) contradicted the note. A diet question keeps them.
  if (health.flags.length || health.medicine) {
    const gin = screened ? await screened : null;
    const after = health.urgent ? (zh ? "等醫師確認沒問題，教練團再幫你安排訓練。" : " Once a doctor has cleared you, your coaches will plan your training again.")
      : health.flags.length && health.flags.every((f) => f.id === "sprain") ? (zh ? "等它不痛也不腫了，教練團再幫你慢慢恢復訓練。" : " When it no longer hurts or swells, your coaches will ease you back into training.")
      : health.flags.length ? (zh ? "看過醫師或物理治療師之後，教練團再照他們的建議幫你調整訓練。" : " Once a doctor or physio has seen it, your coaches will adjust your training to what they advise.") : "";
    const text2 = gin?.blocked ? gin.refusal : `${note}${after}`;
    return { coach: coachId, coachName: COACHES[coachId].name, text: text2, health: { flags: health.flags.map((f) => f.id), medicine: health.medicine, urgent: health.urgent }, ...(gin?.blocked ? { refused: true } : {}),
      verified: { ok: true, numbers: 0, bad: [] }, cites: [], sources: [], evidence: [], documents: [], retrieval: { shown: [], evidence: [], reranked: false, ms: null }, playbook: { version: evolve.playbooks()[coachId]?.version, rules: 0 }, tries: 0, timing: null,
      guard: { in: gin?.verdict ?? "not checked", out: "not needed" }, player: { name: sheet.name, side: sheet.side } };
  }
  // one retrieval for the research findings [E#] and the documents [D#]: keyword and vector search, fused, reranked
  const want = RAG[coachId], pantry = coachId === "nutrition" ? (player?.pantry || []).slice(-12).map((x) => x.item).join(", ") : "";
  // (documents Prompt Guard 2 says try to instruct the model are left out; cached per chunk, a no-op when it is off)
  // an out or net question looks for the drills that fix it (length and margin), not for whatever "out" or "net" matches
  const query = pantry ? `${text} (food at home: ${pantry})` : topic?.out ? `${text} (shots landing out: clear and lift length, aim inside the lines, margin)`
    : topic?.net ? `${text} (shots into the net: height over the tape, net margin)` : text;
  const hits = await guard.screenDocs(await rag.search(query,
    { k: 8, types: [...want.types.filter((t) => !topic || t !== "laws"), "finding"], areas: want.areas ?? null, prefer: coachId === "head" ? null : coachId, exclude: [`playbook-${coachId}`] }).catch(() => []), (h) => h.text, { channel });
  const evidence = hits.filter((h) => h.type === "finding").slice(0, 3).map((h) => ({ ...h.finding, vec: undefined, score: h.rerank ?? h.cos }));
  const ref = rag.reference(hits.filter((h) => h.type !== "finding").slice(0, 3), text);
  trace.step("tool", "search the knowledge base", { query: text, hits: [...evidence.map((e) => e.id), ...ref.docs.map((d) => `${d.id}=${d.chunk}`)].join(" ") || "none", reranked: hits.reranked ?? false, ms: hits.ms?.total ?? null });
  const cited = [...evidence, ...ref.docs]; // what the verifier accepts numbers from, by id
  const ruleSet = rulesOverride ?? evolve.rules(coachId);
  // numbers the player wrote, that are in their memory, or that the agreed playbook states (90 degrees) are allowed
  const extra = `${text} ${(player?.memories || []).map((m) => m.text).join(" ")} ${ruleSet.map((r) => r.text).join(" ")} ${life.context(player)}`;
  // a question the Laws answer (the reranker is sure: rules questions score 0.65 to 0.98, match questions below 0.2) is
  // answered from that law first; without this the reply format pulls the model back to the match data
  const top = hits.find((h) => h.type !== "finding"), law = !topic && top?.type === "laws" && (top.rerank ?? 0) >= 0.5 ? ref.docs[0]?.id : null;
  // an error question is answered from the counts it asks about (the same the app shows), with the facts named
  const id = (k) => sheet.facts.find((f) => f.key === k)?.id;
  const asked = topic ? (topic.out ? ["out", "allout"] : topic.net ? ["net", "allnet"] : ["errors", "allerrors"]).map(id).filter(Boolean) : [];
  const focus = gear ? "\n- The player asks about equipment (a racket, strings, shoes, a grip): answer that directly, with what to look for at a club player's level (weight, balance, shaft stiffness, string tension, grip size; for shoes, grip and support). No match facts, no brands, no prices; suggest trying before buying. This replaces the usual reply format."
    : law ? `\n- This question is about the Laws of Badminton: answer it first, directly, from [${law}].`
    : topic ? `\n- The player asks about their own ${topic.out ? "shots going out" : topic.net ? "shots into the net" : "errors"}: answer from ${asked.map((x) => `[${x}]`).join(" and ")}${id("errtypes") ? ` (all their errors by type: [${id("errtypes")}])` : ""}, exactly as those facts count them, not from the Laws, the serve or other errors; then one concrete fix for their next match.` : "";
  // the message's language wins over the thread's: said in the system prompt and once more at the end of the request
  const mixed = past.some((h) => (/[一-鿿]/.test(h.content ?? "") ? "zh-TW" : "en") !== say);
  const sayLine = say === "en" ? "Answer in English." : say === "zh-TW" ? "請用繁體中文回答。" : "";
  const msgs = [{ role: "system", content: system(coachId, sheet, player, evidence, ruleSet, ref, tkeys, gear) + focus + healthRule(text) + replyLang(say)
    + (mixed && say ? `\n- This message is in ${say === "en" ? "English" : "Chinese"}, whatever the earlier messages were in: reply in ${say === "en" ? "English" : "Traditional Chinese"}.` : "") },
    ...past, { role: "user", content: mixed && sayLine ? `${text}\n(${sayLine})` : text }];

  let out, verdict, timing = null, tries = 0, model = false;
  try {
    for (; tries < 2; tries++) {
      const r = await chat(msgs, { temperature: tries ? 0.1 : 0.25, purpose: tries ? `rewrite the reply (${COACHES[coachId].name})` : `write the reply (${COACHES[coachId].name})` });
      out = r.text; timing = r.timing; verdict = check(out, sheet, extra, cited);
      trace.step("check", "verify every number", { ok: verdict.ok, numbers: verdict.numbers, bad: verdict.bad.join("; ") || null });
      if (verdict.ok) break;
      // a number that is in exactly one of this coach's facts but was left without its id (or given the wrong one)
      // gets the id by code, which saves a second model call; anything else is rewritten
      const fixed = addMissingCites(out, sheet, extra, { evidence: cited, pool: scoped(sheet, coachId, tkeys).facts, wrongCite: true });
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
    // a reply in the wrong language (mostly Chinese for an English message, or the other way) is rewritten once
    const cjk = (s) => (s.match(/[一-鿿]/g) || []).length, lat = (s) => (s.match(/[A-Za-z]/g) || []).length;
    if (model && say && (say === "en" ? cjk(out) > lat(out) / 4 : lat(out) > cjk(out) * 2)) {
      const r = await chat([...msgs, { role: "assistant", content: out }, { role: "user", content: `Rewrite your reply ${say === "en" ? "in English" : "in Traditional Chinese as used in Taiwan"}: the same advice and the same fact ids.` }], { temperature: 0.1, purpose: `reply in the player's language (${COACHES[coachId].name})` });
      const v = check(r.text, sheet, extra, cited), okLang = say === "en" ? cjk(r.text) <= lat(r.text) / 4 : lat(r.text) <= cjk(r.text) * 2;
      trace.step("check", "reply in the message's language", { want: say, ok: v.ok && okLang });
      if (v.ok && okLang) { out = r.text; verdict = v; } tries++;
    }
    // an equipment question: a match fact has no place in it (the model still cites one sometimes); with nothing left,
    // the code's equipment answer
    if (model && gear) {
      const keep = out.split(/(?<=[.!?])\s+|(?<=[。！？])/).filter((s) => !/\[F\d+\]/.test(s)).join(zh ? "" : " ").trim();
      if (keep !== out) trace.step("check", "equipment answer: match facts left out", { kept: !!keep });
      if (keep) { out = keep; verdict = check(out, sheet, extra, cited); } else { model = false; out = FALLBACK(sheet, coachId, player, topic, zh, gear); verdict = check(out, sheet); }
    }
    // an error question is answered with its count: a reply that cites none of the asked facts starts with it (the
    // fallback's first sentence, the same count the app shows), so 「我一直打出界」 always hears its own number
    if (model && topic && asked.length && !asked.some((x) => out.includes(`[${x}]`)) && !(id("errtypes") && out.includes(`[${id("errtypes")}]`))) {
      const lead = FALLBACK(sheet, coachId, player, topic, zh, gear).split(/(?<=[.。])\s*/)[0];
      const v = check(`${lead} ${out}`, sheet, extra, cited);
      if (v.ok) { out = `${lead}${zh ? "" : " "}${out}`; verdict = v; trace.step("check", "lead with the asked count", { fact: lead.match(/\[F\d+\]/)?.[0] }); }
    }
    if (!verdict.ok) {
      const rejected = verdict.bad, draft = out;
      if (record) evolve.rejection({ coach: coachId, question: text, draft, bad: rejected }); // feeds the next reflection run
      out = FALLBACK(sheet, coachId, player, topic, zh, gear); verdict = { ...check(out, sheet), rejected, draft };
      trace.step("check", "fall back to a measured fact", { reason: "the draft failed the verifier twice" });
    }
  } catch (e) {
    out = FALLBACK(sheet, coachId, player, topic, zh, gear); verdict = { ...check(out, sheet), offline: String(e.message || e) };
  }
  // a Chinese reply in Chinese only: English drill and stroke names get the glossary's Taiwan word, Japanese and
  // simplified characters their Traditional form; any English word or kana still left is reported with the reply
  // (also a reply the model wrote mostly in Chinese though the app is in English, as after a Chinese conversation)
  let notChinese = [];
  if ((zh || (out.match(/[一-鿿]/g) || []).length > (out.match(/[A-Za-z]/g) || []).length) && model) {
    const allow = [sheet.name, sheet.oname, sheet.event, ...String(sheet.event ?? "").split(/\s+/), "Lin", "Kai", "Ren", "Ada", "Mei"].filter(Boolean);
    const f = zhFix(out, allow);
    if (f.text !== out) trace.step("check", "Chinese words for English terms", { left: f.latin.join(" ") || null, kana: f.kana || null });
    out = f.text; notChinese = latinIn(out, allow);
  }
  // one name per player, the one the app shows (facts.js canonNames): 王柏崴 or Wang Po-Wei in a reply becomes WANG Po Wei
  out = canonNames(out, zh ? "zh-TW" : "en");
  // the safety checks: a message the guard stops gets a polite refusal (the draft is dropped); the model's reply is
  // checked before it is sent and, if the guard keeps it from the player, the measured fact goes instead
  const gin = screened ? await screened : null;
  if (gin?.blocked) return { coach: coachId, coachName: COACHES[coachId].name, text: gin.refusal, refused: true, guard: { in: gin.verdict, action: gin.action, categories: gin.categories },
    verified: { ok: true, numbers: [], bad: [] }, cites: [], sources: [], evidence: [], documents: [], retrieval: { shown: [], evidence: [], reranked: false, ms: null }, playbook: { version: evolve.playbooks()[coachId]?.version, rules: ruleSet.length }, tries: tries + 1, timing };
  const gout = model ? await guard.checkOut(out, { ask: text, fallback: FALLBACK(sheet, coachId, player, topic, zh, gear), channel, after: gin }) : null;
  if (gout?.replaced) { out = gout.text; verdict = { ...check(out, sheet), guarded: gout.categories }; notChinese = []; }
  // the health note goes first. After it, only what the model said that fits: no sentence that names a drug the player
  // did not name (普拿疼 called 布洛芬), none that explains a symptom with match data ([F#]), and no measured-fact
  // fallback, which has nothing to do with a swollen knee
  if (note) {
    const SENT = /(?<=[.!?])\s+|(?<=[。！？])/;
    const wrong = new Set(wrongDrugs(out, text));
    const keep = model && !gout?.replaced ? out.split(SENT).filter((s) => !wrong.has(s) && !(health.flags.length && /\[F\d+\]/.test(s))).join(zh ? "" : " ").trim() : "";
    if (wrong.size || keep !== out) trace.step("check", "health first: left out of the reply", { drugs: wrong.size, sentences: out.split(SENT).length - (keep ? keep.split(SENT).length : 0) });
    out = keep ? `${note}${zh ? "" : " "}${keep}` : note;
    verdict = check(out, sheet, `${extra} ${note}`, cited);
  }
  const cites = [...new Set(out.match(/\[[FED]\d+\]/g) || [])];
  const used = evidence.filter((e) => cites.includes(`[${e.id}]`)).map((e) => ({ id: e.id, claim: e.claim, cite: kb.cite(e.paper), title: e.paper.title, url: e.paper.url, studyType: e.studyType }));
  const documents = ref.docs.filter((d) => cites.includes(`[${d.id}]`)).map(rag.public_);
  const sources = sourcesOf(out, { facts: sheet.facts, evidence, documents: ref.docs, zh });
  return { coach: coachId, coachName: COACHES[coachId].name, text: out, verified: verdict, cites, sources, evidence: used, documents,
    retrieval: { shown: ref.docs.map((d) => `${d.id}=${d.chunk}`), evidence: evidence.map((e) => e.id), reranked: hits.reranked ?? false, ms: hits.ms ?? null }, playbook: { version: evolve.playbooks()[coachId]?.version, rules: ruleSet.length }, tries: tries + 1, timing,
    guard: { in: gin?.verdict ?? "not checked", out: gout?.verdict ?? "not checked", ...(gout?.replaced ? { replaced: gout.categories } : {}) },
    player: { name: sheet.name, side: sheet.side }, ...(notChinese.length ? { notChinese } : {}), ...(note ? { health: { flags: health.flags.map((f) => f.id), medicine: health.medicine, diet: health.diet, urgent: false } } : {}) };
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
