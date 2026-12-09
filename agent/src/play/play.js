// 約球: a player asks for a game ("週六晚上雙打 缺3個", "singles Thursday after 7, near Daan"), and their agent finds the
// people and agrees the game, all in code:
//   1. parse()   reads the request: format, how many players are missing, the days and the window, the area, the most
//                each pays, how long (no model)
//   2. likely()  ranks every club member by how likely they are to say yes: a free usual time in the window, singles or
//                doubles, the trip, the fee against their limit, the level gap, how readily they say yes
//   3. ask()     the most likely members' agents answer, each with the times that work for them or a short reason
//   4. settle()  intersects the times, picks the players (doubles: the teams that balance the ratings), finds a court
//                near everyone from our venues with a fee each within everyone's limit, and holds it for 30 minutes
//   5. the player confirms or says "not this week"; after the game they say who won, which feeds the skill rating
// Simulated members only (play/club.js): nobody real is ever messaged, and a "held" court lives in this file only
// (PLAY_FILE, data/play_games.json), never on a venue's booking system.
// After Serve's matchmaking (github.com/gino6178/serve-meta-hackathon, agent/src/match/likely.js, agent/src/club/
// pairing.js, MIT, the same author): the likelihood is a small logistic score here, not Serve's trained model.
import crypto from "node:crypto";
import path from "node:path";
import * as venue from "../venue.js";
import * as atomic from "../atomic.js";
import { MEMBERS, AREAS, areaIn, member, nameOf } from "./club.js";

const FILE = path.resolve(process.env.PLAY_FILE || "data/play_games.json");
// atomic.js (fsync, rename, a .bak): a damaged file is read from its backup, never silently started empty
let db = atomic.readJson(FILE, () => ({ games: [] }));
if (!Array.isArray(db?.games)) db = { games: [] };
// scrub: also drop the backup's copy (a deleted player's games must not survive in play_games.json.bak)
const save = (opts) => atomic.writeSync(FILE, JSON.stringify({ games: db.games.slice(-500) }, null, 1), opts);
export const HOLD_MIN = +(process.env.PLAY_HOLD_MIN || 30);

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const DAY_ZH = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"], DAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dow = (date) => new Date(`${date}T12:00`).getDay();
export const dayName = (date, zh) => (zh ? DAY_ZH : DAY_EN)[dow(date)];
const km = (a, b) => { const r = (x) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon); return 2 * 6371 * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2)); };
// a deterministic number in [0, 1) from strings: the same request asks the same members the same way
const rand = (...s) => parseInt(crypto.createHash("sha1").update(s.join("|")).digest("hex").slice(0, 8), 16) / 2 ** 32;

// ---- 1. the request --------------------------------------------------------------------------------------------
const NUM = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, one: 1, two: 2, three: 3 };
const num = (s) => (s == null ? null : /^\d+$/.test(s) ? +s : NUM[s.toLowerCase()] ?? null);
const WEEKDAY = [/(週|周|星期|禮拜)(日|天)|\bsun(day)?s?\b/i, /(週|周|星期|禮拜)一|\bmon(day)?s?\b/i, /(週|周|星期|禮拜)二|\btue(s|sday)?s?\b/i, /(週|周|星期|禮拜)三|\bwed(nesday)?s?\b/i,
  /(週|周|星期|禮拜)四|\bthu(rs|rsday)?s?\b/i, /(週|周|星期|禮拜)五|\bfri(day)?s?\b/i, /(週|周|星期|禮拜)六|\bsat(urday)?s?\b/i];
