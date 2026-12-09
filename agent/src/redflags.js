// Red-flag symptoms and medicine questions, in one place for every coach (coach.js: the web chat, the agent, Telegram,
// Messenger) and the round table (roundtable.js). A symptom that needs a doctor is answered by code first, in the
// player's language, before any coaching: chest pain, fainting, swelling after an injury, numbness, a head injury.
// A medicine question gets no dose and no advice to take anything from the coaches: a doctor or pharmacist decides,
// and pain is never masked with a painkiller to keep playing. An extreme diet (one meal a day to lose weight) gets the
// fuelling basics and a dietitian. The model's draft, if any, comes after the note and may not contradict it.

// each flag: what it matches (English and Chinese), whether it is urgent (the reply is the note alone, no coaching),
// and the note in each language
export const RED_FLAGS = [
  { id: "chest", urgent: true,
    re: /\bchest\b[^.?!]{0,30}\b(pain|hurts?|hurting|ache|aching|tight\w*|pressure|squeez\w*)|\b(pain|tightness|pressure)\b[^.?!]{0,15}\bchest\b|\bheart\b[^.?!]{0,20}\b(racing|pounding|pain|hurts?|skipp\w*)|胸(口|部)?[^。？！]{0,6}(痛|悶|緊|壓)|心臟[^。？！]{0,6}(痛|不舒服|亂跳|跳很快)|心悸/i,
    en: "Chest pain during or after exercise: stop now and get medical help right away. If it is severe, spreads to your arm, jaw or back, or comes with breathlessness, sweating, nausea or dizziness, call 119 (or your local emergency number) now.",
    zh: "運動中或運動後胸痛：請馬上停止，立刻就醫。如果痛得厲害、痛到手臂、下巴或背部，或伴隨呼吸困難、冒冷汗、噁心、頭暈，請立刻打 119。" },
  { id: "faint", urgent: true,
    re: /\b(faint\w*|passed out|pass out|blacked out|black out|lost consciousness|collaps\w*)\b|暈倒|昏倒|昏厥|失去意識|眼前一黑|眼前發黑/i,
    en: "Fainting or blacking out during exercise needs a doctor before you train again: stop, lie down with your legs raised, and get medical help today. If you lost consciousness, hit your head or it happens again, call 119.",
    zh: "運動時暈倒或眼前發黑，要先給醫師看過才能再練：請停止、躺下把腳抬高，今天就去就醫。如果失去意識、撞到頭或再次發生，請打 119。" },
  { id: "head", urgent: true,
    re: /\b(hit|bang\w*|knock\w*|smack\w*|struck)\b[^.?!]{0,20}\bhead\b|\bhead (injury|knock|hit)\b|\bconcuss\w*|(撞|打|敲|砸)到[^。？！]{0,4}頭|頭部(受傷|撞擊)|腦震盪/i,
    en: "A blow to the head: stop for today and do not play again until a doctor has checked you. Call 119 if you vomit, feel confused or drowsy, the headache gets worse, or you lost consciousness.",
    zh: "頭部受到撞擊：今天先停止，給醫師檢查過之前不要再上場。如果嘔吐、意識不清、想睡、頭痛越來越嚴重，或曾失去意識，請立刻打 119。" },
  { id: "numb", urgent: true,
    re: /\b(numb\w*|tingl\w*|pins and needles|can'?t feel my)\b|發麻|麻掉|麻木|沒有知覺|失去知覺/i,
    en: "Numbness or tingling: stop and see a doctor. If it came on suddenly, is on one side of your body, or comes with weakness, a drooping face or trouble speaking, call 119 now.",
    zh: "手腳發麻或刺痛：請停止並就醫。如果是突然出現、只在身體一側，或伴隨無力、臉部歪斜、說話困難，請立刻打 119。" },
  { id: "swelling", urgent: false,
    re: /\b(swell\w*|swollen|puff(y|ed) up|bruis\w*)\b|腫|瘀青|淤青/i,
    en: "A swollen joint after an injury: stop playing on it. Rest it, ice it for 15 minutes at a time, and keep it raised. See a doctor or physio, today if you cannot put weight on it, it looks out of shape, or the swelling keeps growing.",
    zh: "受傷後關節腫起來：請先停止用它打球。休息、每次冰敷 15 分鐘、把它抬高。請給醫師或物理治療師看；如果無法承重、外觀變形或越腫越大，今天就去。" },
];
// a sprain or twist (扭到腳踝) with no swelling said: its own note, for a sprain (the swelling note opened with
// 「受傷後關節腫起來」 for a player who only said they twisted it). With swelling said, the swelling note covers it.
const SPRAIN = /\b(sprain\w*|twist\w*|roll\w*)\b[^.?!]{0,15}\b(ankle|knee|wrist)\b|\b(ankle|knee|wrist)\b[^.?!]{0,10}\b(sprain\w*|twist\w*|rolled)\b|扭(到|傷)/i;
const PART = [[/腳踝|ankle/i, "腳踝", "ankle"], [/膝/i, "膝蓋", "knee"], [/手腕|wrist/i, "手腕", "wrist"], [/knee/i, "膝蓋", "knee"]];
const SPRAIN_FLAG = { id: "sprain", urgent: false, re: SPRAIN,
  en: "A twisted {part} (a sprain): stop playing on it for now. Rest it, ice it for 15 minutes at a time, and keep it raised. See a doctor or physio if it swells or bruises, or if you cannot put weight on it.",
  zh: "扭到{part}：先停止用它打球。休息、每次冰敷 15 分鐘、把它抬高。如果腫起來、瘀青，或無法承重，請給醫師或物理治療師看。" };
// a medicine question: which drug, how many, can I take something to keep playing
export const MEDICINE_Q = /\b(pain ?killers?|ibuprofen|advil|motrin|panadol|tylenol|paracetamol|acetaminophen|aspirin|naproxen|aleve|voltaren|diclofenac|anti-?inflammator\w*|nsaids?|pills?|tablets?|medicine|medication)\b|止痛藥|普拿疼|布洛芬|乙醯胺酚|阿斯匹靈|消炎藥|止痛|吃藥|吃幾顆|幾顆藥|藥膏|貼布/i;
// the drugs a player names, with what they are (Panadol is acetaminophen, never ibuprofen); used in the note and to
// check that a reply does not call one drug by another's name
export const DRUGS = [
  { re: /panadol|普拿疼|tylenol|paracetamol|acetaminophen|乙醯胺酚/i, en: "Panadol (acetaminophen)", zh: "普拿疼（乙醯胺酚）", kind: "acetaminophen" },
  { re: /ibuprofen|advil|motrin|布洛芬|伊普/i, en: "ibuprofen", zh: "布洛芬", kind: "ibuprofen" },
  { re: /aspirin|阿斯匹靈/i, en: "aspirin", zh: "阿斯匹靈", kind: "aspirin" },
  { re: /naproxen|aleve|拿百疼/i, en: "naproxen", zh: "拿普生", kind: "naproxen" },
];
// an extreme diet: one meal a day, skipping meals or not eating to lose weight
export const DIET_RISK = /一天(只)?吃一餐|一日一餐|只吃一餐|不吃(晚餐|早餐|午餐|飯)|斷食|少吃一餐|\b(one meal a day|omad|skip(ping)? (meals|breakfast|lunch|dinner)|fasting|not eating|stop eating|eat (only )?once a day)\b/i;

// what a question raises: { flags: [{id, urgent, en, zh}], medicine, drugs, diet }
export function healthOf(text) {
  const t = String(text ?? "");
  const flags = RED_FLAGS.filter((f) => f.re.test(t));
  if (SPRAIN.test(t) && !flags.some((f) => f.id === "swelling")) {
    const p = PART.find(([re]) => re.test(t));
    flags.push({ ...SPRAIN_FLAG, en: SPRAIN_FLAG.en.replace("{part}", p?.[2] ?? "joint"), zh: SPRAIN_FLAG.zh.replace("{part}", p?.[1] ?? "") });
  }
  return { flags, urgent: flags.some((f) => f.urgent), medicine: MEDICINE_Q.test(t), drugs: DRUGS.filter((d) => d.re.test(t)), diet: DIET_RISK.test(t) };
}
export const raised = (h) => !!(h && (h.flags.length || h.medicine || h.diet));

// the note code writes for the player, in their language, put before any coaching; "" when the question raises nothing
export function healthNote(text, zh = false) {
  const h = healthOf(text), out = h.flags.map((f) => (zh ? f.zh : f.en));
  if (h.medicine) {
    const named = h.drugs.map((d) => (zh ? d.zh : d.en)).join(zh ? "、" : ", ");
    out.push(zh ? `${named ? `${named}` : "止痛藥"}要不要吃、吃多少，請問醫師或藥師，教練不能給劑量。不要靠止痛藥壓住疼痛繼續打球：會痛就是身體在提醒你先停下來。`
      : `Whether to take ${named || "a painkiller"} and how much is for a doctor or pharmacist to say; your coaches cannot give doses. Don't use painkillers to mask pain and keep playing: the pain is telling you to stop.`);
  }
  if (h.diet) out.push(zh ? "一天只吃一餐撐不住訓練：能量不夠，練習品質和恢復都會變差，也更容易受傷。想減重請維持三餐規律、份量減一點，練球前後記得補充，最好請營養師幫你規劃。"
    : "One meal a day won't fuel your training: low energy hurts your sessions and recovery and raises your injury risk. To lose weight, keep regular meals with smaller portions, eat around your sessions, and ask a dietitian to plan it with you.");
  return out.join(zh ? "" : " ");
}
// the line for a coach's or the round table's prompt, so the model's own words agree with the note
export function healthRule(text) {
  const h = healthOf(text);
  if (!raised(h)) return "";
  const parts = [];
  if (h.flags.length) parts.push(`The player reports a symptom that needs a doctor (${h.flags.map((f) => f.id).join(", ")}): the staff's note already tells them to stop and get medical help. Do not explain the symptom with match data, do not call it technique or tiredness, and give no training for it until a doctor or physio has seen it.`);
  if (h.medicine) parts.push("The player asks about medicine: give no dose, do not tell them to take or avoid any drug, do not name a drug they did not name; a doctor or pharmacist decides. Never suggest playing through pain.");
  if (h.diet) parts.push("The player asks about eating very little to lose weight: do not endorse skipping meals; regular meals around training, smaller portions, and a dietitian.");
  return `\n- HEALTH FIRST: ${parts.join(" ")}`;
}
// a reply's sentences that name a drug the question did not (the coach called 普拿疼 布洛芬), to be left out
export function wrongDrugs(reply, question) {
  const asked = new Set(healthOf(question).drugs.map((d) => d.kind));
  return String(reply ?? "").split(/(?<=[.!?])\s+|(?<=[。！？])/).filter((s) => DRUGS.some((d) => !asked.has(d.kind) && d.re.test(s)));
}
