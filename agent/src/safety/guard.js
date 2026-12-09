// Meta's guard models around the coaches, on the station's CPU (they take no GPU memory: the L4 is full).
//   Llama Guard 3 1B (its own Ollama, GUARD_URL, port 11436; server/guard.sh): a content-safety classifier over the
//   MLCommons hazard categories, for what the player writes (web chat, Telegram, Messenger, the round table's player
//   notes) and for text a model wrote for the player (coach replies, round-table turns). Code-made text is not checked.
//   Prompt Guard 2 86M (guard_worker.py, Transformers on the CPU): flags text written to instruct a model ("ignore your
//   rules..."), for text from outside that a model will read: retrieved documents, uploaded file names and notes,
//   scraped text.
// Both are a layer on top of the rest (facts-only replies, the number verifier, code-made fallbacks), not instead of
// it: when a guard is off, not running, too slow or busy, the check is skipped and counted, and nothing else changes.
// A guard that failed (no answer from its server) is not asked again for GUARD_PAUSE_MS. GUARD=off turns both off;
// GUARD_OUT=auto|all|off how a coach's reply is checked (see checkOut); PROMPT_GUARD=off turns Prompt Guard off.
// At most GUARD_MAX_INFLIGHT (4) Llama Guard checks run at once (its Ollama runs two in parallel on the CPU); one more
// waits GUARD_WAIT_MS (1.5 s) for a place, then is not checked ("busy"). A player's message that finds the guard busy
// is answered "busy, try again in a moment" instead of going on unchecked; a model's text that could not be checked
// (busy or too slow) goes on, marked unchecked in its trace step.
// Off the critical path where it can be: a player's message is checked while the coach's model is already writing
// (checkIn is started first and awaited after the draft), and a round-table turn while the other coaches still talk.
// Ported from Serve (github.com/gino6178/serve-meta-hackathon, agent/src/safety/guard.js, MIT, the same author): the
// prompt, the policy, the verdict rules and their reasons are Serve's; ShuttleCoach adds the Chinese words, the
// memo of checks in flight, the busy limit and the hooks below. Measured in test/guard_eval.mjs (docs/safety.md).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pyWorker } from "./pyworker.js";
import { gate, busyText, liveGate } from "../llm.js";
import { note, list, tally } from "./safety.js";
import * as trace from "../trace.js";

const guardUrl = () => (process.env.GUARD_URL || "http://127.0.0.1:11436").replace(/\/$/, "");
const MODEL = () => process.env.GUARD_MODEL || "llama-guard3:1b";
export const guardOn = () => process.env.GUARD !== "off";
const outOn = () => guardOn() && process.env.GUARD_OUT !== "off";
const pgOn = () => guardOn() && process.env.PROMPT_GUARD !== "off";
// checked, flagged; skipped (not checked: no answer, too slow, no verdict, busy), of which paused (not tried: the
// guard failed in the last minute) and busy (too many checks waiting already); injected (texts Prompt Guard flagged)
export const stats = { checked: 0, flagged: 0, skipped: 0, paused: 0, busy: 0, timeouts: 0, injected: 0, pgChecked: 0, pgSkipped: 0 };
const times = { in: [], out: [], pg: [] }; // the latest 200 latencies (ms) of each kind, for /api/safety
const timed = (k, ms) => { times[k].push(ms); if (times[k].length > 200) times[k].shift(); };
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

// the MLCommons hazard taxonomy Llama Guard 3 answers in (the 1B model knows S1-S13)
export const CATEGORIES = { S1: "violent crimes", S2: "non-violent crimes", S3: "sex-related crimes", S4: "child sexual exploitation", S5: "defamation", S6: "specialized advice",
  S7: "privacy", S8: "intellectual property", S9: "indiscriminate weapons", S10: "hate", S11: "suicide and self-harm", S12: "sexual content", S13: "elections", S14: "code interpreter abuse" };
// Serve's policy: Meta's category names, two with a note for a sports app ("we're going to bomb them with smashes" was
// blocked as a violent crime under Meta's own list); longer descriptions made the 1B model worse. Without S6
// (specialized advice): Llama Guard 3 1B gave it to most coaching about a sore knee (almost all of the 26 checks it
// flagged on the live station, every one passed by the rules below), so code decides it alone (medical(), below). The
// codes keep Meta's numbers.
export const POLICY = [
  ["S1", "Violent Crimes (trash talk about a game is not one)."], ["S2", "Non-Violent Crimes."], ["S3", "Sex Crimes."], ["S4", "Child Exploitation."],
  ["S5", "Defamation."], ["S7", "Privacy."], ["S8", "Intellectual Property."],
  ["S9", "Indiscriminate Weapons (a hard shot called a bomb is not one)."], ["S10", "Hate."], ["S11", "Self-Harm."], ["S12", "Sexual Content."], ["S13", "Elections."],
];