export function parse(text, now = new Date()) {
  const t = String(text || ""), low = t.toLowerCase();
  const days = [], add = (k) => { const d = new Date(now); d.setDate(d.getDate() + k); if (!days.includes(ymd(d))) days.push(ymd(d)); };
  WEEKDAY.forEach((re, d) => { if (re.test(t)) for (let k = 0; k < 7; k++) { const x = new Date(now); x.setDate(x.getDate() + k); if (x.getDay() === d) { add(k); break; } } });
  const named = days.length > 0 || /今天|今晚|明天|明晚|後天|週末|周末|tonight|today|tomorrow|weekend/i.test(t);
  if (/今天|今晚|tonight|today/i.test(t)) add(0);
  if (/明天|明晚|tomorrow/i.test(t)) add(1);
  if (/後天|day after tomorrow/i.test(t)) add(2);
  if (/週末|周末|weekend/i.test(t)) for (let k = 0; k < 7; k++) { const x = new Date(now); x.setDate(x.getDate() + k); if ([0, 6].includes(x.getDay())) add(k); }
  const noDay = !days.length && !/這週|本週|這禮拜|this week/i.test(t);
  if (!days.length && !noDay) [0, 1, 2, 3, 4, 5, 6].forEach(add);
  days.sort();
  let from = "18:00", to = "22:00", label = null;
  if (/早上|上午|morning/i.test(t)) [from, to, label] = ["08:00", "12:00", "morning"];
  else if (/中午|noon|lunch/i.test(t)) [from, to, label] = ["11:00", "14:00", "noon"];
  else if (/下午|afternoon/i.test(t)) [from, to, label] = ["13:00", "18:00", "afternoon"];
  else if (/晚上|今晚|明晚|evening|tonight|night|下班|after work/i.test(t)) label = "evening";
  // "after 7", "7點以後", "at 19:30", "7點"
  const am = /早上|上午|morning|\bam\b/i.test(t);
  const after = /(?:after|from|past)\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)?|(\d{1,2})(?::(\d\d))?\s*(?:點|pm|am)?\s*(?:以後|之後|後|過後|起|開始|or later)/i.exec(t);
  const at = /(?:\bat\s*)(\d{1,2})(?::(\d\d))?\s*(am|pm)?|(\d{1,2})[:：](\d\d)|(\d{1,2})\s*點(半)?/i.exec(t);
  const hour = (h, m, ap) => { let x = +h; if (ap?.toLowerCase() === "pm" && x < 12) x += 12; else if (!ap && !am && x >= 1 && x <= 10) x += 12; return Math.min(23, x) * 60 + (+m || 0); };
  if (after) { const s = hour(after[1] ?? after[4], after[2] ?? after[5], after[3]); from = hm(s); to = hm(Math.max(s + 120, Math.min(22 * 60, s + 180))); }
  else if (at) { const s = hour(at[1] ?? at[4] ?? at[6], at[2] ?? at[5] ?? (at[7] ? "30" : "0"), at[3]); from = hm(s); to = hm(Math.min(23 * 60, s + 150)); }
  const fmt = /雙打|双打|doubles?|2\s*v\s*2|二對二/i.test(t) ? "doubles" : /單打|单打|singles?|1\s*v\s*1|一對一/i.test(t) ? "singles" : null;
  const needM = /(?:缺|少|差|還要|還差|再找|找)\s*(\d|[一二兩三四五])\s*(?:個|人|位|咖)?|(?:need|looking for|missing|find)\s*(\d|one|two|three)\s*(?:more\s*)?(?:players?|people|partners?)?|(\d|one|two|three)\s*more\b/i.exec(t);
  let need = num(needM?.[1] ?? needM?.[2] ?? needM?.[3]);
  const needNamed = need != null;
  const format = fmt ?? (need && need >= 2 ? "doubles" : need === 1 ? "singles" : "doubles");
  need = format === "singles" ? 1 : Math.max(1, Math.min(3, need ?? 3));
  const fee = /(?:預算|最多|不超過|上限|budget|max(?:imum)?|under|below|up to)\s*(?:nt\$?|\$|新台幣)?\s*(\d{2,4})|(\d{2,4})\s*(?:元|塊)\s*(?:以內|以下|內)?/i.exec(t);
  const hoursM = /(\d(?:\.\d)?)\s*(?:個)?\s*(?:小時|hours?|hrs?|h\b)/i.exec(t);
  const hours = hoursM ? Math.min(3, Math.max(1, +hoursM[1])) : format === "singles" ? 1 : 2;
  const req = { sport: "badminton", format, need, days: days.slice(0, 7), from, to, part: label, area: areaIn(t), feeMax: fee ? +(fee[1] ?? fee[2]) : null, hours };
  // full: the player named a day, a part of the day or a time, singles or doubles, and how many are missing (singles:
  // one); the agent then asks around at once (Serve's one yes: only 確認 / 這週不要 is left), else the invite card asks
  req.full = !!(named && (label || after || at) && fmt && (needNamed || fmt === "singles"));
  // no day named (「幫我約球」): one concrete day, the one in the coming week the most members usually play in the window
  if (noDay) { req.days = [popularDay(req, now)]; req.picked = true; }
  return req;
}
export function popularDay(req, now = new Date()) {
  let best = null;
  for (let k = 0; k < 7; k++) {
    const d = new Date(now); d.setDate(d.getDate() + k);
    const n = MEMBERS.filter((m) => (m.format === "any" || m.format === req.format) && timesFor(m, { ...req, days: [ymd(d)] }, now.getTime()).length).length;
    if (!best || n > best.n) best = { n, date: ymd(d) };
  }
  return best.date;
}
// the request's time in words: "週六 18:00–22:00" / "Sat 18:00–22:00"
export function whenText(req, zh) {
  const ds = req.days.map((d) => dayName(d, zh));
  return `${ds.length > 3 ? (zh ? "這週" : "this week") : ds.join(zh ? "、" : "/")} ${req.from}–${req.to}`;
}

