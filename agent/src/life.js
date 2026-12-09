// The 24-hour coach on Telegram: what is in the player's kitchen, their schedule and their training log. Free text
// is read by the local model into a small JSON action ("I have club training Wed 19:00-21:00" -> an event); the
// coaches then see the pantry, the week and the recent sessions in every reply, and the gateway sends reminders
// before a session and a check-in in the evening.
import { chat } from "./llm.js";
import * as store from "./store.js";
import * as rag from "./rag.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const at = (e) => new Date(`${e.date}T${e.start || "00:00"}`);
const json = (t) => { try { return JSON.parse((t.match(/\{[\s\S]*\}/) || ["{}"])[0]); } catch { return {}; } };

// the next 8 days with their dates, so the model can resolve "Wednesday" or "tomorrow" without arithmetic
const calendar = (now = new Date()) => Array.from({ length: 8 }, (_, k) => { const d = new Date(now); d.setDate(d.getDate() + k); return `${k === 0 ? "today" : k === 1 ? "tomorrow" : DAYS[d.getDay()]} = ${DAYS[d.getDay()]} ${ymd(d)}`; }).join("; ");

const PROMPT = (now) => `You file messages from a badminton player for their coaching staff. Now: ${DAYS[now.getDay()]} ${ymd(now)} ${hm(now)}. Dates: ${calendar(now)}.
Return one JSON object only, no prose: "intent" first, then only the field that intent uses, nothing else:
{"intent": "pantry", "items": ["food the player says they have at home, short English names"]}
{"intent": "event", "events": [{"date": "YYYY-MM-DD", "start": "HH:MM", "end": "HH:MM or empty", "title": "short", "kind": "training" | "match" | "exam" | "travel" | "other"}]}
{"intent": "log", "log": {"date": "YYYY-MM-DD", "minutes": number or 0, "what": "what they trained", "pain": "any pain or soreness they mention, or empty"}}
{"intent": "play"}
{"intent": "chat"}
pantry =they list food they have or bought. event = a plan in their calendar (training, match, exam, trip, meeting). log = a training session they already did. play = they want to arrange a game with friends or ask you to find or book a court. chat = anything else, including questions about food, training or how to play.
Examples: "club training Wednesday 19:00-21:00" -> event; "週三 19:00 球隊練習" -> event; "exam on Friday" -> event; "did 1 hour of smash practice" -> log; "bought eggs and milk" -> pantry; "週六晚上想約 Amy 打雙打 幫我找場地" -> play; "doubles with Amy and Ben on Saturday, find us a court" -> play; "what should I eat tonight?" -> chat; "should I play doubles tonight with my sore knee?" -> chat.
Use 24-hour times.`;

// cues a 4B model sometimes misses: a day or time with a session word is a calendar entry; past tense with a
// duration is a finished session. When a cue fires, a second, narrower prompt extracts just that.
const WHEN = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|tomorrow|tonight|next week|\b\d{1,2}(:\d\d)?\s*(am|pm)\b|\b\d{1,2}:\d\d\b|明天|今晚|後天|下週|星期|週[一二三四五六日]|禮拜|\d+點/i;
const SESSION = /training|practice|session|match|tournament|game|exam|test|trip|flight|travel|class|gym|訓練|練球|比賽|考試|出國|旅行|課/i;
const FOOD = /\b(bought|buy|got|have|groceries|fridge|kitchen)\b|買了|冰箱|家裡有/i;
const PAST = /\b(did|done|finished|trained|played|completed|ran|had)\b|just (did|finished|trained)|練了|做了|打了|剛練|今天練/i;
const DURATION = /\d+\s*(min|minute|hour|hr|h\b)|分鐘|小時/i;
const HURT = /\b(sore|pain|hurt|injur\w*|strain|sprain|tight)\b|痛|痠|酸|傷|拉傷|扭|緊/i;
const minutesIn = (t) => { const m = t.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h\b|小時)/i); if (m) return Math.round(+m[1] * 60); const n = t.match(/(\d+)\s*(min|minutes?|分鐘)/i); return n ? +n[1] : 0; };

