// Verifier, sentence by sentence: every number in a coach reply must appear in a fact cited in the SAME sentence
// (written [F4] or (F4)), or in the research finding [E#] or reference document [D#] cited there. The only exceptions
// are numbers the player wrote or that are in their memory, and small counts up to 10 (sets, reps, days). A number that exists somewhere else on the facts sheet is not enough:
// "25% of your rallies (F3)" fails when 25 is not part of F3.
import { latinIn } from "./coachtext.js";

const NUM = /\d+(?:[.,]\d+)?/g;
const CITE = /[[(]([FED])(\d+)[\])]/g;
const nums = (s) => (s.match(NUM) || []).map((n) => +n.replace(",", "."));
// a time or a distance right after a number (15 minutes, 30 s, 20 cm, "10 到 15 分鐘"): a prescription, not a count
const TIMED = /^\s*(?:(?:-|to|–|~|～|到|至)\s*\d+(?:\.\d+)?\s*)?(?:min(?:ute)?s?\b|sec(?:ond)?s?\b|s\b|hours?\b|hrs?\b|h\b|cm\b|m\b|分鐘|秒|小時|公分|公尺|米)/i;
// any training unit, counts included (10 reps, 3 組): never given a fact id by code
const DOSED = /^\s*(?:(?:-|to|–|~|～|到|至)\s*\d+(?:\.\d+)?\s*)?(?:min(?:ute)?s?\b|sec(?:ond)?s?\b|s\b|hours?\b|hrs?\b|h\b|cm\b|m\b|reps?\b|sets?\b|times\b|分鐘|秒|小時|公分|公尺|米|次|下|組|回)/i;
// each number in a sentence with what follows it; citations and clock times ("eat at 15:00") are not numbers to check
const bare = (s) => s.replace(CITE, "").replace(/\b\d{1,2}:\d\d\b/g, "");
const numbersIn = (s) => { const t = bare(s); return [...t.matchAll(NUM)].map((m) => ({ n: +m[0].replace(",", "."), after: t.slice(m.index + m[0].length) })); };