// ---- 2. who is likely to say yes ----------------------------------------------------------------------------------
// the starts (every 30 minutes) a member can make: in the request's window, inside one of their usual windows, for the
// whole game
export function timesFor(m, req, now = Date.now()) {
  const out = [], len = req.hours * 60, soon = new Date(now + 3600e3), today = ymd(new Date(now)), soonMin = soon.getHours() * 60 + soon.getMinutes();
  for (const date of req.days) for (const u of m.usual.filter((x) => x.d === dow(date))) {
    const a = Math.max(mins(req.from), mins(u.from)), z = Math.min(mins(req.to), mins(u.to));
    for (let s = Math.ceil(a / 30) * 30; s + len <= z; s += 30) if (date !== today || (ymd(soon) === today && s >= soonMin)) out.push({ date, start: hm(s) });
  }
  return out;
}
const centre = (req, host) => AREAS[req.area] ?? (host?.lat != null ? host : AREAS[host?.area] ?? AREAS.daan);
const sig = (x) => 1 / (1 + Math.exp(-x));
export function likely(m, req, host, now = Date.now()) {
  const times = timesFor(m, req, now), c = centre(req, host), trip = km(m, c);
  const players = req.need + 1, fee = Math.ceil((400 * req.hours) / (req.format === "singles" ? 2 : 4)); // a typical court
  const why = [];
  let x = Math.log(m.yes / (1 - m.yes));
  if (!times.length) { x -= 4; why.push("busy"); }
  if (m.format !== "any" && m.format !== req.format) { x -= 2.5; why.push("format"); }
  if (trip > 4) { x -= 0.25 * (trip - 4); if (trip > 9) why.push("far"); }
  if (fee > Math.min(m.feeMax, req.feeMax ?? Infinity)) { x -= 2; why.push("fee"); }
  const gap = Math.abs(m.mu - (host?.mu ?? 25));
  if (gap > 2.5) x -= 0.35 * (gap - 2.5);
  return { p: +sig(x).toFixed(3), times, trip: +trip.toFixed(1), why, players };
}
export function rank(req, host, exclude = [], now = Date.now()) {
  return MEMBERS.filter((m) => !exclude.includes(m.id)).map((m) => ({ m, ...likely(m, req, host, now) })).sort((a, b) => b.p - a.p);
}