// "I want to play" is its own intent: the booking agent finds a court and gets the friends together.
// COURT: the player asks for a court; that is a game request even when phrased as a question ("有場地嗎？").
// PLAY: wanting a game with someone; a question about playing ("晚上還能打雙打嗎") stays a question for the coaches.
const COURT = /找(個)?(場地|球場|場)|訂(場|球場)|租(場|球場)|場地(幫我|幫忙|麻煩)?(找|揾|搵|訂|租)|有(沒有)?(場地|球場)|\b(book|find|get|reserve)\b.{0,12}\bcourts?\b/i;
const PLAY = /\b(want|wanna|like|let'?s|can we|could we|find|book|up for)\b.{0,40}\b(play|hit|game|court|badminton|doubles|singles)\b|\bbook (a )?court\b|\b(doubles|singles|play|game)\s+with\s+[A-Z]|約球|打球|訂場|找人打|想運動|想打|揪|(想|要)(約|跟|和|同|找).{0,16}打(雙打|單打|球|羽球)|約.{0,12}打(雙打|單打|球|羽球)/i;
// a calendar entry for a session the player already has ("週三 19:00 球隊練習") is never a game request
const GAMEWORD = /場地|球場|court|doubles|singles|雙打|單打|打球|約球|約.{0,12}打/i;
export const playCue = (text) => (COURT.test(text) ? "court" : PLAY.test(text) && !PAST.test(text) ? "play" : null);
export async function readPlay(text, now = new Date()) {
  const r = await chat([{ role: "system", content: `A badminton player wants to play. Now: ${DAYS[now.getDay()]} ${ymd(now)} ${hm(now)}. Dates: ${calendar(now)}.
Return one JSON object only: {"days": ["YYYY-MM-DD", ...], "from": "HH:MM", "to": "HH:MM", "hours": number, "format": "singles" | "doubles", "friends": ["first names the player mentions"]}.
days: the dates they could play; "weekend" means Saturday and Sunday; no day mentioned means the next three days.
from/to: the window they could start and finish; evening 18:00-22:00, morning 08:00-12:00, afternoon 13:00-18:00; "at 7pm" means from 19:00 to 22:00; nothing said means 18:00-22:00.
hours: how long to play, 2 if not said. format: doubles if they say doubles or name two or more friends, else singles.` }, { role: "user", content: text }], { maxTokens: 160, temperature: 0, purpose: "read the play request" });
  const j = json(r.text);
  const days = (j.days || []).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d) && d >= ymd(now));
  const next3 = [0, 1, 2].map((k) => { const d = new Date(now); d.setDate(d.getDate() + k); return ymd(d); });
  const t = (x, f) => (/^\d\d:\d\d$/.test(x || "") ? x : f);
  const friends = (j.friends || []).filter((x) => typeof x === "string" && x.trim() && !/^(me|i|myself)$/i.test(x)).map((x) => x.trim());
  // time-of-day words and the length are read by rule; the model fills in the rest
  const WIN = [[/morning|早上|上午/i, "08:00", "12:00"], [/afternoon|下午/i, "13:00", "18:00"], [/evening|tonight|night|after work|晚上|今晚|下班/i, "18:00", "22:00"]];
  const win = WIN.find(([re]) => re.test(text)), at = /\bat\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)?|(\d{1,2})\s*點/i.exec(text);
  let from = t(j.from, "18:00"), to = t(j.to, "22:00");
  if (win && !at) [, from, to] = win;
  const len = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h\b|小時)/i.exec(text);
  // one weekday named ("週六晚上"): its nearest date, today included, as for calendar entries. On a Saturday the
  // model tends to say next Saturday, past the 7 days the booking site shows.
  const named = WEEKDAY.map((re, d) => (re.test(text) ? d : -1)).filter((d) => d >= 0);
  if (named.length === 1 && !/next week|下週|下周|下禮拜/i.test(text)) {
    for (let k = 0; k < 7; k++) { const d = new Date(now); d.setDate(d.getDate() + k); if (d.getDay() === named[0]) { days.splice(0, days.length, ymd(d)); break; } }
  }
  return { days: days.length ? days : next3, from, to, hours: len ? Math.min(4, Math.max(1, Math.round(+len[1]))) : 2,
    format: j.format === "doubles" || friends.length >= 2 ? "doubles" : "singles", friends };
}