// a sentence that states the player's own performance ("you made", "your error rate is", "你打了"): a number there must
// come from the player's facts, never from someone else's study [E#] or a reference document [D#]
const PLAYER_STAT = /\b(you|you've|you have)\s+(hit|made|won|lost|had|scored|played|averaged|reached|conceded|committed|missed|were stretched)\b|\byour\s+(?:[\w-]+\s+){0,3}(?:was|were|rate|percentage|share|average|total|count)\b|你(?:打了|打出|贏了|輸了|失誤了|丟了|得了|的.{0,8}(?:是|為|有|率|比例))|妳(?:打了|贏了|輸了)/i;

// evidence: findings [E#] ({id, claim}) and documents [D#] ({id, text}) the speaker was shown
export function check(reply, sheet, extraText = "", evidence = []) {
  const extra = new Set(nums(extraText));
  // facts [F#], research findings [E#] and documents [D#]: a number may only come from the item cited in its sentence
  const byId = Object.fromEntries([...sheet.facts.map((f) => [f.id, new Set(nums(f.text))]), ...evidence.map((e) => [e.id, new Set(nums(e.claim ?? e.text ?? ""))])]);
  // sentence ends: ". " in English (so 3.69 stays one number), or 。！？ in Chinese, which needs no space
  const sentences = reply.split(/(?<=[.!?])\s+|(?<=[。！？])/);
  const bad = [];
  let count = 0;
  for (const s of sentences) {
    const cited = [...s.matchAll(CITE)].map((m) => `${m[1]}${m[2]}`);
    const allowed = new Set(cited.flatMap((id) => [...(byId[id] || [])]));
    const own = new Set(cited.filter((id) => id[0] === "F").flatMap((id) => [...(byId[id] || [])])); // the player's own facts
    const aboutPlayer = PLAYER_STAT.test(bare(s));
    const found = numbersIn(s);
    count += found.length;
    // a training prescription may only use small counts: a match figure must not turn into "24 reps".
    // Warm-up, stretching, icing and cool-down advice is a prescription too ("stretching", not "stretch": a "64%
    // stretch rate" is a match statistic).
    const drill = /this week|drill|practi[cs]e|session|reps?\b|sets?\b|warm[- ]?up|warming up|stretching|stretches\b|cool[- ]?down|\bice\b|icing|aim(?:ing)? for|\btarget|練習|訓練|本週|這週|本周|每組|每天|熱身|暖身|拉伸|伸展|冰敷|收操/i.test(s);
    // in a sentence about eating, a time before or after training (30 minutes, 2 hours) is advice, not a match figure
    const meal = /\b(eat|meal|snack|breakfast|lunch|dinner|drink)\b|吃|餐|喝/i.test(s);
    const timed = new Set([...s.matchAll(/(\d+(?:\.\d+)?)\s*(?:-|to|–)?\s*(?:\d+\s*)?(min|minutes|hours?|h\b|分鐘|小時)/gi)].map((m) => +m[1]));
    for (const m of s.matchAll(/(\d+)\s*(?:-|to|–)\s*(\d+)\s*(min|minutes|hours?|分鐘|小時)/gi)) timed.add(+m[2]);
    for (const { n, after } of found) {
      const small = (Number.isInteger(n) && n >= 0 && n <= 10) || (meal && timed.has(n) && n <= 180);
      const matchFigure = sheet.numbers.has(n) && !allowed.has(n);
      if (drill && !small && !extra.has(n)) {
        // in a prescription, ordinary training values (30 s, 20 cm, 45 min) are fine, even when a match figure happens
        // to be the same number ("ice it for 15 minutes" next to "15 net errors"); a match figure as a count is not
        if (TIMED.test(after) && n <= 60) continue;
        // a percentage from the fact cited in the sentence is that statistic, not a dose
        if (allowed.has(n) && /^\s*%/.test(after)) continue;
        if (matchFigure || n > 60) bad.push(`${n} (match figure used as a training dose)`);
      } else if (!allowed.has(n) && !extra.has(n) && !small) bad.push(`${n}${cited.length ? ` (not in ${cited.join(", ")})` : " (no fact cited)"}`);
      else if (aboutPlayer && allowed.has(n) && !own.has(n) && !extra.has(n) && !small) bad.push(`${n} (a study or document figure presented as the player's own)`);
    }
  }
  return { ok: bad.length === 0, numbers: count, bad };
}

// A round-table turn checked as a turn, besides its numbers (roundtable.js asks for one rewrite, then drops it):
//   short:   under the minimum (zh-TW: 10 Chinese characters, ids aside; English: 4 words): a fragment such as
//            "Net kill and net lift … F2" or 「同意。」 says nothing to the other coaches;
//   english: in a zh-TW meeting, Latin words left (names, units and ids aside; coachtext.latinIn);
//   trivial: the turn's own figures from its facts are all 2 or less while the speaker has a fact with 5 or more:
//            「2 個致勝球」 is not a priority when the same facts count 9.
// facts: the speaker's own facts; allow: names kept in Latin letters. -> [{ kind, text }]
export function turnCheck(text, { lang = null, facts = [], allow = [], trivial = false, min = null } = {}) {
  const t = String(text ?? ""), zh = lang === "zh-TW", out = [];
  const plain = t.replace(/\[[FDE]\d+\]/g, "");
  const size = zh ? (plain.match(/[一-鿿]/g) || []).length : (plain.match(/[A-Za-z0-9][A-Za-z0-9'’%.-]*/g) || []).length;
  const need = min ?? (zh ? 10 : 4);
  if (size < need) out.push({ kind: "short", text: `${size} ${zh ? "Chinese characters" : "words"}, under ${need}` });
  if (zh) { const left = latinIn(t, allow); if (left.length) out.push({ kind: "english", text: left.join(" ") }); }
  if (trivial) {
    const cited = new Set([...t.matchAll(CITE)].map((m) => `${m[1]}${m[2]}`));
    const factNums = new Set(facts.filter((f) => cited.has(f.id)).flatMap((f) => nums(f.text)));
    const stated = numbersIn(t).map((x) => x.n).filter((n) => factNums.has(n));
    const best = Math.max(0, ...facts.flatMap((f) => nums(f.text)));
    if (stated.length && Math.max(...stated) <= 2 && best >= 5) out.push({ kind: "trivial", text: `only ${[...new Set(stated)].join(", ")} from the facts, which also count ${best}` });
  }
  return out;
}

// A sentence whose only problem is a number with no fact id (or with the wrong one), where that number appears in
// exactly one fact the speaker was given, gets that fact's id: the citation the model left out. A number with a
// training unit after it (15 minutes, 10 reps) is advice and is never given a fact id. Anything else (an unknown
// number, a match figure as a drill dose) is left for the rewrite. wrongCite: also repair "(not in F#)".
const NUMS = (s) => (s.match(NUM) || []).map((n) => +n.replace(",", "."));
const EXERCISE = /^\s*(?:[\w-]+\s+)?(?:lunges?|squats?|jumps?|rounds?|drills?|shuttles?|push-?ups?|steps?\b|蹲|跳|輪|趟)/i;
export function addMissingCites(text, sheet, extra = "", { evidence = [], pool = sheet.facts, wrongCite = false } = {}) {
  const parts = text.split(/((?<=[.!?])\s+|(?<=[。！？]))/);
  let added = 0;
  const fixable = wrongCite ? /\((no fact cited|not in [^)]*)\)$/ : /\(no fact cited\)$/;
  for (let i = 0; i < parts.length; i += 2) {
    const v = check(parts[i], sheet, extra, evidence);
    if (v.ok || !v.bad.every((b) => fixable.test(b))) continue;
    const want = v.bad.map((b) => parseFloat(b));
    // an instruction ("Do 27 lunges", "做 15 次") or an exercise count is advice, not a figure from the match
    if (/^\s*(do|try|practi[cs]e|aim|run|add|repeat|hold|做|練|試|每)/i.test(parts[i])) continue;
    if (numbersIn(parts[i]).some((x) => want.includes(x.n) && (DOSED.test(x.after) || EXERCISE.test(x.after)))) continue;
    const hits = pool.filter((f) => want.every((n) => NUMS(f.text).includes(n)));
    if (hits.length !== 1) continue;
    parts[i] = parts[i].replace(/\s*([.!?。！？]*)$/, ` [${hits[0].id}]$1`); added++;
  }
  return { text: parts.join(""), added };
}

// A reply whose draft has a sentence with an unsupported number: drop that sentence, when at least two sentences that
// pass remain and no more is dropped than kept. Every number in what is left is supported; nothing is reworded.
// Returns null when that is not possible (the reply is then rewritten, or falls back to a measured fact).
export function dropUnsupported(text, sheet, extra = "", evidence = []) {
  const parts = text.split(/(?<=[.!?])\s+|(?<=[。！？])/).filter((x) => x.trim());
  const keep = parts.filter((x) => check(x, sheet, extra, evidence).ok), dropped = parts.length - keep.length;
  if (!dropped || keep.length < 2 || dropped > keep.length) return null;
  const sep = /[。！？]$/.test(keep[0].trim()) ? "" : " ";
  return { text: keep.map((x) => x.trim()).join(sep), dropped };
}