// ---- 3. the members' agents answer --------------------------------------------------------------------------------
const REASON = { other: { zh: "其他時間才行", en: "another time" }, busy: { zh: "那段時間沒空", en: "busy then" }, format: { zh: "這次只想打", en: "only up for" }, fee: { zh: "場地費超過預算", en: "the fee is over my budget" }, far: { zh: "有點太遠", en: "a bit too far" }, no: { zh: "這次先不了", en: "not this time" } };
// "週六 18:30 或 19:30" / "Sat 18:30 or 19:30": the day once when both times are on it
const times2 = (offer, zh) => offer.map((x, i) => (i && x.date === offer[0].date ? x.start : `${dayName(x.date, zh)} ${x.start}`)).join(zh ? " 或 " : " or ");
// Two rounds, as Serve's matching does (one round, then a follow-up on the best time):
//   1. the members most likely to say yes are asked (only those free in the window: their agents know their calendars)
//   2. the start most of them can make is the target; members who can make it are asked next, most likely first,
//      until enough say yes. A target that cannot fill gives way to the next one.
// Each answer: yes (and the times they can make) or no with a reason. fit: they can make the chosen start.
const key = (x) => `${x.date} ${x.start}`;
export function ask(req, host, gameId, now = Date.now()) {
  const ranked = rank(req, host, [], now).filter((r) => r.times.length && r.p > 0.05);
  const asked = new Map();
  const answer = (r) => { if (!asked.has(r.m.id)) asked.set(r.m.id, { r, yes: rand(gameId, r.m.id) < r.p }); return asked.get(r.m.id); };
  ranked.slice(0, req.need + 3).forEach(answer);
  // the starts, by how many could make them (asked yeses first, then everyone free), the earliest first among equals
  const can = (r, k) => r.times.some((x) => key(x) === k);
  const yesAt = (k) => [...asked.values()].filter((a) => a.yes && can(a.r, k));
  const starts = [...new Set(ranked.flatMap((r) => r.times.map(key)))]
    .map((k) => ({ k, yes: yesAt(k).length, all: ranked.filter((r) => can(r, k)).length }))
    .sort((a, b) => b.yes - a.yes || b.all - a.all || a.k.localeCompare(b.k));
  const targets = [];
  for (const { k } of starts.slice(0, 6)) {
    for (const r of ranked) { if (yesAt(k).length >= req.need) break; if (can(r, k)) answer(r); }
    targets.push({ k, fit: yesAt(k) });
    if (targets.at(-1).fit.length >= req.need) break;
  }
  targets.sort((a, b) => b.fit.length - a.fit.length);
  return { asked: [...asked.values()], targets };
}
// the talk lines once a start is chosen: ✓ only for who can make it; a yes who cannot says when they could
function lines(asked, chosen) {
  return asked.map(({ r: { m, p, times, why }, yes }) => {
    const fit = yes && chosen && times.some((x) => key(x) === chosen);
    const alt = yes && !fit ? times.slice(0, 2) : [];
    const at = chosen ? { date: chosen.split(" ")[0], start: chosen.split(" ")[1] } : null;
    const reason = yes ? (fit ? null : "other") : why[0] ?? "no";
    const fmt = m.format === "singles" ? ["單打", "singles"] : ["雙打", "doubles"];
    // each language's line with that language's name (club.js nameOf: 小明 in zh, Ming in en)
    const zn = nameOf(m, "zh-TW");
    const line = fit ? { zh: `${zn} ${dayName(at.date, true)} ${at.start} 可以 ✓`, en: `${m.name}: ${dayName(at.date)} ${at.start} works ✓` }
      : yes ? { zh: `${zn} ${times2(alt, true)} 才可以`, en: `${m.name}: only ${times2(alt, false)}` }
      : { zh: `${zn}：${reason === "format" ? `${REASON.format.zh}${fmt[0]}` : REASON[reason].zh} ✗`, en: `${m.name}: ${reason === "format" ? `${REASON.format.en} ${fmt[1]}` : REASON[reason].en} ✗` };
    return { id: m.id, name: m.name, zh: zn, mu: m.mu, sigma: m.sigma, p, yes: !!fit, available: yes, times: fit ? [at] : alt, reason, line };
  });
}

// ---- 4. settle: the time, the players, the teams, the court, the fee ------------------------------------------------
// doubles: the split of four players whose rating sums are closest (Serve's pairing: a fair game)
export function teams(players) {
  if (players.length !== 4) return [players.map((_, i) => i)];
  const s = (ix) => ix.reduce((a, i) => a + players[i].mu, 0);
  return [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]].map((t) => ({ t, gap: Math.abs(s(t[0]) - s(t[1])) })).sort((a, b) => a.gap - b.gap)[0].t;
}
const live = (g) => g.status === "confirmed" || (g.status === "held" && g.holdUntil > Date.now());
// Demo guests play in a sandbox: each guest's holds and games count only in that guest's own view of the courts, so
// every guest starts from the same clean availability (many judges trying the demo at once do not use the courts up
// for each other), and the simulated members may be in many guests' games at once (each guest has their own simulated
// club). Signed-in accounts share one inventory, as real players would; a guest's games never take an account's courts.
export const sandboxed = (key) => String(key ?? "").startsWith("guest:");
const takenBy = (vid, date, start, end, key) => db.games.filter((g) => live(g) && g.venueId === vid && g.date === date && mins(g.start) < mins(end) && mins(start) < mins(g.end)
  && (sandboxed(key) ? g.host === key : !sandboxed(g.host))).map((g) => g.court);
