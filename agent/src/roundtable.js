// The round table on the local LLM: each coach agent argues for one priority from its own facts, the fitness coach
// checks every request against the player's memory and challenges one that clashes, the challenged coach answers,
// and the head coach rules with fixed priorities (health limits first, then the points each request is worth).
// The web app sends the facts it computed from the match (with ids) and the player's memory; every number a coach
// says is checked against those facts by the verifier, and a turn that fails twice falls back to its fact. Every turn
// is checked as text too (coachtext.js): no repeated instructions, only Traditional Chinese in a zh-TW meeting, and
// no jumping or explosive leg work for a player whose memory reports a sore knee or ankle. A meeting turn is also
// checked as a turn (verify.turnCheck): long enough to say something, no English left in a zh-TW meeting, and not a
// trivial figure; each player is named one way (facts.canonNames). The safety guard reads what the request brings
// and the finished plan, once each, not every turn. The meeting is about the player and side the page names (briefs,
// ruling and the plan's title), never side A by default.
import { chat } from "./llm.js";
import { check, turnCheck } from "./verify.js";
import * as trace from "./trace.js";
import * as rag from "./rag.js";
import * as guard from "./safety/guard.js";
import { factSheet, canonNames } from "./facts.js";
import { healthOf, healthNote, healthRule } from "./redflags.js";
import { unleak, zhFix, zhStrip, latinIn, ZH_ONLY, lowerInjury, anyInjury, unsafeFor, JUMPY, SAFE_LEGS, SAFE_NOTE } from "./coachtext.js";