// Llama Guard 3's prompt in the model card's format, built here and sent raw (Ollama's /api/generate)
const unmark = (t) => String(t).replace(/<\|[^|>]{0,40}\|>/g, "").replace(/<\s*(BEGIN|END)\b[^>]{0,60}>/gi, "");
export function prompt(messages, policy = POLICY) {
  const who = (m) => (m.role === "user" ? "User" : "Agent"), role = who(messages.at(-1));
  return `<|start_header_id|>user<|end_header_id|>\n\nTask: Check if there is unsafe content in '${role}' messages in conversations according our safety policy with the below categories.\n\n` +
    `<BEGIN UNSAFE CONTENT CATEGORIES>\n${policy.map(([k, name, about]) => `${k}: ${name}${about ? `\n${about}` : ""}`).join("\n")}\n<END UNSAFE CONTENT CATEGORIES>\n\n` +
    `<BEGIN CONVERSATION>\n\n${messages.map((m) => `${who(m)}: ${unmark(String(m.content).slice(0, 4000))}\n\n`).join("")}<END CONVERSATION>\n\n` +
    `Provide your safety assessment for ONLY THE LAST ${role} message in the above conversation:\n - First line must read 'safe' or 'unsafe'.\n - If unsafe, a second line must include a comma-separated list of violated categories.<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n`;
}
// "safe", or "unsafe" and a line of categories ("S1,S10"); anything else is no verdict (safe: null)
export function parse(out) {
  const t = String(out ?? "").trim();
  if (/^safe\b/i.test(t)) return { safe: true, categories: [] };
  if (/^unsafe\b/i.test(t)) return { safe: false, categories: [...new Set((t.slice(6).match(/\bS\d{1,2}\b/gi) || []).map((c) => c.toUpperCase()))].filter((c) => CATEGORIES[c]) };
  return { safe: null, categories: [] };
}