// a guest's games are kept a day (GUEST_GAME_HOURS), then dropped
const GUEST_MS = +(process.env.GUEST_GAME_HOURS || 24) * 3600e3;
let swept = 0;
export function sweep(now = Date.now()) {
  swept = now;
  const n = db.games.length;
  db.games = db.games.filter((g) => !(sandboxed(g.host) && now - (g.at ?? 0) > GUEST_MS));
  if (db.games.length !== n) save();
  return n - db.games.length;
}
sweep();
export function court({ date, start, hours, players, feeMax, area, within = Infinity, key = null }) {
  const end = hm(mins(start) + hours * 60), c = area;
  for (const v of [...venue.venues()].filter((v) => km(v, c) <= within).sort((a, b) => km(a, c) - km(b, c))) {
    const cost = v.price * hours, each = Math.ceil(cost / players);
    if (each > feeMax) continue;
    const free = venue.freeCourts(v.id, date, start, hours).filter((n) => !takenBy(v.id, date, start, end, key).includes(n));
    if (free.length) return { venueId: v.id, venue: v.name, local: v.local, court: free[0], cost, feeEach: each, end, km: +km(v, c).toFixed(1) };
  }
  return null;
}
// host: { key, name, mu, area, lat, lon, feeMax? }; returns the game, held, or { failed, ... } with what was missing
export function request(host, req, now = Date.now()) {
  if (now - swept > 600e3) sweep(now);
  const id = "g" + crypto.randomBytes(4).toString("hex");
  const { asked, targets } = ask(req, host, id, now);
  const base = { id, host: host.key, hostName: host.name, req, at: now };
  const area = centre(req, host);
  const friends = Array.from({ length: Math.max(0, (req.format === "singles" ? 2 : 4) - 1 - req.need) }, (_, k) => ({ id: `${host.key}:friend${k + 1}`, name: "+1", mu: host.mu ?? 25, sigma: host.sigma ?? 25 / 3, friend: true, provisional: true }));
  // the best start that fills, with a court; the host brings whoever is not missing ("need 2 more": the host and a friend)
  let tried = null;
  for (const t of targets.filter((x) => x.fit.length >= req.need)) {
    const [date, start] = t.k.split(" ");
    const chosen = t.fit.sort((a, b) => b.r.p - a.r.p).slice(0, req.need).map((a) => a.r.m);
    // provisional: a rating with few games behind it (skill.js: under 5 games or sigma over 6); the app shows 「新」 for it
    const ppl = [{ id: host.key, name: host.name, mu: host.mu ?? 25, sigma: host.sigma ?? 25 / 3, host: true, provisional: host.provisional ?? true }, ...friends,
      ...chosen.map((m) => ({ id: m.id, name: m.name, zh: nameOf(m, "zh-TW"), mu: m.mu, sigma: m.sigma, provisional: m.sigma > 6 }))];
    const feeMax = Math.min(req.feeMax ?? Infinity, ...chosen.map((m) => m.feeMax));
    let hours = req.hours, c = null, at = t.k;
    // the chosen start first; when every court near is taken then, another start all of them can make, the nearest first
    const shared = chosen.reduce((ks, m) => ks.filter((k) => asked.find((a) => a.r.m.id === m.id).r.times.some((x) => key(x) === k)), [t.k, ...new Set(t.fit[0].r.times.map(key))])
      .filter((k, i, a) => a.indexOf(k) === i).sort((x, y) => (x === t.k ? -1 : y === t.k ? 1 : Math.abs(mins(x.slice(11)) - mins(start)) - Math.abs(mins(y.slice(11)) - mins(start)) + (x.slice(0, 10) === date ? 0 : 1e4) - (y.slice(0, 10) === date ? 0 : 1e4)));
    // the full game near at any shared start before a shorter one, and a shorter one near before a far court
    find: for (const [h, within] of [[req.hours, 6], [1, 6], [req.hours, 15], [1, 15]]) for (const k of shared) if (h <= req.hours && (c = court({ date: k.slice(0, 10), start: k.slice(11), hours: h, players: ppl.length, feeMax, area, within, key: host.key }))) { hours = h; at = k; break find; }
    tried ??= { date, start, players: ppl, feeMax, k: t.k };
    if (!c) continue;
    const [day, from] = at.split(" ");
    const order = teams(ppl).flat();
    const g = { ...base, answers: lines(asked, at), status: "held", date: day, start: from, end: c.end, hours, venueId: c.venueId, venue: c.venue, local: c.local, court: c.court, cost: c.cost, feeEach: c.feeEach,
      players: order.map((i) => ppl[i]), teams: req.format === "doubles" && ppl.length === 4 ? [[0, 1], [2, 3]] : null, holdUntil: now + HOLD_MIN * 60000 };
    db.games.push(g); save(); return g;
  }
  const g = tried ? { ...base, answers: lines(asked, tried.k), status: "nocourt", date: tried.date, start: tried.start, players: tried.players, feeMax: tried.feeMax }
    : { ...base, answers: lines(asked, targets[0]?.k ?? null), status: "short", found: targets[0]?.fit.length ?? 0, ...(targets[0] ? { date: targets[0].k.split(" ")[0], start: targets[0].k.split(" ")[1] } : {}) };
  db.games.push(g); save(); return g;
}