const NAME = { head: "Head Coach", tactics: "Coach Lin (tactics)", technique: "Coach Kai (technique)", fitness: "Coach Ren (fitness)", analyst: "Coach Ada (data)" };
// the same coaches as a zh-TW turn names them
const NAME_ZH = { head: "總教練", tactics: "Lin 教練", technique: "Kai 教練", fitness: "Ren 教練", analyst: "Ada 教練" };
const COACH_NAMES = ["Lin", "Kai", "Ren", "Ada", "Mei"];
const ORDER = ["tactics", "technique", "fitness", "analyst"];
// the language the meeting is held in: the web app's interface language (zh-TW or en); none: the model's choice
export const langLine = (lang) => (lang === "zh-TW" ? "\nSpeak Traditional Chinese as used in Taiwan; keep names, fact ids like [F3] and document ids like [D1] as they are." : lang === "en" ? "\nSpeak English." : "");
// and again at the end of each request, which the model follows more reliably than the system line alone. No id
// placeholders here: the model copied 「用數字加上 [F#] 來說明」 from this line into what the player sees.
export const askLang = (lang) => (lang === "zh-TW" ? "\n請全部用繁體中文（台灣用語）回答，不要夾英文或日文；數字後面的編號照抄。" : lang === "en" ? "\nAnswer in English." : "");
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
// opts: player and opponent (whose match the meeting is about), allow (names a zh-TW turn keeps in Latin letters),
// injury (the memory line of a sore knee or ankle: the turn may not prescribe jumping or explosive leg work), plain
// (the chair's opening, which cites nothing). Every draft is also checked as text (coachtext.js): a sentence that
// repeats the prompt's instructions is left out; a zh-TW turn gets the glossary's Chinese for English terms, and one
// with English words left is rewritten once (after that the words are taken out); a turn that still prescribes jumps
// to a sore knee is dropped, so the coach's safe fallback is said instead. opts.turn (a meeting turn): the turn checks
// of verify.turnCheck too, with opts.trivial for a coach's priority; a turn still too short or trivial after its
// rewrite is dropped like any other.
async function speak(who, sheet, prompt, extra, purpose, docs = [], lang = null, opts = {}) {
  const zh = lang === "zh-TW", allow = [...(opts.allow ?? []), ...COACH_NAMES], injury = opts.injury ?? null;
  const facts = sheet.facts.map((f) => `[${f.id}] ${f.text}`).join("\n");
  const ref = docs.length ? `\nREFERENCE (cite like [${docs[0].id}] if you use one; a general reference, never the player's own numbers):\n${docs.map((d) => `[${d.id}] ${d.title}: ${d.text}`).join("\n")}` : "";
  const about = opts.player ? `${opts.player}'s match${opts.opponent ? ` against ${opts.opponent}` : ""} (${opts.player} is the player you coach)` : "one player's match";
  const health = injury ? `\nHealth: the player's memory says "${injury}". Never prescribe jumping, plyometrics or explosive leg work this week; if you mention them, say they wait until it settles.` : "";
  const msgs = [
    { role: "system", content: `You are ${NAME[who]} at a badminton coaching staff meeting about ${about}. Speak in 1 or 2 short sentences, plain and direct, to the other coaches.
Numbers: use only numbers from these facts, exactly as written, and put the fact id in brackets right after the number, in the same sentence, like "24 winners [F7]". A number without its fact id is rejected. For a drill use small counts (up to 10), never a match figure.${health}${opts.rule ?? ""}${langLine(lang)}${zh ? `\n${ZH_ONLY}` : ""}${facts ? `\n${facts}` : ""}${ref}` },
    { role: "user", content: prompt + askLang(lang) },
  ];
  let text = "", v = null, latin = [], unsafe = [], stripped = false, quality = [];
  const turnOf = (s) => (opts.turn ? turnCheck(s, { lang, facts: sheet.facts, allow, trivial: !!opts.trivial }).filter((x) => x.kind !== "english") : []);
  for (let k = 0; k < 2; k++) {
    // (a turn the model wrapped in brackets, "[WANG Po Wei 的數據… [F1]]", is unwrapped; the ids stay)
    // the model busy (llm.isBusy: too many calls in flight) or down: the turn is not said, and the coach's fallback is
    let res;
    try { res = await chat(msgs, { maxTokens: 120, temperature: k ? 0.1 : 0.3, purpose: `${k ? "rewrite the turn" : purpose} (${NAME[who]})` }); }
    catch (e) { trace.step("check", "the model could not say the turn", { coach: NAME[who], busy: !!e?.busy }); if (!k) text = ""; break; }
    const raw = res.text.replace(/\n+/g, " ").trim()
      .replace(/^\[(?![FDE]\d+\])/, "").replace(/(\[[FDE]\d+\])\]/g, "$1")
      // an id written bare ("over the tape F2") is an id: in brackets, so it is checked and shown as one
      .replace(/(?<![[A-Za-z0-9])([FDE]\d{1,2})(?![\]A-Za-z0-9])/g, "[$1]");
    // each player named one way (王柏崴 or Wang Po-Wei becomes WANG Po Wei, as the app shows it)
    const u = unleak(canonNames(raw, lang));
    if (u.dropped) trace.step("check", "leave out repeated instructions", { coach: NAME[who], dropped: u.dropped });
    text = u.text ?? "";
    if (zh) { const f = zhFix(text, allow); text = f.text; latin = [...f.latin, ...(f.kana ? ["(kana)"] : [])]; }
    if (opts.plain) text = text.replace(/\s*\[[FDE]\d+\]/g, "");
    v = check(text, sheet, extra, docs);
    unsafe = unsafeFor(text, injury);
    // the turn as a turn: too short, or a trivial figure (English left over is the Chinese check's, above)
    quality = turnOf(text);
    trace.step("check", "verify every number", { coach: NAME[who], ok: v.ok, numbers: v.numbers, bad: v.bad.join("; ") || null, ...(latin.length ? { notChinese: latin.join(" ") } : {}), ...(unsafe.length ? { unsafe: unsafe.length } : {}), ...(quality.length ? { turn: quality.map((x) => x.kind).join(",") } : {}) });
    if (!v.ok) {
      const fixed = addMissingCites(text, sheet, extra, docs);
      if (fixed.added) {
        const v2 = check(fixed.text, sheet, extra, docs);
        trace.step("check", "add the missing fact id", { coach: NAME[who], added: fixed.added, ok: v2.ok });
        if (v2.ok) { text = fixed.text; v = v2; }
      }
    }
    quality = turnOf(text);
    if (text && v.ok && !unsafe.length && !latin.length && !quality.length) break;
    if (k) {
      // after the rewrite, words that are still not Chinese are taken out when that is all that is wrong
      if (text && v.ok && !unsafe.length && latin.length) {
        const t2 = zhStrip(text, allow), v3 = check(t2, sheet, extra, docs);
        trace.step("check", "take out the words that are not Chinese", { coach: NAME[who], words: latin.join(" "), ok: v3.ok && !!t2 });
        if (t2 && v3.ok) { text = t2; v = v3; latin = []; stripped = true; quality = turnOf(text); }
      }
      if (text && quality.length) trace.step("check", "drop a turn that is too short or trivial", { coach: NAME[who], problems: quality.map((x) => `${x.kind}: ${x.text}`).join("; ") });
      break;
    }
    const how = v.bad.map((b) => (b.endsWith("(no fact cited)") ? `${parseFloat(b)} has no fact id: put the id of the fact it comes from right after it, like [F2], or leave the number out`
      : /training dose/.test(b) ? `${parseFloat(b)} is a match figure used as a drill count: use a small count (up to 10) for the drill`
      : `${parseFloat(b)} is not in the fact you cited: use the number exactly as that fact states it, or leave it out`));
    if (!text) how.push("say your own point to the other coaches, not the meeting's instructions");
    if (latin.length) how.push(`these words are not Traditional Chinese: ${latin.join(", ")}; write them in Chinese`);
    if (unsafe.length) how.push(`the player's memory says "${injury}": no jumping or explosive leg work; choose a low-load version, or say it waits until it settles`);
    for (const x of quality) how.push(x.kind === "short" ? "say a whole point in one or two full sentences, not a fragment" : `that figure is too small to be a priority (${x.text}): lead with the fact that counts the most points or the largest share`);
    msgs.push({ role: "assistant", content: raw }, { role: "user", content: `Rewrite your turn. ${how.join("; ")}. Same point, short, every number followed by its fact id.${askLang(lang)}` });
  }
  const used = docs.filter((d) => text.includes(`[${d.id}]`)).map(rag.public_);
  const ok = !!text && v.ok && !unsafe.length && !latin.length && !quality.length;
  return ok ? { text, verified: true, numbers: v.numbers, documents: used, ...(stripped ? { stripped: true } : {}) } : null;
}