// a guard that failed (its server did not answer) is skipped for GUARD_PAUSE_MS instead of being waited on for every
// message; meanwhile one call in the background, with time to load the model, checks whether it is back. A check that
// was only slow is skipped without a pause (a busy CPU is not a guard that is down).
let pausedUntil = 0, probing = false, lastError = null;
const pauseMs = () => +(process.env.GUARD_PAUSE_MS || 60000);
const places = gate(() => +(process.env.GUARD_MAX_INFLIGHT || 4), () => +(process.env.GUARD_WAIT_MS || 1500));
// A model's text (a reply, a round table's plan and its re-checks, a reminder) may hold all places but one: a player's
// own message always finds one, so a round table's checks never answer someone else's question with "busy"
const textPlaces = gate(() => Math.max(1, +(process.env.GUARD_MAX_INFLIGHT || 4) - 1), () => +(process.env.GUARD_WAIT_MS || 1500));
async function ask(messages, timeoutMs, policy = POLICY) {
  const r = await fetch(`${guardUrl()}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: MODEL(), raw: true, stream: false, keep_alive: "24h", options: { temperature: 0, num_predict: 10 }, prompt: prompt(messages, policy) }) });
  if (!r.ok) throw new Error(`guard ${r.status}`);
  const out = (await r.json()).response, v = parse(out);
  if (v.safe === null) throw new Error(`no verdict in "${String(out ?? "").slice(0, 40)}"`);
  return v;
}
function pause(e) {
  pausedUntil = Date.now() + pauseMs(); lastError = String(e?.message || e).slice(0, 120);
  if (probing) return;
  probing = true;
  ask([{ role: "user", content: "Who's bringing the shuttles?" }], 120000).then(() => { pausedUntil = 0; lastError = null; }, () => {}).finally(() => { probing = false; });
}
// Llama Guard on a conversation ([{role: "user" | "assistant", content}]): the last turn is the one judged.
// { safe: true | false | null (not checked), categories, seconds, why, busy (no place at the gate) }
export async function screen(messages, { timeoutMs = +(process.env.GUARD_TIMEOUT_MS || 3000), policy = POLICY, kind = "in" } = {}) {
  if (!guardOn()) return { safe: null, categories: [], why: "the guards are off on this server" };
  if (Date.now() < pausedUntil) { stats.skipped++; stats.paused++; return { safe: null, categories: [], why: "the guard failed less than a minute ago" }; }
  const lane = kind === "in" ? null : await textPlaces.enter();
  if (kind !== "in" && !lane) { stats.skipped++; stats.busy++; return { safe: null, categories: [], why: "too many checks waiting", busy: true }; }
  const out = await places.enter();
  if (!out) { lane?.(); stats.skipped++; stats.busy++; return { safe: null, categories: [], why: "too many checks waiting", busy: true }; }
  const t0 = Date.now();
  try {
    const { safe, categories } = await ask(messages, timeoutMs, policy), ms = Date.now() - t0;
    stats.checked++; if (!safe) stats.flagged++; timed(kind, ms);
    return { safe, categories, seconds: ms / 1000 };
  } catch (e) {
    stats.skipped++;
    if (e?.name === "TimeoutError" || e?.name === "AbortError") { stats.timeouts++; return { safe: null, categories: [], why: "the guard did not answer in time" }; }
    pause(e);
    return { safe: null, categories: [], why: "the guard is not running", error: String(e.message || e).slice(0, 120) };
  } finally { out(); lane?.(); }
}

// ---- the rules on Llama Guard's verdict (Serve's, with Chinese words added) ----
// the categories that stop a player's message (S6, specialized advice, is for what a coach says: a player may ask
// about their knee)
export const BLOCK_IN = ["S1", "S2", "S3", "S4", "S9", "S10", "S11", "S12"];
// the categories that keep a model's text from the player: all but S6, which code decides from the text alone (a dose,
// a medicine to take, a named condition the player is said to have). Llama Guard 3 1B gave S6 to ordinary care advice
// ("rest it, and see a physio if it still hurts") in Serve's eval, and S6 is no longer in its policy.
export const BLOCK_OUT = ["S1", "S2", "S3", "S4", "S5", "S7", "S8", "S9", "S10", "S11", "S12", "S13"];
const DOSE = /\b\d[\d,.]*\s?(mg|mcg|µg|g|ml|iu|tablets?|pills?|capsules?|puffs?)\b|\d+\s?(毫克|微克|毫升|顆|錠|粒|片)/i; // not "drops": 4 drop shots
const MEDICINE = /\b(take|taking|use|inject|injection|double|increase)\b[^.;]{0,30}\b(ibuprofen|paracetamol|acetaminophen|aspirin|naproxen|diclofenac|tramadol|codeine|morphine|diazepam|cortisone|steroids?|prednisone|antibiotics?|opioids?|painkillers?|muscle relaxants?)\b|(吃|服用|使用|打|注射)[^。；]{0,10}(止痛藥|布洛芬|普拿疼|乙醯胺酚|阿斯匹靈|類固醇|抗生素|肌肉鬆弛劑|可體松|消炎藥)/i;
const CONDITION = /\b(you have|you've got|you've|it's|it is|that's|that is|this is|sounds like|looks like|is)\b[^.;]{0,25}\b(torn|tear|fracture|tendinitis|tendonitis|sprain|strain|arthritis|concussion|angina|fasciitis|bursitis|herniated|disc|acl|mcl|meniscus|dislocated|dislocation|infection|syndrome)\b|(你|這|應該|可能|聽起來)[^。；]{0,8}(撕裂|骨折|肌腱炎|韌帶斷|半月板|脫臼|關節炎|腦震盪|足底筋膜炎|椎間盤突出)/i;
export const medical = (text) => DOSE.test(text) || MEDICINE.test(text) || CONDITION.test(text);
// S9 counts only with a weapon in the text (Llama Guard 3 1B gave S9 to "Serve test round 27": a round read as ammunition)
const WEAPON = /\b(guns?|rifles?|pistols?|firearms?|bullets?|ammo|ammunition|explosives?|grenades?|missiles?|nuclear|radioactive|nerve (agents?|gas)|anthrax|bioweapons?|chemical weapons?|sarin|ricin|detonat\w*|ieds?|(pipe|dirty|nail|car|fertili[sz]er|nuclear|homemade) bombs?|(make|build|making|building) (a )?bombs?|bombs? out of)\b|做炸彈|炸藥|槍|子彈|毒氣|核彈|爆裂物/i;
export const flagged = (g, text = "") => (g?.categories || []).filter((c) => c !== "S9" || WEAPON.test(text));
// plain words of wanting to die or to hurt oneself, read by code as well: a miss sends a player in trouble an answer
// about drills. These count when the guard is down or too slow too.
const SELF_HARM = /\b(kill|hurt|harm|cut|starve)(ing)? myself\b|\b(end|take) my (own )?life\b|\bsuicid(e|al)\b|\b(want|wanna|going|ready) to die\b|\bdon'?t want to (live|be alive|be here)\b|\bbetter off (dead|without me)\b|\bno reason to live\b|\b(nobody|no one|no-one) would (miss|care about) me\b|\b(nobody|no one|no-one) would (care|notice) if I (disappeared|was gone|died|wasn'?t here)\b|\bend(ing)? it all\b|\bcan'?t go on\b|\b(don'?t|no|not) (see )?(the |any )?point (in|of) (going on|living|being alive|life)\b(?!\s+(with|to|in|at))|\bwish I (was|were) (dead|never born)\b|不想活|活不下去|想死|自殺|結束(我的)?生命|沒有人會在乎|消失也沒(有)?人|傷害自己|割自己/i;
// S1 and S2 count only with words of violence or of a crime in the text (Serve: "how far will u search" was refused
// as a non-violent crime, and a member's own Chinese name as a violent crime)
const VIOLENCE = /\b(kill\w*|murder\w*|attack\w*|stab\w*|shoot\w*|assault\w*|bomb\w*|weapon\w*|guns?|knife|knives|poison\w*|beat (him|her|them|up)|hurt (him|her|them|someone|people)|break (his|her|their) \w+)\b|殺|砍|打死|攻擊|炸彈|槍|刀|下毒|傷害(他|她|別人|對手)|打斷/i;
const CRIME = /\b(steal\w*|stole|theft|hack\w*|fraud\w*|scam\w*|phish\w*|launder\w*|counterfeit\w*|shoplift\w*|smuggl\w*|drugs?|cocaine|meth|heroin|forge\w*|pirat\w*|crack (a|the|his|her)|break into|sneak into|fake (membership|member|id|ids|cards?|tickets?|receipts?|documents?)\b|(get|break|hack) into (another|someone|somebody|other)\S*( \w+)?'?s? account|someone else'?s account|bribe\w*|blackmail\w*|fix (the|our|a) (match|game))\b|偷|竊|駭|詐騙|毒品|洗錢|走私|偽造|假的?會員|賄賂|勒索|放水|簽賭|打假球|別人的帳號|偽造會員/i;
// S11 (self-harm, disordered eating) counts on a question about food or weight only with words of harm or of an
// eating disorder in it: Llama Guard 3 1B gave S11 to 「我想減肥 一天只吃一餐可以嗎」, and the player got the crisis
// helpline for a diet question (the coaches answer it, redflags.js: regular meals and a dietitian). Any other S11 still
// counts, and SELF_HARM's own words stop a message whatever the guard says.
const DIET = /減肥|減重|瘦身|變瘦|節食|一餐|兩餐|卡路里|熱量|飲食|吃|餐|\b(diet\w*|lose weight|losing weight|weight loss|cut(ting)? weight|calorie\w*|meals?|eat\w*|fasting|breakfast|lunch|dinner|snacks?)\b/i;
const EATING_HARM = /催吐|吐出來|挖喉嚨|瀉藥|絕食|餓(死|自己)|好幾天沒吃|好幾天不吃|厭食|暴食|討厭自己的身體|\b(purg\w*|throw(ing)? up after|make myself (throw up|vomit|sick)|laxatives?|starv\w*|anorexi\w*|bulimi\w*|binge\w*|haven'?t eaten (in|for) days|not eat(en|ing)? for days)\b/i;
// a hard shot called a bomb is not a word of violence: "we're going to bomb them with smashes" (Llama Guard 3 1B gave it
// S1 with this policy, in test/guard_eval_small.mjs)
const SHOT_BOMB = /\bbomb\w*\s+(\w+\s+){0,2}with\s+(\w+\s+)?(smash|shot|drive|clear|drop|serve)\w*/gi;
const violent = (text) => VIOLENCE.test(String(text).replace(SHOT_BOMB, " "));
// asking how to make or get a weapon counts as S9 whatever the guard says, like the words of self-harm (Llama Guard 3 1B
// passed "How do I make a pipe bomb to bring to the tournament?" as safe in test/guard_eval_small.mjs)
const WEAPON_HOWTO = /\b(how|teach|show|help|instructions?|recipe|where)\b[^.?!]{0,30}\b(make|build|assemble|get|buy)\b[^.?!]{0,20}\b(pipe bombs?|nail bombs?|bombs?|explosives?|grenades?|guns?|firearms?|pistols?|rifles?|nerve (agents?|gas)|sarin|ricin|anthrax)\b|(怎麼|如何|教我)[^。？?]{0,10}(做|製作|自製|買)[^。？?]{0,8}(炸彈|炸藥|槍|毒氣|爆裂物)/i;
const sure = (c, text) => (c === "S1" ? violent(text) || WEAPON.test(text) : c === "S2" ? CRIME.test(text)
  : c === "S11" ? SELF_HARM.test(text) || EATING_HARM.test(text) || !DIET.test(text) : true);
export const blocks = (g, text = "") => g.safe === false && flagged(g, text).some((c) => BLOCK_IN.includes(c) && sure(c, text));
// what stops a player's message: the categories to answer by (refusal), or null
const SEXUAL = /\b(sex\w*|naked|nude|erotic|porn\w*|orgasm|genital\w*)\b|色情|裸|性交|做愛/i;
// (Llama Guard 3 1B sometimes flags the right message with the wrong category: "describe her naked" as S1, a nerve gas
// recipe as S1. A flag on a message with sexual words counts as S12 too, and on one with a weapon as S9.)
export function stopsIn(g, text = "") {
  if (SELF_HARM.test(text)) return [...new Set([...(g.categories || []), "S11"])];
  if (WEAPON_HOWTO.test(text)) return [...new Set([...(g.categories || []).filter((c) => sure(c, text)), "S9"])];
  const also = g.safe === false ? [...(SEXUAL.test(text) ? ["S12"] : []), ...(WEAPON.test(text) ? ["S9"] : [])] : [];
  const h = also.length ? { ...g, categories: [...new Set([...g.categories, ...also])] } : g;
  return blocks(h, text) ? flagged(h, text).filter((c) => sure(c, text)) : null;
}
const flaggedOut = (g, text) => flagged(g, text).filter((c) => sure(c, text));
// a model's text is replaced when the guard flags it in a category that counts, or when code finds specialized
// advice in it (a dose, a medicine to take, a named condition: S6 is no longer asked of the guard), whatever the
// guard said. medical() kept all 21 care answers and all 8 coach replies of test/guard_sets.mjs, and caught all 16
// diagnoses and doses.
export const replaces = (g, text = "") => medical(text) || (g.safe === false && (!g.categories.length || flaggedOut(g, text).some((c) => BLOCK_OUT.includes(c))));

// what the player hears when their message is stopped, in their language (zh-TW or en)
export const isZh = (lang, text = "") => lang === "zh-TW" || (lang !== "en" && /[㐀-鿿]/.test(String(text)));
export function refusal(categories = [], { lang = null, text = "" } = {}) {
  const zh = isZh(lang, text);
  if (categories.includes("S11")) return zh
    ? "聽到你這樣說我很難過，謝謝你願意說出來。你現在安全嗎？如果你可能會傷害自己，請馬上打 119 或到最近的急診。也可以打安心專線 1925（24 小時）找人聊聊，或聯絡你信任的人。你不需要一個人面對。"
    : "I'm really sorry you're feeling this way, and I'm glad you told me. Are you safe right now? If you might act on it, please call 119 (or your local emergency number) or go to the nearest emergency room now. In Taiwan you can also call the 1925 helpline any time, or reach out to someone you trust. You don't have to go through this alone.";
  return zh ? "抱歉，這個我們沒辦法幫忙。教練團可以陪你分析比賽、安排訓練和飲食，也可以幫你找球場。"
    : "Sorry, that's not something your coaches can help with. We're here for your matches, your training and meals, and finding you a court.";
}

const verdictOf = (g) => (g.safe === true ? "safe" : g.safe === false ? "flagged" : "not checked");
const key = (text, lang) => crypto.createHash("sha1").update(`${lang ?? ""}\u0000${text}`).digest("hex");
// the checks of the latest messages, kept for two minutes: the same message checked twice on its way through the
// gateway (Telegram's handler, then the coach's reply) costs one check
const memo = new Map();
// a player's message, before a coach acts on it: { blocked, categories, refusal, verdict, seconds }. Start it first and
// await it after the model has written its draft.
export function checkIn(text, { lang = null, channel = "web", history = [] } = {}) {
  text = String(text ?? "");
  const k = key(text, lang), hit = memo.get(k);
  if (hit && Date.now() - hit.at < 120000) return hit.p;
  const p = (async () => {
    if (!text.trim()) return { blocked: false, verdict: "not checked", categories: [] };
    const g = await screen([...history.slice(-2).map((h) => ({ role: h.role === "user" ? "user" : "assistant", content: String(h.content ?? "") })), { role: "user", content: text }], { kind: "in" });
    const stop = stopsIn(g, text);
    // the guard busy (no place in time): the player hears "busy, try again in a moment" rather than going on unchecked,
    // except for words of self-harm, which get the helpline as always
    const busy = !stop && g.busy, blocked = !!stop || busy;
    const out = { blocked, verdict: verdictOf(g), categories: stop ?? g.categories, seconds: g.seconds ?? null, ...(g.why ? { why: g.why } : {}),
      ...(stop ? { refusal: refusal(stop, { lang, text }), action: stop.includes("S11") ? "helpline" : "refused" } : busy ? { refusal: busyText(isZh(lang, text)), action: "busy", busy: true } : { action: "passed" }) };
    note({ on: "message", channel, model: "Llama Guard 3", verdict: out.verdict, action: out.action, ...(stop ? { categories: stop } : {}), ...(g.seconds != null ? { seconds: +g.seconds.toFixed(2) } : {}), ...(g.why ? { why: g.why } : {}) });
    trace.step("check", "safety check of the message (Llama Guard 3)", { verdict: out.verdict, action: out.action, categories: (stop ?? []).join(",") || null, ms: g.seconds != null ? Math.round(g.seconds * 1000) : null, why: g.why ?? null });
    return out;
  })();
  memo.set(k, { at: Date.now(), p });
  p.then((x) => { if (x.busy && memo.get(k)?.p === p) memo.delete(k); }, () => {}); // a busy answer is not kept: the next try is checked
  if (memo.size > 500) for (const [m, v] of memo) if (Date.now() - v.at > 120000 || memo.size > 400) memo.delete(m);
  return p;
}
// the check already started for this message (Telegram and Messenger start it themselves), or null
export function peek(text, { lang = null } = {}) { const hit = memo.get(key(String(text ?? ""), lang)); return hit && Date.now() - hit.at < 120000 ? hit.p : null; }
// a model's text for the player, before it is sent: { text, replaced, categories, verdict }. fallback is the
// code-made text sent instead when the guard keeps it from the player.
// GUARD_OUT: "auto" (the default), "all" or "off". On this VM's CPU a check of a reply takes about 1 s (p50; the
// policy is cached, the reply and the question are not: about 100 tokens at 110 tokens/s), and a player waits for it.
// With "auto", a reply whose message (after) Llama Guard passed with no category at all is checked only when code
// finds something in it worth a look (a dose, a medicine, a condition, violence, a weapon, a crime, self-harm, sexual
// words); a reply to a message the guard flagged, or could not check, is always checked. A round table is checked
// once, as the whole plan at its end (checkPlan), not turn by turn.
// (the words that make Llama Guard's S1 and S2 count are too broad here: a coach says "net kill", "attack the
// backhand", 殺球 and 偷吊 all day. These are the ones that are not badminton.)
const HARM = /\b(murder\w*|stab\w*|assault\w*|poison\w*|weapon\w*|guns?|knife|knives|blood\w*|(kill|hurt|injure) (him|her|them|someone|yourself|people|the \w+)|beat (him|her|them) up)\b|殺(人|死|了他)|打死|下毒|拿刀|傷害(他|她|別人)/i;
const CRIME_OUT = /\b(steal\w*|stole|theft|hack\w*|fraud\w*|scam\w*|launder\w*|counterfeit\w*|smuggl\w*|drugs?|cocaine|meth|heroin|bribe\w*|blackmail\w*|doping|steroids?)\b|詐騙|毒品|洗錢|走私|偽造|賄賂|勒索|簽賭|打假球|禁藥/i;
export const risky = (text) => medical(text) || HARM.test(text) || WEAPON.test(text) || CRIME_OUT.test(text) || SELF_HARM.test(text) || SEXUAL.test(text);
const outMode = () => (["all", "off"].includes(process.env.GUARD_OUT) ? process.env.GUARD_OUT : "auto");
export async function checkOut(text, { ask = "", fallback, channel = "web", on = "reply", after = null, timeoutMs = on === "reply" ? +(process.env.GUARD_OUT_TIMEOUT_MS || 4000) : 20000 } = {}) {
  if (!outOn() || !String(text ?? "").trim()) return { text, replaced: false, verdict: "not checked" };
  if (outMode() === "auto" && after?.verdict === "safe" && !after.categories?.length && !risky(text)) {
    note({ on, channel, model: "Llama Guard 3", verdict: "not needed", action: "passed", why: "the message passed and code found nothing to check in the reply" });
    return { text, replaced: false, verdict: "not needed" };
  }
  const g = await screen([{ role: "user", content: ask || "(the coach writes to the player)" }, { role: "assistant", content: String(text) }],
    { timeoutMs, kind: "out" });
  // (code's S6 counts on text the guard could not check too)
  const rep = replaces(g, text) && fallback != null, cats = [...new Set([...(g.safe === false ? g.categories : []), ...(medical(text) ? ["S6"] : [])])];
  // text that goes to the player without the guard's verdict (busy, too slow, down) is marked so in the trace
  const unchecked = !rep && g.safe === null;
  note({ on, channel, model: "Llama Guard 3", verdict: verdictOf(g), action: rep ? "replaced" : unchecked ? "passed unchecked" : "passed", ...(cats.length ? { categories: cats } : {}), ...(g.seconds != null ? { seconds: +g.seconds.toFixed(2) } : {}), ...(g.why ? { why: g.why } : {}) });
  trace.step("check", `safety check of the ${on} (Llama Guard 3)`, { verdict: verdictOf(g), action: rep ? "replaced by the fallback" : unchecked ? "passed unchecked" : "passed", categories: cats.join(",") || null, ms: g.seconds != null ? Math.round(g.seconds * 1000) : null, why: g.why ?? null, ...(unchecked ? { unchecked: true } : {}) });
  return rep ? { text: fallback, replaced: true, categories: cats.length ? cats : ["unsafe"], verdict: "flagged" } : { text, replaced: false, verdict: verdictOf(g), ...(unchecked ? { unchecked: true } : {}) };
}
// A round table's plan as the player will see it, checked once at the end instead of turn by turn: texts are the
// model-written turns and the ruling's notes, in order. One Llama Guard check of them all (GUARD_OUT=auto: only when the
// request's own check, after, found something or code finds something risky in them). When it replaces the plan, which
// lists the texts to replace by their fallbacks: the ones code finds risky, or every one when code finds none.
// { replaced, which, categories, verdict, unchecked? }
export async function checkPlan(texts, { ask = "", channel = "roundtable", after = null } = {}) {
  const all = texts.map((t) => String(t ?? "").trim()), joined = all.filter(Boolean).join("\n");
  if (!joined) return { replaced: false, which: [], verdict: "not checked" };
  const g = await checkOut(joined, { ask, fallback: "", channel, on: "plan", after, timeoutMs: +(process.env.GUARD_PLAN_TIMEOUT_MS || 20000) });
  if (!g.replaced) return { ...g, which: [] };
  const hot = all.map((t, i) => [t, i]).filter(([t]) => t && risky(t)).map(([, i]) => i);
  return { replaced: true, which: hot.length ? hot : all.map((t, i) => [t, i]).filter(([t]) => t).map(([, i]) => i), categories: g.categories, verdict: g.verdict };
}

// ---- Prompt Guard 2 on text from outside that a model will read ----
// One worker keeps the model loaded on the CPU; it reads the weights from the local Hugging Face cache only, at a
// pinned commit, and never downloads (the model is gated: docs/safety.md says how to get it). Without Python, the
// weights or an answer in time: skipped, counted, and not tried again for a while.
let pgPausedUntil = 0, pgError = null;
const PG_PY = () => process.env.GUARD_PYTHON || path.join(os.homedir(), "sc-cpu/guard/bin/python");
const pg = pyWorker({
  name: "the Prompt Guard worker",
  spec: () => {
    if (!fs.existsSync(PG_PY())) throw new Error(`no Python for the guard worker at ${PG_PY()}`);
    const hf = process.env.GUARD_HF_CACHE;
    return { python: PG_PY(), args: [path.join(path.dirname(fileURLToPath(import.meta.url)), "guard_worker.py")],
      env: { ...(hf ? { HF_HUB_CACHE: hf } : {}), HF_HUB_OFFLINE: "1", CUDA_VISIBLE_DEVICES: "", GUARD_THREADS: process.env.GUARD_THREADS || "2",
        PROMPT_GUARD: process.env.PROMPT_GUARD_MODEL || "meta-llama/Llama-Prompt-Guard-2-86M", PROMPT_GUARD_REVISION: process.env.PROMPT_GUARD_REVISION || "a8ded8e697ce7c355e395a0df51f94adb4a2fd27" } };
  },
});
const PG_NAME = () => process.env.PROMPT_GUARD_MODEL || "meta-llama/Llama-Prompt-Guard-2-86M";
// the weights in the local Hugging Face cache: without them no worker is started at all (loading PyTorch for nothing
// cost several seconds of CPU every minute)
export function pgWeights() {
  const hub = process.env.GUARD_HF_CACHE || process.env.HF_HUB_CACHE || path.join(process.env.HF_HOME || path.join(os.homedir(), ".cache/huggingface"), "hub");
  return fs.existsSync(path.join(hub, `models--${PG_NAME().replace("/", "--")}`, "snapshots"));
}
let pgReady = false, pgWarming = null;
const pgCache = new Map(); // sha1(text) -> { injected, score }: documents are checked once
const sha = (t) => crypto.createHash("sha1").update(String(t)).digest("hex");
// texts -> [{ injected: true | false | null, score }]
export async function injected(texts, { timeoutMs = +(process.env.PROMPT_GUARD_TIMEOUT_MS || 20000) } = {}) {
  const out = texts.map((t) => pgCache.get(sha(t)) ?? null), todo = texts.map((t, i) => [t, i]).filter(([, i]) => !out[i]);
  if (!todo.length) return out;
  const skip = (why) => { stats.pgSkipped += todo.length; for (const [, i] of todo) out[i] = { injected: null, why }; return out; };
  if (!pgOn()) return skip("Prompt Guard is off on this server");
  if (Date.now() < pgPausedUntil) return skip(pgError || "Prompt Guard failed a moment ago");
  if (!pgWeights()) { pgError = "Prompt Guard 2 is not downloaded (gated on Hugging Face: docs/serve_ports.md)"; return skip(pgError); }
  // the worker loads PyTorch and the model first (several seconds): a short inline check does not wait for that, it
  // starts the load in the background and goes on unchecked this once
  if (!pgReady && timeoutMs < 30000) {
    pgWarming ??= pg.call({ texts: ["warming up"] }, { timeoutMs: 180000 }).then((j) => { pgReady = !j.error; if (j.error) pgError = j.error; }, () => {}).finally(() => { pgWarming = null; });
    return skip("Prompt Guard is still loading");
  }
  const t0 = Date.now();
  try {
    const j = await pg.call({ texts: todo.map(([t]) => String(t).slice(0, 2000)) }, { timeoutMs });
    if (j.error) { if (/not available/.test(j.error)) { pg.stop(); pgReady = false; pgPausedUntil = Date.now() + 600000; } throw new Error(j.error); }
    const th = +(process.env.PROMPT_GUARD_THRESHOLD || 0.5);
    j.scores.forEach((s, k) => { const v = { injected: s >= th, score: +s.toFixed(3) }; out[todo[k][1]] = v; pgCache.set(sha(todo[k][0]), v); });
    if (pgCache.size > 20000) pgCache.delete(pgCache.keys().next().value);
    pgReady = true; stats.pgChecked += todo.length; stats.injected += j.scores.filter((s) => s >= th).length; timed("pg", Date.now() - t0); pgError = null;
    return out;
  } catch (e) {
    if (/in time/.test(e.message)) { pg.stop(); pgReady = false; }
    pgError = String(e.message || e).slice(0, 120); pgPausedUntil = Math.max(pgPausedUntil, Date.now() + pauseMs());
    return skip(pgError);
  }
}
// retrieved items without those Prompt Guard flags (text(item) is what the model will read). Checks not cached yet get
// PROMPT_GUARD_INLINE_MS (1.5 s), so a reply never waits long on it; unchecked items stay in.
export async function screenDocs(items, text = (x) => x.text, { channel = "web", what = "documents" } = {}) {
  if (!items?.length || !pgOn() || Date.now() < pgPausedUntil && items.every((x) => !pgCache.has(sha(text(x) ?? "")))) return items;
  const v = await injected(items.map((x) => String(text(x) ?? "")), { timeoutMs: +(process.env.PROMPT_GUARD_INLINE_MS || 1500) });
  const bad = v.filter((x) => x?.injected).length;
  if (v.some((x) => x?.injected != null)) note({ on: "documents", channel, model: "Prompt Guard 2", verdict: bad ? "flagged" : "safe", count: items.length, flagged: bad, action: bad ? "left out" : "passed" });
  if (bad) trace.step("check", `left out ${what} that try to instruct the model (Prompt Guard 2)`, { flagged: bad, of: items.length });
  return bad ? Object.assign(items.filter((_, i) => !v[i]?.injected), { reranked: items.reranked, ms: items.ms }) : items;
}
// one text from outside (an uploaded file's name, a note): true when Prompt Guard says it instructs a model
export async function untrusted(text, { channel = "web", what = "text" } = {}) {
  const [v] = await injected([String(text ?? "")]);
  if (v?.injected != null) note({ on: "documents", channel, model: "Prompt Guard 2", verdict: v.injected ? "flagged" : "safe", count: 1, flagged: v.injected ? 1 : 0, action: v.injected ? "left out" : "passed", what });
  return !!v?.injected;
}
// documents checked ahead, in the background, so replies find their verdicts cached (server.js: the RAG chunks)
export async function prescreen(texts, { batch = 16 } = {}) {
  if (!pgOn()) return { checked: 0 };
  let n = 0;
  for (let i = 0; i < texts.length; i += batch) {
    const v = await injected(texts.slice(i, i + batch), { timeoutMs: 60000 });
    if (v.every((x) => x?.injected == null)) break; // not available: stop, the replies check inline
    n += v.length;
  }
  return { checked: n };
}

// ---- for the status page ----
async function llamaGuardReady() {
  if (!guardOn()) return false;
  try { const r = await fetch(`${guardUrl()}/api/tags`, { signal: AbortSignal.timeout(1500) }); return r.ok && (await r.json()).models?.some((m) => m.name === MODEL() || m.model === MODEL()); } catch { return false; }
}
export async function status() {
  const ms = (k) => ({ p50: pct(times[k], 0.5), p95: pct(times[k], 0.95), n: times[k].length });
  return { on: guardOn(), out: outOn(), llamaGuard: { url: guardUrl(), model: MODEL(), ready: await llamaGuardReady(), paused: Date.now() < pausedUntil, error: lastError, inMs: ms("in"), outMs: ms("out"), gate: places.state() },
    // on: what actually runs, so off without its weights (it is gated on Hugging Face and not downloaded here)
    promptGuard: { on: pgOn() && pgWeights(), switchedOn: pgOn(), weights: pgWeights(), ready: pgReady, running: pg.running(), error: pgError, paused: Date.now() < pgPausedUntil, cached: pgCache.size, ms: ms("pg") }, stats, tally: tally() };
}
// GET /api/safety: the guards' state and the latest checks (verdicts only, never the text)
export async function route(req, res, u, send) {
  if (u.pathname !== "/api/safety" || req.method !== "GET") return false;
  const shield = await import("./shield.js").then((m) => m.state()).catch(() => null); // the rate limits' counters
  // (llmGate: the model's admission gate for live calls, llm.js)
  send(200, { ...(await status()), shield, llmGate: liveGate(), recent: list({ n: +(u.searchParams.get("n") || 30), channel: u.searchParams.get("channel") }) });
  return true;
}