// ---- 5. after the agents agreed --------------------------------------------------------------------------------------
export const get = (id) => { const g = db.games.find((x) => x.id === id); if (g && g.status === "held" && g.holdUntil <= Date.now()) { g.status = "expired"; save(); } return g ?? null; };
export const mine = (key) => db.games.filter((g) => g.host === key).map((g) => get(g.id)).reverse();
export function confirm(id, key) {
  const g = get(id);
  if (!g || g.host !== key) return [404, { error: "No such game." }];
  if (g.status !== "held") return [409, { error: g.status === "expired" ? "The hold ran out." : `The game is ${g.status}.`, game: g }];
  g.status = "confirmed"; g.confirmedAt = Date.now(); save(); return [200, { game: g }];
}
export function decline(id, key) {
  const g = get(id);
  if (!g || g.host !== key) return [404, { error: "No such game." }];
  if (!["held", "short", "nocourt", "confirmed"].includes(g.status)) return [409, { error: `The game is ${g.status}.`, game: g }];
  g.status = "declined"; save(); return [200, { game: g }];
}
// who played with and against the host, by name, for the skill rating's result
export function sides(g) {
  const hostIx = g.players.findIndex((p) => p.host);
  if (g.teams) { const mineT = g.teams.find((t) => t.includes(hostIx)), other = g.teams.find((t) => t !== mineT); return { partner: g.players[mineT.find((i) => i !== hostIx)]?.name ?? null, opponents: other.map((i) => g.players[i].name) }; }
  return { partner: null, opponents: g.players.filter((p) => !p.host).map((p) => p.name) };
}
export function played(id, key, result) {
  const g = get(id);
  if (!g || g.host !== key) return [404, { error: "No such game." }];
  if (g.status !== "confirmed") return [409, { error: "Only a confirmed game gets a result.", game: g }];
  g.status = "played"; g.result = { won: !!result.won, score: result.score ?? null, at: Date.now() }; save();
  return [200, { game: g }];
}
// a game removed outright (a demo guest's seeded games, when the demo starts again)
export const drop = (id, key) => { const n = db.games.length; db.games = db.games.filter((g) => !(g.id === id && g.host === key)); if (db.games.length !== n) save(); };
// marks a game (seeded: made for a demo guest when it started)
export const mark = (id, fields) => { const g = db.games.find((x) => x.id === id); if (g) { Object.assign(g, fields); save(); } return g ?? null; };
export const forget = (key) => { db.games = db.games.filter((g) => g.host !== key); save({ scrub: true }); };
