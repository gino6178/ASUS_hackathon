// What the coaches say, checked as text before the player sees it (coach.js replies, roundtable.js turns):
//   - leaks: a sentence that repeats the prompt's own instructions ("用數字加上 [F#] 來說明", "in Traditional Chinese")
//     is left out;
//   - Chinese: in a zh-TW meeting or reply, English drill and stroke names are replaced from a small badminton
//     glossary (Taiwan usage), Japanese and simplified forms of common characters are mapped to Traditional, and any
//     Latin word that is left (other than names, units and the [F#] / [D#] / [E#] ids) or any kana is reported;
//   - health: when the player's memory reports a sore knee, ankle, calf or hip, a sentence that prescribes jumping or
//     explosive leg work without saying it is left out or limited is reported.

// ---- leaked instructions ----------------------------------------------------------------------------------------------
// the prompts' own wording: placeholder ids, the language rule, the sentence count, the JSON format
const LEAK = /\[[FDE]#\]|(?:^|[^A-Za-z])[FDE]#(?![A-Za-z])|\bfact ids?\b|事實編號|編號照|照原樣|原樣保留|請用繁體中文|繁體中文（台灣|台灣用語|Traditional Chinese|Taiwan usage|\b(?:in )?(?:one|two|1|2)(?: or (?:two|2))? (?:short )?sentences?\b|編號照抄|不要夾英文|一到兩句|一兩句話|用兩句|\bJSON\b|exactly as written|right after the number/i;
const SENTENCES = /(?<=[.!?])\s+|(?<=[。！？])/;
// the text without the sentences that repeat an instruction; null when nothing is left
export function unleak(text) {
  const parts = String(text ?? "").split(SENTENCES), kept = parts.filter((s) => !LEAK.test(s));
  const out = kept.join(" ").replace(/\s+([。！？，、])/g, "$1").replace(/([。！？，、])\s+(?=[一-鿿])/g, "$1").trim();
  return { text: out || null, dropped: parts.length - kept.length };
}

// ---- Traditional Chinese --------------------------------------------------------------------------------------------
// English badminton and training terms the 8B model leaves in Chinese turns, with the word used in Taiwan; the longest
// phrases first, so "net kill" is not read as "net" + "kill"
export const GLOSSARY = [
  ["read[- ]and[- ]react", "判斷反應"], ["split[- ]?step(?:s|ping)?", "啟動步"], ["shadow footwork", "無球步法"], ["footwork", "步法"],
  ["multi[- ]?shuttles?", "多球"], ["multi[- ]?feeds?", "多球"], ["jump smash(?:es)?", "跳殺"], ["smash[- ]defen[cs]e", "接殺防守"], ["smash(?:es)?", "殺球"],
  ["net kills?", "撲球"], ["net lifts?", "網前挑球"], ["net shots?", "網前小球"], ["net errors?", "掛網失誤"], ["net play", "網前技術"], ["net", "網前"],
  ["clears?", "高遠球"], ["drop shots?", "吊球"], ["drops?", "吊球"], ["lifts?", "挑球"], ["blocks?", "擋網"], ["drives?", "平抽"], ["push(?:es)?", "推球"],
  ["serves?", "發球"], ["returns?", "回球"], ["rall(?:y|ies)", "回合"], ["shuttlecocks?", "球"], ["shuttles?", "球"], ["birdies?", "球"],
  ["rear[- ]court", "後場"], ["back[- ]court", "後場"], ["front[- ]court", "前場"], ["mid[- ]court", "中場"], ["forehand", "正手"], ["backhand", "反手"],
  ["baseline", "底線"], ["sidelines?", "邊線"], ["tape", "網帶"],
  ["split squats?", "分腿蹲"], ["tempo", "慢速"], ["isometric holds?", "等長收縮"], ["isometrics?", "等長收縮"], ["calf raises?", "提踵"], ["hip thrusts?", "臀推"],
  ["plyometrics?", "增強式訓練"], ["plyos?", "增強式訓練"], ["box jumps?", "跳箱"], ["jump(?:s|ing)?", "跳躍"], ["explosive power", "爆發力"], ["explosive", "爆發"],
  ["leg power", "腿部力量"], ["lunges?", "弓箭步"], ["squats?", "深蹲"], ["agility ladder", "敏捷梯"], ["agility", "敏捷"], ["core", "核心"], ["mobility", "活動度"],
  ["stretch(?:ing|es)?", "伸展"], ["warm[- ]?ups?", "熱身"], ["cool[- ]?downs?", "收操"], ["recovery", "恢復"], ["first step", "第一步"], ["timing", "時機"],
  ["pace", "速度"], ["intensity", "強度"], ["low[- ]impact", "低衝擊"], ["load", "負荷"], ["drills?", "練習"], ["training", "訓練"], ["practi[cs]e", "練習"],
  ["sets?", "組"], ["reps?", "下"], ["repetitions?", "下"], ["calls?", "次"], ["rounds?", "輪"], ["minutes?", "分鐘"], ["mins?", "分鐘"], ["seconds?", "秒"], ["secs?", "秒"],
  ["rest", "休息"], ["feed(?:s|ing)?", "餵球"], ["defen[cs]e", "防守"], ["attack", "進攻"], ["margin", "安全距離"], ["targets?", "目標"], ["zones?", "區域"],
  ["patterns?", "套路"], ["winners?", "致勝球"], ["errors?", "失誤"], ["this week", "這週"], ["per week", "每週"], ["week", "週"], ["head coach", "總教練"], ["coach", "教練"],
  ["against", "對"], ["and", "和"], ["with", "搭配"], ["ok(?:ay)?", "好"],
  // words with no meaning of their own once the nouns are Chinese
  ["the", ""], ["an?", ""], ["of", ""], ["for", ""], ["to", ""], ["on", ""], ["at", ""], ["in", ""], ["your", ""], ["my", ""],
].map(([en, zh]) => [new RegExp(`(?<![A-Za-z])${en}(?![A-Za-z])`, "gi"), zh]);
// the prompt's glossary line: the terms a coach is most likely to say in English
export const GLOSSARY_LINE = "Badminton terms in Taiwan usage: drill 練習, shuttle 球, footwork 步法, split step 啟動步, read-and-react 判斷反應, smash 殺球, clear 高遠球, drop 吊球, net shot 網前小球, net kill 撲球, lift 挑球, block 擋網, drive 平抽, rear court 後場, front court 前場, forehand 正手, backhand 反手, lunge 弓箭步, warm-up 熱身, cool-down 收操, set 組, rep 下.";
// a line for every zh-TW prompt: Chinese words only, the glossary for the usual terms
export const ZH_ONLY = `Write every word in Traditional Chinese as used in Taiwan: no English words (except units like m/s and ids like [F3]), no Japanese and no simplified characters. Write players' names exactly as given in Latin letters (WANG Po Wei), never in Chinese characters. ${GLOSSARY_LINE}`;

// Japanese and simplified forms the model mixes in (毎 for 每, 个 for 個); only characters with one Traditional form
const CHARS = Object.fromEntries([..."毎每歩步戦戰対對体體気氣広廣図圖変變応應楽樂続續関關実實発發読讀険險処處転轉当當来來个個练練习習训訓场場网網杀殺战戰术術节節脚腳双雙单單击擊动動进進这這们們会會为為说說时時间間强強适適让讓从從还還将將没沒问問题題过過运運员員选選赛賽败敗胜勝负負计計数數据據错錯误誤线線边邊压壓区區该該跃躍伤傷盖蓋质質备備热熱观觀断斷闭閉结結议議论論标標评評级級应應"].reduce((a, c, i, s) => (i % 2 ? a : [...a, [c, s[i + 1]]]), []));
const KANA = /[぀-ヿㇰ-ㇿ]/g;
const CJK = "一-鿿㐀-䶿，。、；：！？「」『』（）";
// a stroke's grade (評分 C, grade B+): a lone capital A to F
const GRADE = /(?<![A-Za-z])[A-F][+-]?(?![A-Za-z])/g;
// a number's unit right after it (3.47 m/s, 30 cm, 4 sets is not a unit: the glossary makes it 組)
const UNIT = /(\d\s?)(m\/s|km\/h|cm|mm|kg|m|s|h|x|%)(?![A-Za-z])/g;
// words in Chinese that are not Taiwan usage (喂球 is 餵球; a week is 週)
const PHRASES = [["喂球", "餵球"], ["本周", "本週"], ["这周", "這週"], ["這周", "這週"], ["每周", "每週"], ["下周", "下週"]];

// allow: names (players, coaches, the event) that stay as they are. Returns the fixed text, the Latin words left (each
// once) and the number of kana.
export function zhFix(text, allow = []) {
  const keep = [];
  const hold = (s) => `\u0000${keep.push(s) - 1}\u0001`;
  // a coach by name reads "Lin 教練", the chair 總教練
  let t = String(text ?? "").replace(/(?<![A-Za-z])Head Coach(?![A-Za-z])/gi, "總教練").replace(/(?<![A-Za-z])Coach (Lin|Kai|Ren|Ada|Mei)(?![A-Za-z])/gi, "$1 教練");
  // ids, names and units are held aside while the rest is fixed
  t = t.replace(/\[[FDE]\d+\]/g, hold);
  for (const name of [...new Set(allow.filter(Boolean))].sort((a, b) => b.length - a.length)) t = t.split(name).join(hold(name));
  t = t.replace(UNIT, (_, d, u) => d + hold(u)).replace(GRADE, hold).replace(/\bvs\.?(?![A-Za-z])/g, hold).replace(/\b\d+D\b/g, hold);
  t = t.replace(/./gu, (c) => CHARS[c] ?? c);
  for (const [a, b] of PHRASES) t = t.split(a).join(b);
  for (const [re, zh] of GLOSSARY) t = t.replace(re, zh);
  // spaces the replacements leave between Chinese characters, and around Chinese punctuation
  t = t.replace(new RegExp(`([${CJK}])[ \\t]+(?=[${CJK}])`, "g"), "$1").replace(/[ \t]{2,}/g, " ").replace(/\(\s*\)|（\s*）/g, "").trim();
  const latin = [...new Set(t.replace(/\u0000\d+\u0001/g, " ").match(/[A-Za-z][A-Za-z'’-]*/g) || [])];
  const kana = (t.match(KANA) || []).length;
  return { text: t.replace(/\u0000(\d+)\u0001/g, (_, i) => keep[+i]), latin, kana };
}
// the Latin words in a text as it stands (names, ids and units aside), each once, and "(kana)" when there is kana
export function latinIn(text, allow = []) {
  let t = String(text ?? "").replace(/\[[FDE]\d+\]/g, " ");
  for (const name of [...new Set(allow.filter(Boolean))].sort((a, b) => b.length - a.length)) t = t.split(name).join(" ");
  t = t.replace(UNIT, "$1 ").replace(GRADE, " ").replace(/\bvs\.?(?![A-Za-z])/g, " ").replace(/\b\d+D\b/g, " ");
  return [...new Set(t.match(/[A-Za-z][A-Za-z'’-]*/g) || []), ...(/[぀-ヿㇰ-ㇿ]/.test(t) ? ["(kana)"] : [])];
}
// the Latin words and kana that zhFix left, taken out (the last resort after a rewrite)
export function zhStrip(text, allow = []) {
  const keep = [];
  let t = String(text ?? "").replace(/\[[FDE]\d+\]/g, (s) => `\u0000${keep.push(s) - 1}\u0001`);
  for (const name of [...new Set(allow.filter(Boolean))].sort((a, b) => b.length - a.length)) t = t.split(name).join(`\u0000${keep.push(name) - 1}\u0001`);
  t = t.replace(UNIT, (_, d, u) => `${d}\u0000${keep.push(u) - 1}\u0001`).replace(GRADE, (g) => `\u0000${keep.push(g) - 1}\u0001`);
  // clause by clause: a clause that loses its English words and keeps fewer than three Chinese characters ("加。")
  // says nothing any more and goes too
  const LAT = /[A-Za-z][A-Za-z'’ -]*[A-Za-z]|[A-Za-z]/g;
  t = t.split(/(?<=[，、；：。！？])/).map((c) => {
    if (!LAT.test(c) && !KANA.test(c)) return c;
    LAT.lastIndex = 0; KANA.lastIndex = 0;
    const s = c.replace(LAT, "").replace(KANA, "");
    return (s.match(/[一-鿿]/g) || []).length >= 3 || /\u0000/.test(s) ? s : s.replace(/[^，。！？]/g, "").slice(-1).replace(/[，、；：]/, "");
  }).join("");
  t = t.replace(/\(\s*\)|（\s*）|「\s*」/g, "").replace(new RegExp(`([${CJK}])[ \\t]+(?=[${CJK}])`, "g"), "$1").replace(/[ \t]{2,}/g, " ").replace(/\s+([，。！？、])/g, "$1").replace(/([，、])\s*([，。！？])/g, "$2").trim();
  return t.replace(/\u0000(\d+)\u0001/g, (_, i) => keep[+i]);
}

// ---- health: a sore lower body means no jumping or explosive leg work ---------------------------------------------
const BODY = /knee|ankle|calf|hip|shin|achilles|膝|踝|小腿|髖|脛|跟腱/i;
const PAIN = /sore|pain|hurt|injur|strain|sprain|tight|swoll|ache|痛|痠|酸|傷|扭|腫|不舒服/i;
// the memory line that reports a sore knee, ankle, calf or hip, in English or Chinese; null when there is none
export const lowerInjury = (memory = []) => memory.find((m) => BODY.test(m) && PAIN.test(m)) ?? null;
// any injury or pain in the memory (a shoulder too), for the round table's health check
const ANY = /knee|ankle|shoulder|back|wrist|elbow|calf|hip|hamstring|膝|踝|肩|腰|背|手腕|手肘|小腿|髖|大腿/i;
export const anyInjury = (memory = []) => memory.find((m) => ANY.test(m) && PAIN.test(m)) ?? null;
// jumping, plyometrics and explosive leg work, in English or Chinese
export const JUMPY = /\bjump\w*|\bplyo\w*|\bexplosive\w*|\bbound(?:s|ing)\b|\bhop(?:s|ping)?\b|leg power|power for the first step|跳|爆發|增強式|彈跳|蛙跳/i;
// a sentence that leaves that out or limits it ("no jumping", 「不要跳」, 「改成等長收縮」, "until the knee settles")
const NOTE = /\b(?:no|not|don't|do not|never|without|avoid\w*|skip\w*|instead|replace\w*|until|defer\w*|wait\w*|later|paus\w*|hold off|cap\w*|drop\w*|swap\w*|leave out|left out|off the plan|after the knee)\b|不(?:要|做|練|跳|安排|進行|宜|適合|可以|能|再|含|加)|沒有|避免|暫停|取消|改成|改做|改為|改用|代替|取代|延後|暫緩|先別|別做|別跳|等.{0,8}(?:再|後|之後)|之後再|以後再/i;
// the sentences of a text that prescribe jumping or explosive leg work with no note that it is left out or limited
export function unsafeFor(text, injury) {
  if (!injury) return [];
  return String(text ?? "").split(SENTENCES).filter((s) => JUMPY.test(s) && !NOTE.test(s));
}
// the replacement when a coach's own request needs jumping (the knee-friendly version, and the note in each language)
export const SAFE_LEGS = { en: "low-load leg strength: isometric holds and tempo split squats, no jumping while the knee is sore", zh: "低負荷腿部肌力：等長收縮與慢速分腿蹲，膝蓋痠痛期間不做跳躍" };
export const SAFE_NOTE = { en: "Knee sore: no jumping or explosive work; low-load strength instead", zh: "膝蓋痠痛：不做跳躍和爆發力訓練，改做低負荷肌力" };