const CHAT_STOP = ['"chat",', '"chat" ,'];
export async function read(text, now = new Date()) {
  const asks = /\?|？|嗎|how|what/i.test(text);
  const cue = playCue(text);
  // a court request always goes to the booking agent; wanting a game does unless it is a question about playing
  if (cue === "court" || (cue === "play" && !(asks && !/想|要|want|wanna|let'?s|can we|could we/i.test(text)))) return { intent: "play", play: await readPlay(text, now), items: [], events: [], log: {} };
  // most messages are questions ("chat"), which need nothing but the intent: generation stops right after it
  const r = await chat([{ role: "system", content: PROMPT(now) }, { role: "user", content: text }], { maxTokens: 220, temperature: 0, purpose: "understand the message", stop: CHAT_STOP });
  const j = r.stopped && CHAT_STOP.includes(r.stopped) ? { intent: "chat" } : json(r.text);
  // the model may also say "play"; only taken when the message names a game or a court, so a training session
  // the player already has stays a calendar entry
  if (j.intent === "play" && GAMEWORD.test(text) && !PAST.test(text) && !asks) return { intent: "play", play: await readPlay(text, now), items: [], events: [], log: {} };
  const out = { intent: ["pantry", "event", "log", "chat"].includes(j.intent) ? j.intent : "chat", items: (j.items || []).filter((x) => typeof x === "string" && x.trim()),
    events: (j.events || []).filter((e) => /^\d{4}-\d\d-\d\d$/.test(e?.date || "")), log: j.log || {} };
  const question = /\?|？|嗎|什麼|怎麼|how|what|should|can i/i.test(text);
  if (out.intent === "chat" && !question && PAST.test(text) && DURATION.test(text)) out.intent = "log";
  else if (out.intent === "chat" && !question && FOOD.test(text) && !SESSION.test(text)) out.intent = "pantry";
  else if (out.intent === "chat" && !question && WHEN.test(text) && SESSION.test(text)) out.intent = "event";
  if (out.intent === "pantry" && !out.items.length) out.items = await extractFood(text);
  if (out.intent === "pantry" && !out.items.length) out.intent = "chat";
  if (out.intent === "event" && !out.events.length) out.events = await extractEvents(text, now);
  if (out.intent === "event" && !out.events.length) out.intent = "chat";
  if (out.intent === "event") out.events = out.events.map((e) => onNamedDay(e, text, now));
  if (out.intent === "log" && !(out.log.minutes > 0)) out.log = { ...out.log, minutes: minutesIn(text) };
  // a session filed by the rules above comes without the model's log fields: take the pain from the text itself
  if (out.intent === "log" && !out.log.pain) { const p = text.split(/(?<=[.!?。！？，,])\s*/).find((x) => HURT.test(x)); if (p) out.log = { ...out.log, pain: p.trim().replace(/[.。，,]$/, "").slice(0, 80) }; }
  return out;
}

// a weekday the player names wins over the model's date arithmetic: "club training on Wednesday" filed on a
// Monday is moved to the next Wednesday (only when the message names exactly one weekday). Named on that very day,
// it is today while its time is still ahead, and next week's once the time has passed.
const WEEKDAY = [/\bsun(day)?\b|(週|星期|禮拜)[日天]/i, /\bmon(day)?\b|(週|星期|禮拜)一/i, /\btue(s|sday)?\b|(週|星期|禮拜)二/i, /\bwed(nesday)?\b|(週|星期|禮拜)三/i,
  /\bthu(rs|rsday)?\b|(週|星期|禮拜)四/i, /\bfri(day)?\b|(週|星期|禮拜)五/i, /\bsat(urday)?\b|(週|星期|禮拜)六/i];
export function onNamedDay(e, text, now = new Date()) {
  const named = WEEKDAY.map((re, d) => (re.test(text) ? d : -1)).filter((d) => d >= 0);
  if (named.length !== 1 || /next week|下週|下周|下禮拜/i.test(text)) return e;
  const gone = (date) => date === ymd(now) && e.start && e.start <= hm(now); // today, at a time already past
  // an explicit date in the message ("Wednesday 12/23", 「12月23日週三」) keeps the model's pick on that weekday;
  // otherwise the nearest such day wins, so a model that skips ahead to next week's Wednesday on a Wednesday is undone
  const dated = /\b\d{1,2}[/.-]\d{1,2}\b|\d{1,2}\s*[月日號号]/.test(text);
  if (dated && new Date(`${e.date}T12:00`).getDay() === named[0] && e.date >= ymd(now) && !gone(e.date)) return e;
  for (let k = 0; k <= 7; k++) { const d = new Date(now); d.setDate(d.getDate() + k); if (d.getDay() === named[0] && !gone(ymd(d))) return { ...e, date: ymd(d) }; }
  return e;
}

async function extractFood(text) {
  const r = await chat([{ role: "system", content: "List the foods in the message as a JSON array of short English names, e.g. [\"chicken breast\", \"broccoli\"]. JSON only." }, { role: "user", content: text }], { maxTokens: 120, temperature: 0, purpose: "list the foods" });
  try { return (JSON.parse((r.text.match(/\[[\s\S]*\]/) || ["[]"])[0]) || []).filter((x) => typeof x === "string" && x.trim()); } catch { return []; }
}

async function extractEvents(text, now) {
  const r = await chat([{ role: "system", content: `Now: ${DAYS[now.getDay()]} ${ymd(now)} ${hm(now)}. Dates: ${calendar(now)}.
List the calendar entries in the message as a JSON array only: [{"date": "YYYY-MM-DD", "start": "HH:MM", "end": "HH:MM or empty", "title": "short", "kind": "training" | "match" | "exam" | "travel" | "other"}]. Use 24-hour times; "7pm" is "19:00". A weekday means its next date in the list.` },
    { role: "user", content: text }], { maxTokens: 200, temperature: 0, purpose: "read the calendar entries" });
  try { return (JSON.parse((r.text.match(/\[[\s\S]*\]/) || ["[]"])[0]) || []).filter((e) => /^\d{4}-\d\d-\d\d$/.test(e?.date || "")); } catch { return []; }
}

// --- pantry --------------------------------------------------------------------------------------------------------
export function addPantry(id, items) {
  const p = store.get(id), have = new Set(p.pantry.map((x) => x.item.toLowerCase()));
  const fresh = items.map((x) => x.trim().toLowerCase()).filter((x) => x && !have.has(x));
  store.update(id, (q) => { q.pantry.push(...fresh.map((item) => ({ item, at: Date.now() }))); q.pantry = q.pantry.slice(-60); });
  return fresh;
}
export const removePantry = (id, items) => store.update(id, (q) => { const out = new Set(items.map((x) => x.trim().toLowerCase())); q.pantry = q.pantry.filter((x) => !out.has(x.item)); });
export const clearPantry = (id) => store.update(id, (q) => { q.pantry = []; });

// --- schedule ------------------------------------------------------------------------------------------------------
export function addEvents(id, events) {
  const clean = events.map((e) => ({ id: Math.random().toString(36).slice(2, 8), date: e.date, start: /^\d\d:\d\d$/.test(e.start) ? e.start : "", end: /^\d\d:\d\d$/.test(e.end) ? e.end : "",
    title: String(e.title || e.kind || "event").slice(0, 60), kind: ["training", "match", "exam", "travel"].includes(e.kind) ? e.kind : "other", at: Date.now() }));
  store.update(id, (q) => { q.events.push(...clean); q.events.sort((a, b) => at(a) - at(b)); q.events = q.events.filter((e) => at(e) > Date.now() - 14 * 864e5).slice(-80); });
  return clean;
}
export const upcoming = (p, days = 7, now = new Date()) => p.events.filter((e) => { const t = at(e); return t >= new Date(ymd(now) + "T00:00") && t < new Date(now.getTime() + days * 864e5); });
export const today = (p, now = new Date()) => p.events.filter((e) => e.date === ymd(now));

// --- training log --------------------------------------------------------------------------------------------------
export function addLog(id, log, text, now = new Date()) {
  const entry = { date: /^\d{4}-\d\d-\d\d$/.test(log.date || "") ? log.date : ymd(now), minutes: Math.max(0, Math.round(+log.minutes || 0)), what: String(log.what || text).slice(0, 120), pain: /^(no|none|fine|ok|nothing|n\/a|無|沒有)?\.?$/i.test(String(log.pain || "").trim()) || /\bno pain\b|felt fine/i.test(String(log.pain)) ? "" : String(log.pain).slice(0, 80), text, at: Date.now() };
  store.update(id, (q) => { q.logs.push(entry); q.logs = q.logs.slice(-120); });
  return entry;
}
export function week(p, now = new Date()) {
  const from = new Date(now); from.setDate(from.getDate() - 6);
  const logs = p.logs.filter((l) => l.date >= ymd(from));
  return { logs, sessions: logs.length, minutes: logs.reduce((s, l) => s + l.minutes, 0), pain: logs.filter((l) => l.pain) };
}

// --- text for the coaches' prompt and for Telegram -----------------------------------------------------------------
const evText = (e) => `${DAYS[at(e).getDay()]} ${e.date}${e.start ? ` ${e.start}${e.end ? `-${e.end}` : ""}` : ""} ${e.title} (${e.kind})`;
export function context(p, now = new Date()) {
  if (!p) return "";
  const w = week(p, now), up = upcoming(p, 7, now);
  return `TODAY: ${DAYS[now.getDay()]} ${ymd(now)} ${hm(now)}
THE PLAYER'S WEEK (their calendar):
${up.map((e) => `- ${evText(e)}`).join("\n") || "- (nothing entered)"}
TRAINING THEY LOGGED IN THE LAST 7 DAYS:
${w.logs.map((l) => `- ${l.date}: ${l.what}${l.minutes ? `, ${l.minutes} min` : ""}${l.pain ? `, pain: ${l.pain}` : ""}`).join("\n") || "- (nothing logged)"}
FOOD THEY HAVE AT HOME (what each mostly supplies, from the Taiwan FDA food composition data):
${p.pantry.map((x) => foodNote(x.item)).join(", ") || "(not told yet)"}`;
}
// a pantry item with what it mostly supplies ("eggs (protein-rich)"), looked up in the food records of the document
// corpus (rag.js); no numbers, so the meal advice picks foods by their role and gives portions as palms and fists
export function foodNote(item) {
  const r = rag.foodLookup(item);
  return r && ["protein", "carbs", "fat"].includes(r.tag) ? `${item} (${rag.tagName(r.tag)})` : item;
}
export const pantryText = (p) => (p.pantry.length ? `In your kitchen (${p.pantry.length}): ${p.pantry.map((x) => x.item).join(", ")}.\nAdd with /pantry eggs, rice · remove with /pantry -eggs · /pantry clear` : "Your kitchen list is empty. Send /pantry eggs, tofu, rice (or just tell me what you bought) and I'll plan meals around training with it.");
export function weekText(p, plan, now = new Date()) {
  const up = upcoming(p, 7, now), w = week(p, now);
  const planToday = plan?.days?.find((d) => d.d === DAYS[now.getDay()]);
  return [`This week`,
    up.length ? up.map((e) => `• ${evText(e)}`).join("\n") : "• Nothing in your calendar. Tell me your sessions, matches and exams, e.g. \"club training Wed 19:00-21:00\".",
    planToday ? `\nToday's plan: ${planToday.blocks.length ? planToday.blocks.map(([, min, t]) => `${t} (${min} min)`).join("; ") : "rest"}` : "",
    `\nLogged in the last 7 days: ${w.sessions} session${w.sessions === 1 ? "" : "s"}${w.minutes ? `, ${w.minutes} min` : ""}${w.pain.length ? ` · pain noted: ${w.pain.map((l) => l.pain).join("; ")}` : ""}`].join("\n");
}
export { evText };