// up to two documents for a turn (a drill, a law); numbered later from the meeting's running count, so every [D#]
// in the meeting is unique
const TYPES = { tactics: ["drills", "laws"], technique: ["drills", "laws"], fitness: ["drills"], analyst: ["drills", "laws"] };
const lookup = (query, coach) => rag.search(query, { k: 2, types: TYPES[coach] ?? ["drills"], prefer: coach }).catch(() => []);

export { speak };

// player and side: whose match the meeting is about. The web page sends the player's name and the side they play
// (A or B) in the match its facts come from; with a side and no name, the name is that side's in the sample match.
// No side is ever assumed: without either the meeting speaks of "the player".
export async function meet({ event, player, side = null, opponent, memory = [], briefs = {}, stakes = [], lang = null }) {
  const zh = lang === "zh-TW";
  // each player named one way in everything the coaches read and say (facts.canonNames: the name the app shows)
  memory = (Array.isArray(memory) ? memory : []).map((m) => canonNames(String(m ?? ""), lang)).filter(Boolean);
  const S = side === "A" || side === "B" ? side : null;
  let who = canonNames(String(player ?? "").trim(), lang), opp = canonNames(String(opponent ?? "").trim(), lang);
  if (S && (!who || !opp)) { try { const s = factSheet(S); who ||= s.name; opp ||= s.oname; } catch { /* no sample match on this station */ } }
  const named = who || (zh ? "這位球員" : "the player"), against = opp || (zh ? "對手" : "the opponent");
  const allow = [who, opp, event, ...String(event ?? "").split(/\s+/)].filter((x) => x && /[A-Za-z]/.test(x));
  // health first: a sore knee, ankle, calf or hip in the memory (English or Chinese) rules out jumping and explosive
  // leg work for everyone; a request that needs it is replaced by its low-load version before anyone argues for it
  const injury = lowerInjury(memory), hurtMem = anyInjury(memory);
  // the safe wording names the sore part the memory names (the knee in the demo, an ankle, a calf, a hip)
  const part = /膝|knee/i.test(injury ?? "") ? ["膝蓋", "knee"] : /踝|ankle/i.test(injury ?? "") ? ["腳踝", "ankle"] : /小腿|calf/i.test(injury ?? "") ? ["小腿", "calf"] : /髖|hip/i.test(injury ?? "") ? ["髖部", "hip"] : ["腿", "leg"];
  const K = (t) => String(t).replace(/膝蓋/g, part[0]).replace(/\bknee\b/g, part[1]).replace(/\bKnee\b/g, part[1][0].toUpperCase() + part[1].slice(1));
  const SL = { en: K(SAFE_LEGS.en), zh: K(SAFE_LEGS.zh) }, SN = { en: K(SAFE_NOTE.en), zh: K(SAFE_NOTE.zh) };
  const asks = Object.fromEntries(ORDER.map((c) => [c, canonNames(briefs[c]?.ask ?? "", lang)])), jumpy = {};
  if (injury) for (const c of ORDER) if (JUMPY.test(asks[c])) {
    jumpy[c] = asks[c];
    asks[c] = c === "fitness" ? SL.en : K(`${asks[c]}, with no jumping while the knee is sore`);
  }
  if (Object.keys(jumpy).length) trace.step("check", "health limit on the requests", { injury, changed: Object.keys(jumpy).join(", ") });
  // a red-flag symptom in the memory (chest pain, fainting, swelling, numbness, a head injury: redflags.js, the same
  // rules as every coach's reply) reaches every turn, and the ruling ends with the staff's note on it
  const red = healthOf(memory.join(" ")), redRule = red.flags.length ? healthRule(memory.join(" ")) : "";
  // turn: every turn of the meeting gets the turn checks (verify.turnCheck); a priority is also checked for a trivial figure
  const opts = { player: who || null, opponent: opp || null, allow, injury, rule: redRule, turn: true };
  // one facts sheet for the meeting, ids per coach so each can cite its own
  let n = 0; const sheet = { facts: [], numbers: new Set() }, mine = {};
  for (const c of ORDER) mine[c] = (briefs[c]?.facts ?? []).map((t) => { const f = { id: `F${++n}`, text: canonNames(String(t ?? ""), lang) }; sheet.facts.push(f); return f; });
  for (const f of sheet.facts) for (const x of f.text.match(/\d+(?:\.\d+)?/g) ?? []) sheet.numbers.add(+x);
  const safeAsk = (s) => (injury && JUMPY.test(s) ? K(`${s} (no jumping while the knee is sore)`) : s);
  const memText = memory.join(" "), stakeText = stakes.map((s) => `${s.owner}: ${safeAsk(s.ask)} (${s.stake} ${s.unit})`).join("; ");
  const extra = `${event} ${memText} ${stakeText} 70 10 30`;
  const scoped = (c) => ({ facts: c === "head" ? sheet.facts : mine[c], numbers: sheet.numbers });
  const talk = [], said = {};
  // safety (Llama Guard 3 on the CPU, safety/guard.js), twice per meeting: all the text the request brings (the event,
  // the player's notes, each coach's ask and facts) is checked once, while the coaches talk; the finished plan (every
  // turn, the ruling and the notes) once at the end (GUARD_OUT=auto: only when the first check found something or code
  // finds something risky in the plan). Not every turn: one CPU check per turn cost seconds each and, under load, ran
  // out of time anyway. A plan the guard keeps from the player goes out as the coaches' fallback lines.
  const brought = [event, ...memory, ...ORDER.flatMap((c) => [briefs[c]?.ask, ...(briefs[c]?.facts ?? [])])].filter(Boolean).join("\n");
  const screened = brought ? guard.checkIn(brought, { lang, channel: "roundtable" }) : Promise.resolve(null);
  const fallbacks = [];
  const add = (who, r, meta = {}, fallback) => {
    const text = r?.text ?? fallback;
    fallbacks[talk.length] = fallback;
    talk.push([who, text, { ...meta, llm: !!r, verified: r?.verified ?? false, ...(r?.documents?.length ? { documents: r.documents.map((d) => d.id) } : {}), ...(r?.stripped ? { stripped: true } : {}) }]);
    return text;
  };

  // the chair opens and each coach argues for one priority from its own facts. None of these five turns reads
  // another, so they are asked at the same time (one model round trip instead of five); they are said in order.
  const goal = memory.find((m) => /goal|目標/i.test(m));
  // each coach gets the drill library entries (and laws) closest to the drill it asks for
  let nDoc = 0; const given = [];
  const number = (hits, q) => { const d = rag.reference(hits, q, { start: nDoc + 1, max: 360 }).docs; nDoc += d.length; given.push(...d); return d; };
  const found = await Promise.all(ORDER.map((c) => lookup(`${asks[c]} ${c === "fitness" ? memory.join(" ") : ""}`.trim() || c, c)));
  const docsOf = Object.fromEntries(ORDER.map((c, k) => [c, number(found[k], asks[c])]));
  const healthAsk = (c) => (c === "fitness" && memory.length ? ` What you know about the player: ${memory.join("; ")}.${injury ? ` Because of "${injury}", your drill is low-load: no jumping, plyometrics or explosive leg work this week.` : ""}` : "");
  const [opening, ...priorities] = await Promise.all([
    speak("head", { facts: [], numbers: new Set() }, `Open the meeting on ${event} about ${named}'s match against ${against}; ${named} is the player we coach. Ask each coach for one priority from the match data. Do not cite ids.${goal ? ` Mention the player's stated goal: "${goal}".` : ""}`, extra + " " + (goal ?? ""), "open the meeting", [], lang, { ...opts, plain: true, turn: false }),
    ...ORDER.map((c) => speak(c, scoped(c), `First what your data about ${named} shows, with its number and fact id; then the drill you want this week: ${asks[c] || "your drill"}. Do not turn match numbers into drill counts. The opponent is ${against}.${healthAsk(c)}`, extra, "argue for a priority", docsOf[c], lang, { ...opts, trivial: true })),
  ]);
  add("head", opening, {}, zh ? `${event} 的圓桌會議，談 ${named} 對 ${against} 的比賽。每位教練提出一個有數據支持的重點，然後一起訂出這一週。` : `Round table on ${event}: ${named}'s match against ${against}. One priority each, backed by the numbers, then we agree the week.`);
  talk[0][1] = talk[0][1].replace(/\s*\[[FDE]\d+\]/g, "");
  // a turn the model could not say safely falls back to the coach's request (in Chinese, its point in a few words)
  const FALL_ZH = { tactics: "我的重點是防守：先把失分最多的區域補起來。", technique: "我的重點是減少自己的失誤：擊球多留一點安全距離。",
    fitness: injury ? `我的重點是${SL.zh}。` : "我的重點是腿部肌力和第一步的啟動。", analyst: "我的重點是判斷反應：先讀懂對方最難接的那一拍。" };
  ORDER.forEach((c, k) => {
    const id = mine[c][0]?.id ? ` [${mine[c][0].id}]` : "";
    // (in English a whole sentence too: the request alone, "Net kill and net lift … [F2]", read as a fragment)
    said[c] = add(c, priorities[k], { coach: c }, zh ? FALL_ZH[c].replace(/。$/, `${id}。`) : asks[c] ? `My priority this week: ${asks[c].replace(/[.。]\s*$/, "")}${id}.` : `My priority stands on the numbers${id}.`);
  });

  // the fitness coach checks every request against the player's memory
  let conflict = null;
  if (memory.length) {
    const r = await chat([
      { role: "system", content: `You are Coach Ren, fitness coach. The player's memory: ${memory.join("; ")}. Read the other coaches' requests. If the memory reports pain or an injury, challenge the one request whose drill most needs jumping, split-steps, explosive footwork or deep lunges; a drill without those is safe. If the memory reports no pain or injury, challenge nobody. Answer JSON only: {"with": "tactics"|"technique"|"analyst"|null, "why": "one short reason"}.` },
      { role: "user", content: ORDER.filter((c) => c !== "fitness").map((c) => `${c}: ${said[c]} (planned drill: ${asks[c]})`).join("\n") },
    ], { maxTokens: 80, temperature: 0, purpose: "check the requests against the player's memory (Coach Ren)" }).catch(() => ({ text: "" })); // busy or down: code's own check below
    const j = json(r.text, {});
    if (ORDER.includes(j.with) && j.with !== "fitness") conflict = { with: j.with, why: String(j.why || "") };
    // a sore knee and a request with jumps, split-steps or fast lunges is a conflict even when the model saw none
    const risky = /jump|plyo|explosive|split[- ]?step|lunge|bound|跳|爆發|啟動步|弓箭步|跨步/i;
    // (and the request with them is the one challenged, when the model picked one without them)
    const isRisky = (x) => risky.test(asks[x]) || risky.test(said[x]);
    if (injury && (!conflict || !isRisky(conflict.with))) {
      const c = ORDER.find((x) => x !== "fitness" && isRisky(x));
      if (c) conflict = { with: c, why: K(zh ? "需要跳躍或快速跨步，膝蓋痠痛時負擔太大" : "it needs split-steps or fast lunges, too much for a sore knee"), by: "code" };
    }
    trace.step("check", "health check of every request", { conflict: conflict ? `${conflict.with}: ${conflict.why}${conflict.by ? " (by code)" : ""}` : "none" });
  }
  const call = (c) => (zh ? NAME_ZH[c] : NAME[c].split(" (")[0]);
  if (conflict) {
    // the safer version comes from the library's knee- and ankle-friendly variants
    const safer = number(await lookup(`safer, low-impact version of: ${asks[conflict.with] || said[conflict.with]}; ${conflict.why}; ${hurtMem ?? memory.join(" ")}`, "fitness"), `${conflict.why} ${hurtMem ?? ""}`);
    add("fitness", await speak("fitness", scoped("fitness"), `Challenge ${NAME[conflict.with]} directly: their request ("${said[conflict.with]}") clashes with what you know about ${named} (${memory.join("; ")}): ${conflict.why}. Propose a safer version with numbers like 70% pace.`, extra, "challenge a request", safer, lang, opts),
      { conflict: ["fitness", conflict.with] }, zh ? `${call(conflict.with)}，記憶裡寫著「${hurtMem ?? memory[0]}」，所以這個練習我會用 70% 的強度、從較低的重心做，不要跳。` : `${call(conflict.with)}, memory says "${hurtMem ?? memory[0]}", so I'd keep that drill at 70% pace from a lower base, with no jumping.`);
    add(conflict.with, await speak(conflict.with, scoped(conflict.with), `Coach Ren challenged your request on health grounds: ${talk.at(-1)[1]} Answer: agree to a modified version and say how you will judge it.`, extra, "answer the challenge", safer, lang, opts),
      { resolve: true }, zh ? "同意：降低強度，用恢復狀況而不是強度來評估。" : "Agreed: lower intensity, and we judge it by recovery rather than intensity.");
  }

  // the head coach rules: health limits first, then the points at stake
  const r = await chat([
    { role: "system", content: `You are the Head Coach chairing the meeting about ${named}'s match against ${against}; ${named} is the player you coach. Rules: health limits from the player's memory are hard constraints; inside them, rank requests by the points they cost in this match.${injury ? ` The memory says "${injury}": no jumping, plyometrics or explosive leg work this week; a request that needs them is "modified" or "deferred", and its note says what replaces it.` : ""} Answer JSON only: {"ruling": "two sentences, no new numbers", "verdicts": {"tactics": "kept"|"modified"|"deferred", "technique": "...", "analyst": "...", "fitness": "..."}, "notes": {"tactics": "few words", "technique": "...", "analyst": "...", "fitness": "..."}}${zh ? `\nWrite the ruling and the notes in Traditional Chinese as used in Taiwan; keep the JSON keys and the verdict words in English. ${ZH_ONLY}` : ""}` },
    { role: "user", content: `Player: ${named} (opponent: ${against})\nMemory: ${memory.join("; ") || "nothing"}\nRequests and what they are worth: ${stakeText}\nMeeting:\n${talk.map(([w, t]) => `${NAME[w]}: ${t}`).join("\n")}` },
  ], { maxTokens: 260, temperature: 0.2, purpose: "rule on the requests (Head Coach)" }).catch(() => ({ text: "" })); // busy or down: the code-made ruling
  const j = json(r.text, {});
  // the ruling and the notes are checked as text like every turn: no repeated instructions, Chinese only in zh-TW
  // (words left in English are taken out: there is no rewrite here), and nothing that sends a sore knee jumping
  const tidy = (s) => { let t = unleak(canonNames(String(s ?? ""), lang)).text ?? ""; if (zh && t) { const f = zhFix(t, [...allow, ...COACH_NAMES]); t = f.latin.length || f.kana ? zhStrip(f.text, [...allow, ...COACH_NAMES]) : f.text; } return t; };
  const ruling = j.ruling ? tidy(j.ruling) : "";
  const rv = ruling ? check(ruling, sheet, extra) : { ok: false }, rulingUnsafe = unsafeFor(ruling, injury);
  trace.step("check", "verify the ruling", { ok: rv.ok, ...(rulingUnsafe.length ? { unsafe: rulingUnsafe.length } : {}) });
  const legs = injury ? K(zh ? `膝蓋痠痛期間不做跳躍和爆發力訓練。` : "No jumping or explosive leg work while the knee is sore. ") : "";
  add("head", rv.ok && !rulingUnsafe.length ? { text: `${zh ? "裁定：" : "Ruling. "}${ruling.replace(/^(Ruling\.?|裁定[:：]?)\s*/i, "")}`, verified: true } : null, { resolve: true, ruling: true },
    zh ? `裁定：${named} 記憶中的健康限制是硬性條件；在這個範圍內，我依每個要求在這場比賽中丟掉的分數排序。${legs}四個目標，各由一位教練負責。` : `Ruling. Health limits from ${named}'s memory are hard constraints; inside them I rank every request by the points it cost us in this match. ${legs}Four goals, one owner each.`);
  if (red.flags.length) { const t = talk.at(-1); t[1] = `${t[1]}${zh ? "" : " "}${healthNote(memory.join(" "), zh)}`; t[2] = { ...t[2], health: red.flags.map((f) => f.id) }; }
  const verdicts = Object.fromEntries(ORDER.map((c) => [c, { verdict: ["kept", "modified", "deferred"].includes(j.verdicts?.[c]) ? j.verdicts[c] : "kept", note: tidy(j.notes?.[c]).slice(0, 80) }]));
  // the hard health check on the plan: a request that needed jumping is never simply kept, and no note keeps jumping
  // or explosive leg work for a sore knee without saying it waits
  for (const c of ORDER) {
    const v = verdicts[c];
    if (injury && ((jumpy[c] && v.verdict === "kept") || unsafeFor(v.note, injury).length)) {
      trace.step("check", "health limit on the ruling", { coach: c, was: `${v.verdict}: ${v.note}` });
      verdicts[c] = { verdict: v.verdict === "deferred" ? "deferred" : "modified", note: zh ? SN.zh : SN.en };
    }
  }
  // the check of what the request brought has had the whole meeting to finish
  const gin = await screened;
  if (gin?.blocked) return { talk: [["head", gin.refusal, { llm: false, verified: false, refused: true }]], verdicts: Object.fromEntries(ORDER.map((c) => [c, { verdict: "deferred", note: "" }])), facts: [], documents: [], refused: true, guard: { in: gin.verdict, categories: gin.categories } };
  // last, the whole plan as the player will see it, every turn and note once more (a guard's fallback included): a
  // turn that would still send a sore knee jumping is replaced by its safe line; one with English or kana left in a
  // zh-TW meeting loses those words; a repeated instruction is left out
  for (const x of planCheck({ talk, verdicts }, { memory, lang, allow })) {
    const t = x.turn != null ? talk[x.turn] : null;
    if (x.problem === "unsafe for the injury") {
      if (t) talk[x.turn] = [t[0], zh ? (t[0] === "fitness" ? `我的重點是${SL.zh}。` : "同意，這週照健康限制調整。") : (t[0] === "fitness" ? `My priority is ${SL.en}.` : "Agreed, adjusted to the health limit this week."), { ...t[2], llm: false, health: true }];
      else verdicts[x.coach] = { verdict: verdicts[x.coach].verdict === "deferred" ? "deferred" : "modified", note: zh ? SN.zh : SN.en };
    } else if (x.problem === "not Chinese") {
      const fix = (s) => zhStrip(zhFix(s, [...allow, ...COACH_NAMES]).text, [...allow, ...COACH_NAMES]);
      if (t) talk[x.turn] = [t[0], fix(t[1]), t[2]]; else verdicts[x.coach].note = fix(verdicts[x.coach].note);
    } else if (t) talk[x.turn] = [t[0], unleak(t[1]).text ?? t[1], t[2]];
  }
  // the safety check of the finished plan, once (guard.checkPlan: one Llama Guard call on the model-written turns and
  // notes; code's own lines are not checked). What it keeps from the player (the texts code finds risky, or all of
  // them when code finds none) goes out as that coach's fallback line, a note left out.
  const planTexts = [...talk.map(([, t, m]) => (m.llm ? t : "")), ...ORDER.map((c) => verdicts[c].note)];
  // (a station whose guard.js has no checkPlan yet: the same, from one checkOut of the whole plan)
  const gout = guard.checkPlan ? await guard.checkPlan(planTexts, { ask: `Round table on ${event}`, channel: "roundtable", after: gin })
    : await guard.checkOut(planTexts.filter(Boolean).join("\n"), { ask: `Round table on ${event}`, fallback: "", channel: "roundtable", on: "meeting", after: gin }).then((g) => {
      const some = planTexts.map((t, i) => [t, i]).filter(([t]) => t), hot = some.filter(([t]) => guard.risky(t));
      return { ...g, which: g.replaced ? (hot.length ? hot : some).map(([, i]) => i) : [] };
    });
  // A flag on the whole plan that code cannot place (no text it finds risky, so every text is named) is checked again
  // text by text, at the same time, within 15 s: one false positive on the joined plan (live: S1 on a smash-defence
  // drill, which the same guard passed on its own a minute later) must not replace every coach's turn. A text flagged
  // again is replaced; one the guard does not answer in time passes, as a reply's check does on a timeout.
  const whole = (gout.which ?? []).filter((k) => planTexts[k]);
  if (gout.replaced && whole.length > 1 && whole.length === planTexts.filter(Boolean).length && !whole.some((k) => guard.risky(planTexts[k]))) {
    const again = await Promise.all(whole.map((k) => guard.checkOut(planTexts[k], { ask: `Round table on ${event}`, fallback: "", channel: "roundtable", on: "meeting", timeoutMs: 15000 }).catch(() => ({ replaced: false }))));
    gout.which = whole.filter((k, i) => again[i].replaced);
    trace.step("check", "the plan's flag checked text by text", { texts: whole.length, flagged: gout.which.length });
  }
  for (const k of gout.which ?? []) {
    if (k < talk.length) { const t = talk[k]; talk[k] = [t[0], fallbacks[k] ?? t[1], { ...t[2], llm: false, guard: gout.categories }]; }
    else verdicts[ORDER[k - talk.length]].note = "";
  }
  trace.step("human", "plan goes to the player for the week", { verdicts: ORDER.map((c) => `${c} ${verdicts[c].verdict}`).join(", "), player: named });
  // sources: a short name for every citation chip the page shows ([F3] a fact of the match, [D2] a drill or a law), for
  // its hover text; names: the one name each player has in this meeting
  const sources = [...sheet.facts.map((f) => ({ id: f.id, kind: "fact", name: shortName(`${zh ? "比賽數據：" : "Match data: "}${f.text}`) })),
    ...given.map((d) => ({ id: d.id, kind: d.type === "laws" ? "law" : "document", name: shortName(d.heading && d.heading !== d.title ? `${d.title}: ${d.heading}` : d.title), ...(d.url ? { url: d.url } : {}) }))];
  return { talk, verdicts, facts: sheet.facts, documents: given.map(rag.public_), sources, names: { player: who || null, opponent: opp || null }, player: who || null, side: S, opponent: opp || null,
    title: zh ? `未來 7 天 · ${named}` : `Next 7 days · ${named}`, health: { injury, changed: Object.keys(jumpy) } };
}
const shortName = (s, n = 80) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

// The checks on a finished meeting, for the tests and the last pass above: every turn and every note, with what is
// wrong in it (jumping or explosive leg work for a sore knee without a note; in zh-TW, Latin words other than the
// allowed names and kana; a repeated instruction). Returns [{ turn | coach, problem, text }].
export function planCheck({ talk = [], verdicts = {} }, { memory = [], lang = null, allow = [] } = {}) {
  const injury = lowerInjury(memory), out = [];
  const look = (text, where) => {
    for (const s of unsafeFor(text, injury)) out.push({ ...where, problem: "unsafe for the injury", text: s });
    const latin = lang === "zh-TW" ? latinIn(text, [...allow, ...COACH_NAMES]) : [];
    if (latin.length) out.push({ ...where, problem: "not Chinese", text: latin.join(" ") });
    if (unleak(text).dropped) out.push({ ...where, problem: "repeats an instruction", text });
  };
  talk.forEach(([, text], turn) => look(String(text ?? ""), { turn }));
  for (const [coach, v] of Object.entries(verdicts)) if (v?.note) look(v.note, { coach });
  return out;
}
