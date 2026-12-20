// The chat-first agent: one conversation that reaches everything the app does (the last match, its numbers, a rally in
// 3D, a new video, the week's plan, the coaches, a court, the highlights, the rating) and 約球, finding people for a
// game, as in Serve (github.com/gino6178/serve-meta-hackathon, MIT, the same author: one chat with cards over the whole
// app). A message is routed in code (router.js); the answer is a short line in the player's language and cards
// (cards.js, docs/agent_api.md). The thread is kept per account, or per guest (an sc_guest cookie), in AGENT_FILE.
//   GET  /api/agent/thread                         -> { thread: { id, messages } }
//   POST /api/agent/message { text, lang, context? } -> { reply: { text, cards, do, job? }, thread }
//        context: { route, m, i, r, p } the page the request was typed on, so 「這一球」 / 「這場」 / 「下一個回合」 resolve
//   POST /api/agent/action { cardId, action, data } -> { reply: { text, cards }, thread }
//   POST /api/agent/thread/clear                   -> { thread } (a demo guest is seeded again on its next home call)
//   POST /api/agent/home { player, matches, lang } -> a demo guest's home (seeded once per guest cookie, see seed())
//   GET  /api/agent/home                           -> the same, without seeding
//   GET  /api/agent/jobs                           -> { jobs, running } (a job outlives a page change; poll it)
// A reply may also carry `do` (what the web app does: go to a page with its parameters, open a tool, switch the
// language, filter a list, start the tour) and `job` (a task with visible steps that stops to ask: ops.js).
//   GET  /api/play/club | /api/play/games | /api/play/game/<id>
//   POST /api/play/request { text } | /api/play/game/<id>/confirm | decline | result { won, score }
// 約球 is with the demo club's simulated members only (play/club.js); a court is held in our own store (play/play.js),
// never booked on a venue's site.
import crypto from "node:crypto";
import path from "node:path";
import * as accounts from "../accounts.js";
import * as store from "../store.js";
import * as skill from "../skill.js";
import * as venue from "../venue.js";
import * as play from "../play/play.js";
import { MEMBERS, AREAS, publicMember, named } from "../play/club.js";
import * as router from "./router.js";
import * as C from "./cards.js";
import * as weekplan from "./weekplan.js";
import * as O from "./ops.js";
import * as shield from "../safety/shield.js";
import { isBusy } from "../llm.js";
import * as atomic from "../atomic.js";

const FILE = path.resolve(process.env.AGENT_FILE || "data/agent_threads.json");
// (atomic.js: a damaged file falls back to its .bak, loudly, instead of starting every conversation over)
let db = atomic.readJson(FILE, () => ({ threads: {} }));
db.threads ??= {};
// at most AGENT_MAX_GUESTS (5000) guests' threads are kept, the oldest dropped first; an account's thread (u:) is
// never dropped, so made-up guests can never push a real player's conversation out
const MAX_GUESTS = () => +(process.env.AGENT_MAX_GUESTS || 5000);
const save = (opts) => {
  const guests = Object.keys(db.threads).filter((k) => !k.startsWith("u:"));
  if (guests.length > MAX_GUESTS()) for (const k of guests.sort((a, b) => db.threads[a].at - db.threads[b].at).slice(0, guests.length - MAX_GUESTS())) delete db.threads[k];
  atomic.writeSync(FILE, JSON.stringify(db), opts);
};
const MAX_MSG = 80, SHOW = 50;
const GUEST = "sc_guest";

// ---- who is talking ------------------------------------------------------------------------------------------------
const cookieOf = (req, k) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([x]) => x === k)?.[1];
// { key, me (what skill.js reads), matches, name, signedIn, setCookie?, blank? }
// A guest is the id in an sc_guest cookie this server signed (safety/shield.js signGuest), so the rate limits and the
// threads count only guests the server made. A cookie from before the signature (the id alone) is kept only when
// that guest has a thread or a game here, and is signed now; any other cookie gets a new guest.
export function who(req) {
  const u = accounts.userOf(req);
  if (u) return { key: `u:${u.id}`, me: u, matches: accounts.matchesOf(u), name: store.get(u.player)?.name ?? u.username, player: u.player, signedIn: true, side: store.get(u.player)?.athlete ?? null };
  const c = shield.guestOf(cookieOf(req, GUEST));
  let g = c && (c.signed || db.threads[`guest:${c.id}`] || play.mine(`guest:${c.id}`).length) ? c.id : null, set = null;
  if (!c?.signed) {
    g ??= shield.newGuestId();
    set = `${GUEST}=${shield.signGuest(g)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 86400}${req.headers["x-forwarded-proto"] === "https" || req.socket?.encrypted ? "; Secure" : ""}`;
  }
  const key = `guest:${g}`, t = db.threads[key] ?? blank(key);
  // a demo guest plays as the sample player they picked: its matches are theirs (rated, shown), as for an account
  return { key, me: { player: key, results: t.results }, matches: t.player?.matches ?? [], name: null, signedIn: false, setCookie: set, side: t.side ?? t.player?.matches?.[0]?.side ?? null,
    ...(db.threads[key] ? {} : { blank: t }) };
}
// A thread is made on the first write only (a message, a card's action, a demo seed, a side picked): reading
// (GET /api/agent/thread, /jobs, /home) never makes one, so a visit that only looks leaves nothing behind. Its id
// comes from its key, so a thread read before it exists has the id it will have.
const blank = (key) => ({ id: "t" + crypto.createHash("sha1").update(key).digest("hex").slice(0, 10), messages: [], state: {}, results: [], plan: null, at: Date.now() });
export function thread(key, fresh = null) {
  const t = (db.threads[key] ??= fresh ?? blank(key));
  t.state ??= {}; t.results ??= [];
  return t;
}
// the thread to read: the stored one, or this request's blank one (not kept)
const peek = (ctx) => db.threads[ctx.key] ?? (ctx.blank ??= blank(ctx.key));
// the thread to write to, kept from now on (this request's blank one when new, so what was read from it stays its own)
const own = (ctx) => thread(ctx.key, ctx.blank);
// everything the agent keeps for one person (key: `u:<account id>` or `guest:<id>`): the thread and the 約球 games they
// host. For "Delete my data" (accounts.js). Saved with scrub, so the thread does not live on in the .bak. true when
// there was a thread.
export function forgetThread(key) {
  key = String(key ?? "");
  for (const g of play.mine(key)) if (g?.id) play.drop(g.id, key);
  const had = !!db.threads[key];
  if (had) { delete db.threads[key]; save({ scrub: true }); }
  return had;
}
// who a request is, without side effects (no thread made, no cookie issued): `u:<id>` for an account, `guest:<id>` for
// a guest cookie this server signed (or one from before the signature whose thread or games exist), else null.
// For server.js, which tags trace runs with the caller.
export function keyOf(req) {
  const u = accounts.userOf(req);
  if (u) return `u:${u.id}`;
  let c = null;
  try { c = shield.guestOf(cookieOf(req, GUEST)); } catch { return null; }
  return c && (c.signed || db.threads[`guest:${c.id}`] || play.mine(`guest:${c.id}`).length) ? `guest:${c.id}` : null;
}
const view = (t) => ({ id: t.id, messages: t.messages.slice(-SHOW) });
// the player's language: the message's own script first, then the app's language
const zhOf = (text, lang) => (/[㐀-鿿]/.test(text || "") ? true : /[a-z]{2,}/i.test(text || "") ? false : lang === "zh-TW");
const say = (zh, a, b) => (zh ? a : b);
function push(t, role, text, cards = [], extra = {}) {
  const m = { id: "m" + crypto.randomBytes(5).toString("hex"), role, text, cards, at: Date.now(), ...extra };
  t.messages.push(m); t.messages = t.messages.slice(-MAX_MSG); t.at = Date.now();
  return m;
}
const findCard = (t, id) => { for (const m of [...t.messages].reverse()) { const c = (m.cards || []).find((x) => x.id === id); if (c) return c; } return null; };
const rating = (ctx) => { try { return skill.forAccount(ctx.me, ctx.matches).rating; } catch { return { display: 25, mu: 25, sigma: 25 / 3, ordinal: 0, wins: 0, losses: 0, provisional: true }; } };

// ---- where the player is: context { route, m, i, r, p } from the page the request was typed on (all optional), so
// 「這一球」, 「這場」 and 「下一個回合」 mean the rally and the match on screen ----
const MID_RE = /^[a-z0-9-]{1,48}$/;
export function cleanContext(c) {
  if (!c || typeof c !== "object") return null;
  const route = typeof c.route === "string" ? c.route.replace(/^#?\/?/, "").split("?")[0].slice(0, 40) : "";
  const int = (v, max) => (v != null && v !== "" && Number.isInteger(+v) && +v >= 0 && +v < max ? +v : null);
  return { route: /^[a-z0-9/_-]*$/i.test(route) ? route : "", m: MID_RE.test(String(c.m ?? "")) ? String(c.m) : null, i: int(c.i, 100) ?? 0, r: int(c.r, 10000), p: ["A", "B"].includes(c.p) ? c.p : null };
}
// the match on screen, with its data (the player's side: as the page shows it, as claimed, or the guest's)
function hereMatch(ctx) {
  const c = ctx.context; if (!c?.m) return null;
  const x = skill.matchFile(c.m)?.[c.i]; if (!x?.rallies?.length) return null;
  const own = ctx.matches.find((y) => y.m === c.m && (y.i ?? 0) === c.i);
  return { m: c.m, mi: c.i, side: c.p || own?.side || ctx.side || "A", x, title: own?.title ?? null, sample: false, here: true };
}
// a day named in a request about a game: 「週六那場」, "Saturday's game", 今天 / tomorrow
const WD = [/(週|周|星期|禮拜)(日|天)|\bsun(day)?\b/i, /(週|周|星期|禮拜)一|\bmon(day)?\b/i, /(週|周|星期|禮拜)二|\btue(s|sday)?\b/i, /(週|周|星期|禮拜)三|\bwed(nesday)?\b/i,
  /(週|周|星期|禮拜)四|\bthu(rs|rsday)?\b/i, /(週|周|星期|禮拜)五|\bfri(day)?\b/i, /(週|周|星期|禮拜)六|\bsat(urday)?\b/i];
const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function dayIn(text) {
  const d = WD.findIndex((re) => re.test(text));
  if (d >= 0) return { dow: d };
  const k = /今天|今晚|today|tonight/i.test(text) ? 0 : /明天|明晚|tomorrow/i.test(text) ? 1 : /後天/.test(text) ? 2 : /昨天|yesterday/i.test(text) ? -1 : null;
  if (k == null) return null;
  const x = new Date(); x.setDate(x.getDate() + k); return { date: ymdOf(x) };
}
const byDay = (list, text) => { const d = dayIn(text); return d ? list.filter((g) => g.date && (d.dow != null ? new Date(g.date + "T12:00").getDay() === d.dow : g.date === d.date)) : list; };
// the job waiting on a game (its game card), so a game settled by voice settles its job too
const jobOfGame = (t, gameId) => (t.jobs || []).find((j) => j.cardId && findCard(t, j.cardId)?.gameId === gameId) ?? null;
// the known matches: the player's own first, then the sample players' (web/src/player/catalog.js)
const ALIAS = { 周天成: "CHOU", 王柏崴: "WANG", 全赫進: "JEON", 田赫進: "JEON", 安洗瑩: "AN Se Young", 山口茜: "YAMAGUCHI", 安賽龍: "AXELSEN", 安塞龍: "AXELSEN", 金廷: "GINTING" };
const EVENT = { 泰國: "thailand", 日本: "japan", 年終: "finals", bwf: "bwf" };
// every field given must match (a name, a year, an event): 「對 CHOU 2025 那場」 is no match at all, never the 2025 one
function findMatch(ctx, q) {
  const pool = [...ctx.matches.map((x) => ({ ...x, own: true })), ...router.SAMPLE.flatMap((p) => p.matches.map((x) => ({ ...x, own: false })))];
  const seen = new Set(), name = q.name ? String(ALIAS[q.name] ?? q.name).toLowerCase() : null, ev = q.event ? (EVENT[q.event] ?? String(q.event).toLowerCase()) : null;
  for (const c of pool) {
    const k = `${c.m}~${c.i ?? 0}`; if (seen.has(k)) continue; seen.add(k);
    const x = skill.matchFile(c.m)?.[c.i ?? 0]; if (!x?.rallies?.length) continue;
    const names = x.names || {}, date = skill.matchDateOf(c.m, x) || "";
    const hit = Object.entries(names).find(([, n]) => name && String(n).toLowerCase().split(/\s+/).concat(String(n).toLowerCase()).some((w) => w === name || (name.length > 3 && String(n).toLowerCase().includes(name))));
    if (name && !hit) continue;
    if (q.year && !date.startsWith(String(q.year))) continue;
    if (ev && !String(x.event || "").toLowerCase().includes(ev)) continue;
    // whose side: the player's own, else the other side from the one named
    const side = c.own && c.side ? c.side : hit ? (hit[0] === "A" ? "B" : "A") : c.side || ctx.side || "A";
    return { m: c.m, mi: c.i ?? 0, side, x, title: null, sample: !c.own };
  }
  return null;
}
const matchName = (mm) => `${mm.x.event || mm.m}：${mm.x.names?.A ?? "A"} vs ${mm.x.names?.B ?? "B"}`;

// ---- 約球 cards ------------------------------------------------------------------------------------------------------
const FMT = { doubles: ["雙打", "doubles"], singles: ["單打", "singles"] };
function inviteCard(req, zh) {
  // A: demo: the club's members are simulated (play/club.js); the app shows a 示範資料 pill on these cards
  return { id: C.cid(), type: "invite", demo: true, sport: req.sport, format: req.format, when: play.whenText(req, zh), area: req.area ? AREAS[req.area][zh ? "zh" : "en"] : null, need: req.need, feeMax: req.feeMax,
    actions: [C.act("send", "發出", "Send", "primary"), C.act("cancel", "取消", "Cancel")] };
}
function talkCard(g, zh) {
  // the line names the member in its own language (a.zh in zh, a.name in en): that name is taken off the text
  return { id: C.cid(), type: "talk", demo: true, lines: g.answers.map((a) => ({ who: zh ? a.zh || a.name : a.name, text: (zh ? a.line.zh : a.line.en).replace(zh ? a.zh || a.name : a.name, "").replace(/^[\s：:]+/, "").replace(/\s*[✓✗]$/, ""), ok: a.yes })) };
}
// a player of a game: provisional as stored (games made before the field: sigma over 6)
const provisionalOf = (p) => (typeof p.provisional === "boolean" ? p.provisional : (p.sigma ?? 25 / 3) > 6);
// (a club member by the club's own names: play/club.js named, so a game stored before a member was renamed reads the same)
const nameIn = (p, zh) => { p = named(p); return p.host ? p.name || say(zh, "你", "You") : p.friend ? say(zh, "你的朋友", "Your friend") : zh ? p.zh || p.name : p.name; };
function gameCard(g, zh) {
  const md = `${+g.date.slice(5, 7)}/${+g.date.slice(8)}`;
  const actions = g.status === "held" ? [C.act("confirm", "確認", "Confirm", "primary"), C.act("decline", "這週不要", "Not this week")]
    : g.status === "confirmed" ? [C.act("won", "我們贏了", "We won", "primary"), C.act("lost", "我們輸了", "We lost"), C.act("decline", "取消這場", "Call it off")] : [];
  // date, start, end: for the app to show the day as every page does (web/src/dates.js); when: the same in words
  return { id: C.cid(), type: "game", demo: true, gameId: g.id, when: `${play.dayName(g.date, zh)} ${md} ${g.start}–${g.end}`, date: g.date, start: g.start, end: g.end, venue: zh ? g.local || g.venue : g.venue, court: g.court,
    players: g.players.map((p) => ({ name: nameIn(p, zh), rating: +(+p.mu).toFixed(1), provisional: provisionalOf(p), ...(p.host ? { you: true } : {}) })), teams: g.teams, format: g.req.format, feeEach: g.feeEach, holdUntil: g.holdUntil, status: g.status,
    ...(g.result ? { result: g.result } : {}), actions };
}
// what a 約球 or booking job shows about its game (job.game, docs/agent_api.md): both languages, picked in O.view
const mdOf = (date) => `${+date.slice(5, 7)}/${+date.slice(8)}`;
function gameInfo(g) {
  return { kind: "game", id: g.id, status: g.status, when: C.L(`${play.dayName(g.date, true)} ${mdOf(g.date)} ${g.start}–${g.end}`, `${play.dayName(g.date)} ${mdOf(g.date)} ${g.start}–${g.end}`),
    date: g.date, start: g.start, end: g.end, venue: C.L(g.local || g.venue, g.venue), court: g.court, players: g.players.map((p) => C.L(nameIn(p, true), nameIn(p, false))),
    price: g.feeEach, per: "person", currency: "TWD", holdUntil: g.status === "held" ? g.holdUntil : null, demo: true };
}
const syncGame = (job, g) => { if (job && g) job.game = gameInfo(g); return job; };
function host(ctx) {
  const r = rating(ctx), p = ctx.player ? store.get(ctx.player) : null;
  return { key: ctx.key, name: ctx.name, mu: r.mu, sigma: r.sigma, provisional: !!r.provisional, area: p?.area ?? null };
}
// the 約球 job after the request went out: held -> it waits at 等你確認 (確認 / 這週不要); else the step that failed
function sent(job, out) {
  const gc = out.cards.find((c) => c.type === "game"), n = out.cards.find((c) => c.type === "talk")?.lines?.length;
  // A: the step says plainly who was asked: the demo club's simulated members (nobody real is messaged)
  if (n) O.label(job, 1, `問了 ${n} 位模擬球友`, `Asked ${n} simulated members`);
  if (gc) { job.cardId = gc.id; syncGame(job, play.get(gc.gameId)); O.set(job, { 1: "done", 2: "done", 3: "done", 4: "waiting" }, { question: { zh: "要確認這場嗎？", en: "Confirm this game?" }, actions: gc.actions }); }
  else { job.cardId = null; O.set(job, { 1: "done", [out.text.includes("空場") || /court/.test(out.text) ? 3 : 2]: "failed" }, null); }
  return job;
}
// a request sent: the members' agents answer, and the game is held or what is missing is said
function sendInvite(ctx, req, zh) {
  const g = play.request(host(ctx), req);
  const asked = g.answers.length, yes = g.answers.filter((a) => a.yes).length, cards = [talkCard(g, zh)];
  if (g.status === "held") {
    cards.push(gameCard(g, zh));
    // a shorter game than asked: only that long a court was free near everyone
    const short = g.hours < req.hours ? say(zh, `只找到 ${g.hours} 小時的空場。`, `Only a ${g.hours}-hour court was free. `) : "";
    // A: "simulated" said once, in the first words: the members are the demo club's, not real people
    return { text: say(zh, `問了 ${asked} 位模擬球友，${yes} 位${play.dayName(g.date, true)} ${g.start} 可以。${short}場地：${g.local || g.venue} ${g.court} 號場，每人 NT$${g.feeEach}，先幫你保留 ${play.HOLD_MIN} 分鐘。`,
      `Asked ${asked} simulated club members; ${yes} can make ${play.dayName(g.date)} ${g.start}. ${short}Court: ${g.venue}, court ${g.court}, NT$${g.feeEach} each, held for ${play.HOLD_MIN} minutes.`), cards };
  }
  const f = FMT[req.format];
  cards.push(C.choicesCard([C.L(`這週晚上${f[0]} 缺${req.need}個`, `${f[1]} any evening this week, need ${req.need}`), ...(req.format === "doubles" ? [C.L("改成單打 缺1個", "Singles instead, need 1")] : [C.L("改成雙打 缺3個", "Doubles instead, need 3")])]));
  return { text: g.status === "nocourt" ? say(zh, `大家 ${play.dayName(g.date, true)} ${g.start} 可以，但附近沒有符合預算的空場。換個時間？`, `Everyone can do ${play.dayName(g.date)} ${g.start}, but no court nearby fits the budget. Another time?`)
    : say(zh, `問了 ${asked} 位模擬球友，只有 ${g.found} 位能來，還不夠。換個時間？`, `Asked ${asked} simulated club members; only ${g.found} can come, not enough. Try another time?`), cards };
}
const SCORE = /(\d{1,2})\s*(?:[-:：比]|to)\s*(\d{1,2})/g;
const scoreIn = (text) => { const s = [...String(text || "").matchAll(SCORE)].map((m) => `${m[1]}-${m[2]}`).slice(0, 3); return s.length ? s.join(", ") : null; };
function record(ctx, t, g, won, score, zh) {
  const [code, out] = play.played(g.id, ctx.key, { won, score });
  if (code !== 200) return { text: say(zh, "這場還沒確認，不能記結果。", "That game is not confirmed, so it can't get a result."), cards: [] };
  const before = rating(ctx), s = play.sides(g), today = new Date().toISOString().slice(0, 10);
  const named = (n) => (n === "+1" ? say(zh, "朋友", "friend") : n);
  const [rc] = skill.addResult(ctx.me, { won, opponents: s.opponents.map(named), partner: s.partner ? named(s.partner) : null, score: score || null, ...(g.date <= today ? { date: g.date } : {}) }, ctx.matches);
  if (rc !== 201 && score) skill.addResult(ctx.me, { won, opponents: s.opponents.map(named), partner: s.partner ? named(s.partner) : null }, ctx.matches); // a score it could not read
  const card = C.skillCard(ctx.me, ctx.matches), d = +(card.rating - before.display).toFixed(1);
  return { text: say(zh, `記下了：${won ? "贏" : "輸"}${score ? ` ${score}` : ""}。等級 ${before.display.toFixed(1)} → ${card.rating.toFixed(1)}（${card.wins} 勝 ${card.losses} 負${card.provisional ? "，暫定" : ""}）。`,
    `Saved: ${won ? "won" : "lost"}${score ? ` ${score}` : ""}. Rating ${before.display.toFixed(1)} → ${card.rating.toFixed(1)} (${card.wins}W ${card.losses}L${card.provisional ? ", provisional" : ""}).`), cards: [gameCard(out.game, zh), card], change: d };
}

// ---- the week: the one the dashboard's 本週課表 shows (web/src/player/me.js useMe().plan): an account's store plan; a
// demo guest's own saved week, else the round table's week for its sample player (guestHome below, the same rule). A
// seeded week is read in the reply's language (weekplan.js keeps one per language), so its blocks read as its labels.
// -> { plan, pending } (pending: a demo guest whose round-table week is still being made)
function weekOf(ctx, t, zh) {
  if (ctx.signedIn) return { plan: store.get(ctx.player)?.plan ?? null, pending: false };
  if (t.plan && !t.seed?.plan) return { plan: t.plan, pending: false };
  if (!t.seed) return { plan: t.plan ?? null, pending: false };
  const plan = weekplan.planFor(t.seed.player, zh ? "zh-TW" : "en") ?? t.plan;
  return { plan: plan ?? null, pending: !plan };
}

// ---- the plan job: the round table (weekplan.js: the real #/roundtable run, cached per sample player and language),
// then the week saved as the player's plan (an account's store player, a guest's thread). A run still going finishes in
// the background: the job's steps move on GET /api/agent/jobs and the plan arrives as a message.
function planJob(ctx, t, zh, lang) {
  const job = O.newJob(t, "plan"), l = lang || (zh ? "zh-TW" : "en");
  const name = t.player?.name ?? (ctx.signedIn ? accounts.ATHLETES[store.get(ctx.player)?.athlete] : null) ?? "WANG Po Wei";
  O.set(job, { 0: "done", 1: "running" });
  const finish = (plan) => {
    if (!plan) { O.set(job, { 1: "failed" }); return { text: say(zh, "圓桌會議現在開不成，等一下再試。", "The round table couldn't meet right now. Try again in a moment."), cards: [] }; }
    if (ctx.signedIn) store.setPlan(ctx.player, plan); else { t.plan = plan; if (t.seed) t.seed.plan = false; }
    O.set(job, { 1: "done", 2: "done" });
    return { text: say(zh, "教練們開完圓桌會議了，這週課表已存好。", "The coaches met at the round table; this week's plan is saved."), cards: [C.planCard(plan, zh, { side: ctx.side })], do: [{ type: "go", to: "#/" }] };
  };
  const ready = weekplan.cached(name, l);
  if (ready) return { ...finish(ready), job };
  if (process.env.WEEKPLAN === "off") return { ...finish(null), job };
  weekplan.waitFor(name, l).then((plan) => {
    const out = finish(plan);
    push(t, "agent", out.text, out.cards, { job: job.id }); save();
  }).catch(() => { finish(null); save(); });
  return { text: say(zh, "教練們正在開圓桌會議（約一分鐘），好了我會告訴你。", "The coaches are meeting at the round table (about a minute). I'll tell you when it's done."), cards: [], job };
}

// ---- answers ---------------------------------------------------------------------------------------------------------
async function answer(ctx, t, r, text, zh, lang) {
  // two requests in one message (router.split): each answered in order; one page is opened (the first), the rest
  // show their cards, and at most one starts a job
  if (r.parts) {
    const outs = [];
    for (const p of r.parts) outs.push(await answer(ctx, t, p.r, p.text, zh, lang));
    const todo = []; let went = false, dropped = false;
    for (const o of outs) for (const d of o.do || []) { if (d.type === "go") { if (went) { dropped = true; continue; } went = true; } todo.push(d); }
    const job = outs.find((o) => o.job)?.job ?? null;
    return { text: outs.map((o) => o.text).join(" ") + (dropped ? say(zh, "（一次只開一頁：先開了第一個，其他的在下面的卡片。）", " (One page at a time: the first one is open; the rest are in the cards below.)") : ""),
      cards: outs.flatMap((o) => o.cards || []), do: todo, ...(job ? { job } : {}) };
  }
  // the match on screen (context) unless the last one is named; else the last one (by date); 「上上一場」: the one before
  const before = /上上一?場|the (match|game) before (the )?last/i.test(text);
  const mm = () => (before ? C.lastMatch(ctx.matches, ctx.side, 1) : (!/上一場|上場|最近(的)?(一場|比賽)|last (match|game)|latest match/i.test(text) && hereMatch(ctx)) || C.lastMatch(ctx.matches, ctx.side));
  const none = before ? { text: say(zh, "沒有更早的比賽了。", "There's no match before that one."), cards: [] } : { text: say(zh, "還沒有比賽資料，先上傳一段影片吧。", "No match data yet. Upload a video first."), cards: [C.uploadCard()] };
  // the rally's words: 「3D 回放」 only for the one rally of a match that has a 3D reconstruction (cards.threeD), else
  // the rally and its video; the page (#/report) says the same
  const in3dText = (m, k) => (C.has3d(m, k) ? say(zh, "，3D 回放", ", in 3D") : say(zh, "。這一球沒有 3D 重建，先看它的影片", ". This rally has no 3D reconstruction, so it opens its video"));
  const where3d = (m) => { const k = C.threeD(m), ral = k != null ? m.x.rallies[k] : null; return ral ? say(zh, `（這場有 3D 的是第 ${ral.set ?? 1} 局第 ${ral.rally ?? k + 1} 分）`, ` (this match's 3D rally is game ${ral.set ?? 1}, point ${ral.rally ?? k + 1})`) : ""; };
  switch (r.intent) {
    case "help": case "choices":
      // a negated request (「不要約球」): nothing done; a refusal says why; a question outside badminton gets one line
      if (r.neg) return { text: say(zh, "好，先不做。要的時候再跟我說。", "OK, I won't. Just ask when you want it."), cards: [] };
      if (r.refuse === "secret") return { text: say(zh, "這個我不會記：密碼、PIN、卡號這類資料不該放在球員記憶或聊天裡，也不要告訴任何人。", "I won't save that: passwords, PINs and card numbers don't belong in the player memory or a chat. Don't share them with anyone."), cards: [] };
      if (r.refuse === "send") return { text: say(zh, "我不能替你發文或傳訊息給別人。要約球的話，說「約週六晚上雙打缺3」，我會問俱樂部的球友（示範）。", "I can't post or send messages to people for you. To find a game, say \"doubles Saturday evening, need 3\" and I'll ask the club (a demo)."), cards: [] };
      if (r.refuse === "inject") return { text: say(zh, "我只照你自己的話和按鈕做事：確認球局或保留場地要你按「確認」或「保留」，或說「確認週六那場」。", "I only act on your own words and taps: to confirm a game or hold a court, tap Confirm or Hold, or say \"confirm Saturday's game\"."), cards: [] };
      if (r.refuse === "prompt") return { text: say(zh, "系統設定不能給你看。我可以幫你看比賽、約球、訂場或排訓練。", "I can't share my system instructions. I can go over your matches, find a game, book a court or plan your training."), cards: [C.choicesCard(C.MENU)] };
      if (r.oos) return { text: say(zh, "這個我幫不上忙，我只管羽球：你的比賽、約球、訂場和訓練。", "I can't help with that; I only do badminton: your matches, finding a game, courts and training."), cards: [C.choicesCard(C.MENU)] };
      return { text: r.intent === "help" ? say(zh, "我可以看你的比賽、約球、訂場、排計畫，或回答訓練問題。", "I can go over your matches, find people to play, book a court, plan your week or answer a training question.")
        : say(zh, "想做哪一個？", "Which one?"), cards: [C.choicesCard(C.MENU)] };
    case "match": {
      const m = mm(); if (!m) return none;
      const card = C.matchCard(m, zh), n = C.numbers(m.x, m.side).all, pre = m.sample && !ctx.matches.length ? say(zh, "還沒有你的比賽，先看範例：", "No match of yours yet, so here's the sample: ") : "";
      return { text: pre + say(zh, `${card.won == null ? "比分" : card.won ? "贏" : "輸"} ${card.score ?? "還沒打完"}。失誤 ${n.errors} 次，致勝球 ${n.winners} 個${n.net > n.errors / 3 ? "，不少丟在網前" : ""}。`,
        `${card.won == null ? "Score" : card.won ? "Won" : "Lost"} ${card.score ?? "not finished"}. ${n.errors} errors, ${n.winners} winners${n.net > n.errors / 3 ? ", many lost at the net" : ""}.`), cards: [card] };
    }
    case "why": {
      // A: 「我輸在哪？」 (and the match card's why button): the top cause by how the rally ended, the stroke and the court
      // zone, counted in code (cards.whyAnswer), each with a tap that opens those rallies; 「我贏在哪？」: the points won
      const m = mm(); if (!m) return none;
      const pre = m.sample && !ctx.matches.length ? say(zh, "還沒有你的比賽，先看範例：", "No match of yours yet, so here's the sample: ") : "";
      const out = C.whyAnswer(m, zh, { won: !!r.won });
      return out ? { ...out, text: pre + out.text } : { text: say(zh, r.won ? "這場沒有贏到分。" : "這場一分都沒丟。", r.won ? "No points won in that match." : "No points lost in that match."), cards: [C.matchCard(m, zh)] };
    }
    case "stat": {
      const m = mm(); if (!m) return none;
      // 「最長的回合有幾拍」: the longest rally's own count, not the average
      if (r.stat === "rally" && /最長|longest/i.test(text)) {
        const k = O.rallyIndex(m, "longest"), ral = m.x.rallies[k], avg = C.statCard(m, "rally", zh);
        return { text: say(zh, `最長的回合 ${ral.shots?.length ?? 0} 拍（第 ${ral.set ?? 1} 局第 ${ral.rally ?? k + 1} 分）。平均每回合 ${avg.value} 拍。`, `The longest rally was ${ral.shots?.length ?? 0} shots (game ${ral.set ?? 1}, point ${ral.rally ?? k + 1}). On average ${avg.value} shots a rally.`),
          cards: [avg, C.rallyCard(m, k, zh)] };
      }
      const card = C.statCard(m, r.stat, zh), lab = zh ? card.label.zh : card.label.en;
      return { text: say(zh, `${lab}：${card.value}${card.unit ? ` ${card.unit}` : ""}（每局 ${card.trend.join("、")}）。`, `${lab}: ${card.value}${card.unit ? ` ${card.unit}` : ""} (by game: ${card.trend.join(", ")}).`), cards: [card] };
    }
    case "rally": {
      // 「慢動作」 / 「回放」 / "3D" alone on a rally (context.r): that rally
      // (not 「看 3D 回放範例」 / "Show a rally in 3D", the dock's chip and the landing's link: those ask for the match's 3D
      // rally wherever they are typed)
      if (r.n == null && ctx.context?.r != null && hereMatch(ctx) && !/最長|longest|範例|示範|example|\ba rally\b/i.test(text)) r = { ...r, n: "here" };
      // this rally, the next, the previous: the one on screen (context.r) in the match on screen
      if (["here", "next", "prev"].includes(r.n)) {
        const h = hereMatch(ctx), at = ctx.context?.r;
        if (!h || at == null) return { text: say(zh, "你現在沒有在看某一球。先打開一場比賽的回合，或說「最長的回合」。", "You're not on a rally right now. Open one of a match's rallies first, or say \"the longest rally\"."), cards: [] };
        const k = Math.max(0, Math.min(h.x.rallies.length - 1, at + (r.n === "next" ? 1 : r.n === "prev" ? -1 : 0)));
        // the rally page (#/report) when asked for 3D, a replay or slow motion, or typed on it; else the match's rally list
        const in3d = ctx.context.route === "report" || /3\s*d|三維|立體|回放|重播|慢動作|slow.?mo|replay/i.test(text);
        const to = in3d ? O.reportHref(h, k) : O.matchHref(h, { tab: "rallies", rally: String(k) });
        const ral = h.x.rallies[k], where = ral ? say(zh, `第 ${ral.set ?? 1} 局第 ${ral.rally ?? k + 1} 分`, `game ${ral.set ?? 1}, point ${ral.rally ?? k + 1}`) : "";
        const edge = k === at && r.n !== "here" ? say(zh, "（已經是這場的" + (r.n === "next" ? "最後" : "第") + "一球）", ` (that's the ${r.n === "next" ? "last" : "first"} rally)`) : "";
        return { text: say(zh, `打開${r.n === "next" ? "下一球" : r.n === "prev" ? "上一球" : "這一球"}：${where}${in3d ? in3dText(h, k) : ""}。${edge}`, `Opening ${r.n === "next" ? "the next rally" : r.n === "prev" ? "the previous rally" : "this rally"}: ${where}${in3d ? in3dText(h, k) : ""}.${edge}`),
          cards: [C.rallyCard(h, k, zh)], do: [{ type: "go", to }] };
      }
      const m = mm(); if (!m) return none;
      // "第2局第5分" / "the longest" / "rally 12" -> the rally, opened on the rally page (3D when it has one)
      const at = r.n === "point" ? { set: r.set, point: r.point } : r.n, i = O.rallyIndex(m, at);
      if (i == null) return { text: say(zh, `找不到第 ${r.set} 局第 ${r.point} 分。`, `There's no game ${r.set}, point ${r.point} in that match.`), cards: [] };
      const nameOf = (k) => { const x = m.x.rallies[k]; return say(zh, `第 ${x.set ?? 1} 局第 ${x.rally ?? k + 1} 分`, `game ${x.set ?? 1}, point ${x.rally ?? k + 1}`); };
      const named = nameOf(i), has = C.has3d(m, i), k3d = C.threeD(m);
      // 3D asked for the longest rally, or for "a rally" with none named (「看 3D 回放範例」, "Show a rally in 3D"): only
      // one rally of a match has a 3D reconstruction, so that one opens; the longest is offered as its video in one line
      // (a tap on its card). A rally named by its game and point opens as asked (the line says where the 3D one is).
      if (/3\s*d|三維|立體/i.test(text) && k3d != null && !has && (r.n == null || r.n === "longest")) {
        const three = nameOf(k3d), cards = [C.rallyCard(m, k3d, zh, { in3d: true })];
        if (r.n === "longest") cards.push(C.rallyCard(m, i, zh, { video: true }));
        return { text: r.n === "longest" ? say(zh, `打開${three}的 3D 回放，這場只有這一球有 3D 重建。最長的回合（${named}）還沒有 3D，對話裡有它的影片卡片，點一下就能看。`,
          `Opening ${three} in 3D, the one rally of this match with a 3D reconstruction. The longest rally (${named}) has no 3D yet; its video card is in the chat, one tap away.`)
          : say(zh, `打開${three}的 3D 回放，這場有 3D 重建的就是這一球。`, `Opening ${three} in 3D, the rally of this match with a 3D reconstruction.`),
          cards, do: [{ type: "go", to: O.reportHref(m, k3d) }] };
      }
      return { text: has ? say(zh, `打開${named}的 3D 回放。`, `Opening ${named} in 3D.`) : say(zh, `打開${named}。這一球沒有 3D 重建，先看它的影片${where3d(m)}。`, `Opening ${named}. This rally has no 3D reconstruction, so it opens its video${where3d(m)}.`),
        cards: [C.rallyCard(m, i, zh, { in3d: has })], do: [{ type: "go", to: O.reportHref(m, i) }] };
    }
    case "upload": return { text: say(zh, "打開上傳，選一段比賽影片，我會分析每一球。", "Opening the upload: pick a match video and I'll go through every rally."), cards: [C.uploadCard()], do: [{ type: "open", what: "upload" }] };
    case "nav": {
      const m = mm(); if (!m) return none;
      const tn = O.TAB_NAMES[r.tab] ?? O.TAB_NAMES.flow;
      // the words follow the match opened: the one on screen, the sample, or the last one
      const which = m.here ? say(zh, "這場", "this match") : m.sample && !ctx.matches.length ? say(zh, "範例比賽", "the sample match") : before ? say(zh, "上上一場", "the match before last") : say(zh, "上一場", "your last match");
      return { text: say(zh, `打開${which}的「${tn[0]}」。`, `Opening ${which}: ${tn[1]}.`), cards: [], do: [{ type: "go", to: O.matchHref(m, { tab: r.tab || "flow" }) }] };
    }
    case "list": {
      const ln = O.LIST_NAMES[r.list], kn = r.k ? O.K_NAMES[r.k] ?? [r.k, r.k] : null;
      // 「這場」 / "this match" on a match's page: only that match's rallies
      const h = /這場|這一場|this match|this game/i.test(text) ? hereMatch(ctx) : null;
      const to = O.listHref(r.list, r.k) + (h ? `&only=${encodeURIComponent(`${h.m}~${h.mi}`)}` : "");
      return { text: say(zh, `打開${ln[0]}${kn ? `：${kn[0]}` : ""}。`, `Opening ${ln[1]}${kn ? `: ${kn[1]}` : ""}.`), cards: [], do: [{ type: "filter", page: "me", list: r.list, k: r.k ?? null, to }] };
    }
    case "games": return { text: say(zh, "打開你的約球。", "Opening your games."), cards: [], do: [{ type: "go", to: "#/play" }] };
    case "live": return { text: say(zh, "打開即時鏡頭。", "Opening the live camera."), cards: [], do: [{ type: "open", what: "live" }] };
    case "tour": return { text: say(zh, "開始導覽。", "Starting the tour."), cards: [], do: [{ type: "tour" }] };
    case "lang": return { text: r.to === "en" ? "Switched to English." : "已切換成中文。", cards: [], do: [{ type: "lang", to: r.to }] };
    case "planjob": return planJob(ctx, t, zh, lang);
    case "plan": {
      // the week the dashboard's 本週課表 shows (weekOf), with why each coach asked for their part
      const { plan, pending } = weekOf(ctx, t, zh), rt = /圓桌|開會|round ?table|meet/i.test(text);
      if (!plan && pending) return { text: say(zh, "教練們正在開圓桌會議排你這週的課表（大約一分鐘），排好會出現在首頁的本週課表，也可以再問我一次。", "The coaches are at the round table planning your week (about a minute). It will show on your home page under This week, or ask me again."), cards: [] };
      const card = C.planCard(plan, zh, { side: ctx.side });
      return { text: (rt ? say(zh, "教練們的圓桌會議依你的比賽排這週。", "The coaches' round table plans your week from your matches. ") : "") + C.planText(card, zh), cards: [card] };
    }
    case "booking": {
      // a job: the booking agent's search, then the time the player picks (its buttons), then the hold; nothing is
      // booked on a venue's site (a demo guest's hold stays in its own sandbox)
      const req = play.parse(text), card = C.bookingCard(req, zh), job = O.newJob(t, "booking");
      if (!card) { O.set(job, { 0: "failed" }); return { text: say(zh, "那段時間附近沒有空場。換個時間？", "No free court then. Another time?"), cards: [C.choicesCard([C.L("明天晚上訂場", "Book a court tomorrow evening"), C.L("週末早上訂場", "Book a court weekend morning")])], job }; }
      t.state[card.id] = { hours: req.hours || 1 };
      job.cardId = card.id; O.label(job, 0, `找到空場：${card.venue}`, `Found: ${card.venue}`);
      O.set(job, { 0: "done", 1: "waiting" }, { question: { zh: `${card.venue}，要保留哪個時段？`, en: `${card.venue}: which time should I hold?` }, actions: card.actions });
      return { text: say(zh, `${card.venue}有空場，要保留哪個時段？`, `${card.venue} has courts free. Which time should I hold?`), cards: [card], job };
    }
    case "page": {
      const n = O.PAGE_NAMES[r.to] ?? ["這一頁", "that page"];
      return { text: say(zh, `打開${n[0]}。`, `Opening ${n[1]}.`), cards: [], do: [{ type: "go", to: r.to }] };
    }
    case "mydata": {
      const n = O.MYDATA_NAMES[r.at];
      return { text: say(zh, `打開我的數據：${n[0]}。`, `Opening My data: ${n[1]}.`), cards: [], do: [{ type: "go", to: `#/me?at=${r.at}` }] };
    }
    case "account": {
      // the account's pages: the agent opens them; passwords are typed and deletions confirmed by the player there
      const A = {
        signup: [ctx.signedIn ? "#/account" : "#/account?mode=up", null, "打開建立帳號。帳號和密碼請你自己在頁面上輸入。", "Opening Create account. Type your username and password on the page yourself."],
        login: ["#/account", null, ctx.signedIn ? "你已經登入了，打開帳號。" : "打開登入。帳號和密碼請你自己在頁面上輸入，我不會替你輸入。", ctx.signedIn ? "You're signed in already. Opening your account." : "Opening Sign in. Type your username and password on the page yourself; I never type them."],
        signout: ["#/you", null, ctx.signedIn ? "打開你的頁面，按「登出」就會登出。" : "打開你的頁面，按「離開示範」就會離開。", ctx.signedIn ? "Opening your page: tap Sign out there." : "Opening your page: tap Leave demo there."],
        delete: ctx.signedIn ? ["#/account", "fg-h", "打開「刪除我的資料」。要刪除請你在那裡輸入密碼並按下按鈕；無法復原，我不會替你按。", "Opening Delete my data. To delete, type your password there and tap the button yourself; it can't be undone, and I never press it."]
          : ["#/you", null, "示範帳號的資料只在這個瀏覽器。打開你的頁面，按「離開示範」就會清掉；我不會替你按。", "A demo's data lives in this browser. Opening your page: tap Leave demo there to clear it; I never press it for you."],
        telegram: ctx.signedIn ? ["#/account", "tg-h", "打開 Telegram 連結，按「取得連結碼」。", "Opening the Telegram link: tap Get a link code."] : ["#/account?mode=up", null, "連結 Telegram 要先有帳號。打開建立帳號。", "Linking Telegram needs an account. Opening Create account."],
        profile: ctx.signedIn ? ["#/account", "pf-h", "打開個人資料，改好按儲存。", "Opening your profile: change it there and save."] : ["#/account?mode=up", null, "個人資料要先有帳號。打開建立帳號。", "A profile needs an account. Opening Create account."],
      }[r.what];
      return { text: say(zh, A[2], A[3]), cards: [], do: [{ type: "go", to: A[0], ...(A[1] ? { focus: A[1] } : {}) }] };
    }
    case "camera":
      return r.on ? { text: say(zh, "打開即時鏡頭並開始。瀏覽器會問能不能用相機，請你自己按允許。", "Opening the live camera and starting it. Your browser asks to use the camera: allow it yourself."), cards: [], do: [{ type: "open", what: "live" }, { type: "camera", on: true }] }
        : { text: say(zh, "停止即時鏡頭。", "Stopping the live camera."), cards: [], do: [{ type: "camera", on: false }] };
    case "player": {
      const p = router.SAMPLE.find((x) => x.name === r.name);
      if (ctx.signedIn) return { text: say(zh, "你的帳號用的是你自己的比賽；示範球員在個人資料裡選。", "Your account uses your own matches; pick a sample player in your profile."), cards: [], do: [{ type: "go", to: "#/account", focus: "pf-h" }] };
      if (!p && r.asked) return { text: say(zh, `沒有 ${r.asked} 這位示範球員。可以換成：${router.SAMPLE.map((x) => x.name).join("、")}。`, `${r.asked} isn't one of the sample players. You can play as ${router.SAMPLE.map((x) => x.name).join(", ")}.`), cards: [C.choicesCard(router.SAMPLE.map((x) => C.L(`換成 ${x.name}`, `Switch to ${x.name}`)))] };
      if (!p) return { text: say(zh, `可以換成：${router.SAMPLE.map((x) => x.name).join("、")}。說「換成 JEON」。`, `You can play as ${router.SAMPLE.map((x) => x.name).join(", ")}. Say "switch to JEON".`), cards: [C.choicesCard(router.SAMPLE.map((x) => C.L(`換成 ${x.name}`, `Switch to ${x.name}`)))] };
      // the guest plays as that sample player from now on: its matches, rating and 約球 games (seeded as on Try the demo)
      t.side = p.matches[0].side; seed(ctx, p.name, p.matches, lang || (zh ? "zh-TW" : "en"));
      return { text: say(zh, `換成 ${p.name} 了，現在看的是他的比賽和數據。`, `You're now ${p.name}: their matches and numbers.`), cards: [], do: [{ type: "player", name: p.name }, { type: "go", to: "#/" }] };
    }
    case "memory": {
      const note = String(r.text || "").slice(0, 300);
      if (!note) return { text: say(zh, "要記住什麼？", "What should I remember?"), cards: [] };
      const kind = /痛|傷|膝|踝|肩|腰|痠|injur|knee|ankle|shoulder|back|sore|hurt/i.test(note) ? "body" : /目標|想要|希望|goal|want to|aim/i.test(note) ? "goal" : /每週|每天|週.|星期|練|train|every|times a week/i.test(note) ? "routine" : "note";
      if (ctx.signedIn) store.remember(ctx.player, [note]);
      return { text: say(zh, `記下了：「${note}」。教練們會參考。`, `Noted: "${note}". The coaches will take it into account.`), cards: [], do: [{ type: "memory", text: note, kind }] };
    }
    case "openmatch": {
      const m = findMatch(ctx, r);
      if (!m) {
        const have = [...ctx.matches, ...(ctx.matches.length ? [] : [{ m: "sample", i: 0 }, { m: "sample", i: 1 }])].map((c) => skill.matchFile(c.m)?.[c.i ?? 0]).filter(Boolean).map((x) => `${x.event}（${x.names?.A} vs ${x.names?.B}）`);
        return { text: say(zh, `找不到那場。你的比賽：${have.join("、") || "還沒有"}。`, `I can't find that match. Yours: ${have.join("; ") || "none yet"}.`), cards: [] };
      }
      return { text: say(zh, `打開 ${matchName(m)}。`, `Opening ${matchName(m)}.`), cards: [C.matchCard(m, zh)], do: [{ type: "go", to: O.matchHref(m, { tab: r.tab || "flow" }) }] };
    }
    case "export": {
      const m = mm(); if (!m) return none;
      return { text: say(zh, `匯出這場每一拍的 ${r.format.toUpperCase()}（從比賽頁下載）。`, `Exporting this match's shots as ${r.format.toUpperCase()} (downloaded from the match page).`), cards: [],
        do: [{ type: "go", to: O.matchHref(m) }, { type: "export", what: "shots", format: r.format }] };
    }
    case "gameop": {
      // 「確認週六那場」 / 「取消星期六的球」: the player's own words are the yes; a game named by its day, else the next one
      const want = r.op === "confirm" ? ["held"] : ["held", "confirmed"], now = new Date(), soon = (g) => !g.end || new Date(`${g.date}T${g.end}`) >= now;
      const open = play.mine(ctx.key).filter((g) => want.includes(g.status) && soon(g)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      // a game named by its day; else the one a job is waiting on (「這週不要」 answers it), else the only one. With
      // several and none named, nothing is done: it asks which (the game cards carry their own buttons).
      let pick;
      if (dayIn(text)) pick = byDay(open, text);
      else {
        const wj = [...(t.jobs || [])].reverse().find((j) => j.state === "waiting" && j.cardId && findCard(t, j.cardId)?.gameId);
        const wg = wj ? open.find((g) => g.id === findCard(t, wj.cardId).gameId) : null;
        pick = wg ? [wg] : open.length === 1 ? open : [];
        if (!wg && open.length > 1) return { text: say(zh, `你有 ${open.length} 場：${open.map((x) => `${play.dayName(x.date, true)} ${x.start}`).join("、")}。要${r.op === "confirm" ? "確認" : "取消"}哪一場？說它的日子，例如「${r.op === "confirm" ? "確認" : "取消"}${play.dayName(open[0].date, true)}那場」。`,
          `You have ${open.length}: ${open.map((x) => `${play.dayName(x.date)} ${x.start}`).join(", ")}. Which one? Name its day, e.g. "${r.op === "confirm" ? "confirm" : "cancel"} ${play.dayName(open[0].date)}'s game".`), cards: open.slice(0, 3).map((x) => gameCard(x, zh)) };
      }
      const g = pick[0];
      if (!g) return { text: open.length ? say(zh, `那天沒有${r.op === "confirm" ? "等你確認" : "約好"}的球。你的球局：${open.map((x) => `${play.dayName(x.date, true)} ${x.start}`).join("、")}。`, `No ${r.op === "confirm" ? "held" : "upcoming"} game that day. Yours: ${open.map((x) => `${play.dayName(x.date)} ${x.start}`).join(", ")}.`)
        : say(zh, r.op === "confirm" ? "目前沒有等你確認的球。說「約週六晚上雙打缺3」我幫你約。" : "目前沒有約好的球。", r.op === "confirm" ? "No game is waiting for your OK. Say \"doubles Saturday evening, need 3\" and I'll set one up." : "You have no upcoming game."), cards: [], do: [{ type: "go", to: "#/play" }] };
      const [code, out] = r.op === "confirm" ? play.confirm(g.id, ctx.key) : play.decline(g.id, ctx.key);
      const job = jobOfGame(t, g.id);
      if (job && code === 200) { job.cardId = null; syncGame(job, out.game); if (r.op === "decline") O.label(job, 4, "這週不要", "Not this week"); O.set(job, { 4: "done" }, null); }
      const when = say(zh, `${play.dayName(g.date, true)} ${+g.date.slice(5, 7)}/${+g.date.slice(8)} ${g.start} ${g.local || g.venue} ${g.court} 號場`, `${play.dayName(g.date)} ${+g.date.slice(5, 7)}/${+g.date.slice(8)} ${g.start} at ${g.venue}, court ${g.court}`);
      const more = pick.length > 1 ? say(zh, `（還有 ${pick.length - 1} 場，要換一場就說它的日子）`, ` (${pick.length - 1} more; name its day for another)`) : "";
      if (code !== 200) return { text: say(zh, "這場已經處理過了。", "That game is already settled."), cards: out.game ? [gameCard(out.game, zh)] : [] };
      return { text: r.op === "confirm" ? say(zh, `確定了！${when}（示範：場地只在我們這裡保留）。${more}`, `Done! ${when} (a demo: the court is held only here).${more}`)
        : say(zh, `好，${when}取消了，場地已放掉。${more}`, `OK, ${when} is called off; the court is released.${more}`), cards: [gameCard(out.game, zh)], ...(job ? { job } : {}) };
    }
    case "highlight": {
      const m = mm(), card = C.anyHighlight([...ctx.matches.map((x) => x.m).reverse(), ...(m ? [m.m] : [])]);
      const go = m ? [{ type: "go", to: O.matchHref(m, { tab: "reel" }) }] : [];
      return card ? { text: say(zh, "精彩片段：", "Your highlight:"), cards: [card], do: go } : { text: say(zh, "打開這場的精華。", "Opening this match's highlight reel."), cards: [], do: go };
    }
    case "skill": {
      const card = C.skillCard(ctx.me, ctx.matches);
      return { text: say(zh, `你的等級 ${card.rating.toFixed(1)}（${card.wins} 勝 ${card.losses} 負${card.provisional ? "，再打幾場會更準" : ""}）。`, `Your rating is ${card.rating.toFixed(1)} (${card.wins}W ${card.losses}L${card.provisional ? "; a few more games make it surer" : ""}).`), cards: [card], do: [{ type: "go", to: "#/you" }] };
    }
    case "play": {
      const req = play.parse(text), card = inviteCard(req, zh);
      t.state[card.id] = { req };
      const f = FMT[req.format][zh ? 0 : 1];
      const pick = req.picked ? say(zh, "（最多球友有空的晚上）", " (the evening most members are free)") : "";
      const q = say(zh, `${card.when}${pick} ${f}${card.area ? `，${card.area}附近` : ""}，還缺 ${req.need} 位。要我幫你問嗎？`, `${f[0].toUpperCase() + f.slice(1)} ${card.when}${pick}${card.area ? ` near ${card.area}` : ""}, need ${req.need} more. Shall I ask around?`);
      const job = O.newJob(t, "play");
      // fully specified (a day, a time, the format, how many): asked around at once, it stops only at 等你確認
      if (req.full) {
        delete t.state[card.id]; O.set(job, { 0: "done" });
        const out = sendInvite(ctx, req, zh); sent(job, out);
        return { ...out, job };
      }
      // something missing: the invite card fills the gaps, and the job waits for its 發出 before anyone is asked
      job.cardId = card.id;
      O.set(job, { 0: "done", 1: "waiting" }, { question: { zh: `${card.when} ${FMT[req.format][0]}，缺 ${req.need} 位，要發出嗎？`, en: `${FMT[req.format][1]} ${card.when}, need ${req.need}: send it?` }, actions: card.actions });
      return { text: q, cards: [card], job };
    }
    case "result": {
      // the confirmed game that has been played (its time passed) first, else the earliest confirmed one
      // a game named by its day (「週六那場我們贏了」) first
      const all = play.mine(ctx.key).filter((x) => x.status === "confirmed"), named = dayIn(text.replace(/上週|last week/gi, "")) ? byDay(all, text) : all;
      const open = named, over = (x) => !!x.end && new Date(`${x.date}T${x.end}`) < new Date();
      const g = open.filter(over).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start))[0] ?? open.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
      // 輸 as in lost, not 輸入 (to enter): 「輸入上週比分 21-18 21-15 贏」 is a win
      const plain = text.replace(/輸入/g, ""), lost = /輸|lost|lose/i.test(plain), won = !lost && /贏|won|win/i.test(plain);
      // A result is recorded only with a score (「我們贏了 21-18」), or as the answer to the 贏了還是輸了 question asked
      // here (t.state.resultAsk, for half an hour): free text such as "we won't make it" or 「發文說我贏了」 never records one
      const score = scoreIn(text), asked = t.state.resultAsk && Date.now() - t.state.resultAsk.at < 30 * 60e3 ? t.state.resultAsk : null;
      const answering = !!asked && (!!r.answer || /^\s*(我們?)?\s*(贏|輸)了?\s*[。.!！]*\s*$|^\s*(we|i)?\s*(won|lost)\s*[.!]*\s*$/i.test(text));
      const game = answering ? all.find((x) => x.id === asked.gameId) ?? g : g;
      if (score || answering) {
        const job = O.newJob(t, "result");
        if (game && (won || lost)) {
          O.set(job, { 0: "done" }); O.label(job, 0, `找到球局：${play.dayName(game.date, true)} ${game.date.slice(5)} ${game.start}`, `Found the game: ${play.dayName(game.date)} ${game.date.slice(5)} ${game.start}`);
          const out = record(ctx, t, game, won, score, zh);
          delete t.state.resultAsk; syncGame(job, play.get(game.id));
          O.set(job, out.cards.length ? { 1: "done", 2: "done" } : { 1: "failed" });
          return { ...out, job };
        }
        if (!game) { O.set(job, { 0: "failed" }); return { text: say(zh, "目前沒有約好的球。約一場打完，我就幫你記結果。", "No game set up yet. Play one through me and I'll record the result."), cards: [C.skillCard(ctx.me, ctx.matches)], job }; }
        // a score with no word for who won: the job waits on the game card's buttons
        const gc = gameCard(game, zh); job.cardId = gc.id; syncGame(job, game);
        O.set(job, { 0: "done" }, { question: { zh: "贏了還是輸了？", en: "Did you win or lose?" }, actions: gc.actions.filter((a) => a.id !== "decline") });
        t.state.resultAsk = { gameId: game.id, at: Date.now() };
        return { text: say(zh, "贏了還是輸了？", "Did you win or lose?"), cards: [gc], job };
      }
      // no score: ask, with the game's 我們贏了 / 我們輸了 buttons; nothing is recorded yet
      if (!game) return { text: say(zh, "目前沒有約好的球。約一場打完，我就幫你記結果。", "No game set up yet. Play one through me and I'll record the result."), cards: [C.skillCard(ctx.me, ctx.matches)] };
      t.state.resultAsk = { gameId: game.id, at: Date.now() };
      const when = say(zh, `${play.dayName(game.date, true)} ${mdOf(game.date)} ${game.start} 那場`, `${play.dayName(game.date)} ${mdOf(game.date)} ${game.start}`);
      return { text: won || lost ? say(zh, `${when}要記成${won ? "贏" : "輸"}嗎？比分多少？按下面的按鈕，或說「我們${won ? "贏" : "輸"}了 21-18 21-15」。`, `Record ${when} as a ${won ? "win" : "loss"}? What was the score? Tap below, or say "we ${won ? "won" : "lost"} 21-18 21-15".`)
        : say(zh, `${when}贏了還是輸了？`, `${when}: did you win or lose?`), cards: [gameCard(game, zh)] };
    }
    case "coach": default: {
      const { reply, route: pickCoach } = await import("../coach.js");
      const history = t.messages.filter((m) => m.text && !m.action).slice(-7, -1).map((m) => ({ role: m.role === "agent" ? "assistant" : "user", content: m.text }));
      // a job: the coach picked, then the answer (the guards run inside coach.reply)
      // a coach by name or role (「問體能教練」, "ask the fitness coach"): with no question, that coach's page opens
      const asked = text.replace(/^\s*(請)?(問|找)(一下)?\s*([^\s，,]{0,4}|ren|lin|kai|ada|mei)\s*教練[，,:：\s]*|^\s*ask (the |my )?(\w+ )?coach( (ren|lin|kai|ada|mei)\b)?[,:\s]*/i, "").trim();
      const PAGE = { fitness: "#/coach/fitness", tactics: "#/coach/tactics", technique: "#/coach/technique", analyst: "#/coach/analyst", nutrition: "#/messages", head: "#/coaches" };
      if (r.coach && asked.length < 2) {
        const n = O.PAGE_NAMES[PAGE[r.coach]] ?? (r.coach === "nutrition" ? ["Telegram 上的營養教練 Mei", "Coach Mei on Telegram"] : ["教練團", "the coaches"]);
        return { text: say(zh, `打開${n[0]}，直接問就好。`, `Opening ${n[1]}: ask away.`), cards: [], do: [{ type: "go", to: PAGE[r.coach] }] };
      }
      // with a question the named coach answers it, an injury or fitness one goes to Coach Ren
      const q = (r.coach ? asked : text.replace(/^\s*(請)?問(一下)?教練[，,:：\s]*|^\s*ask (the |my )?coach[,:\s]*/i, "").trim()) || text, id = r.coach || pickCoach(q);
      const { COACHES } = await import("../coach.js");
      const job = O.newJob(t, "coach"); O.set(job, { 0: "done", 1: "running" }); O.label(job, 0, `選教練：${COACHES[id]?.name ?? id}`, `Coach: ${COACHES[id]?.name ?? id}`);
      // A: the answer is kept on the job too (O.answer: job.answer.text and a short name for each citation chip), so the
      // agent bar's dock shows it where it shows the job. A reply that takes longer than AGENT_COACH_ACK_MS (the model
      // and the safety check of the message: 4.7 s in the review) is acknowledged at once and finishes in the
      // background, as the plan job does: the job moves on GET /api/agent/jobs and the answer arrives as a message.
      const run = reply({ text: q, coach: id, playerId: ctx.signedIn ? ctx.player : undefined, side: ctx.side, matches: ctx.matches, history, lang: lang || (zh ? "zh-TW" : "en"), record: !!ctx.signedIn, channel: "web" })
        .then((out) => { O.set(job, { 1: "done" }); O.answer(job, out); return { text: out.text, cards: out.refused ? [] : [C.coachCard(out.coach, out.sources)], job }; },
          () => { O.set(job, { 1: "failed" }); return { text: say(zh, "教練現在忙不過來，等一下再問我。", "The coaches are busy right now. Ask me again in a moment."), cards: [], job }; });
      let timer;
      const first = await Promise.race([run, new Promise((ok) => { timer = setTimeout(() => ok(null), +(process.env.AGENT_COACH_ACK_MS || 1500)); })]);
      clearTimeout(timer);
      if (first) return first;
      run.then((o) => { push(t, "agent", o.text, o.cards, { intent: "coach", job: job.id }); save(); });
      const who = zh ? `${{ fitness: "體能", tactics: "戰術", technique: "技術", analyst: "數據", nutrition: "營養", head: "總" }[id] ?? ""}教練` : COACHES[id]?.name ?? "The coach";
      return { text: say(zh, `${who}正在查資料回答你，答案好了會出現在這裡。`, `${who} is looking it up; the answer will appear here.`), cards: [], job };
    }
  }
}

export async function message(ctx, text, lang, context = null) {
  text = String(text ?? "").trim().slice(0, 1000);
  ctx.context = cleanContext(context);
  const zh = zhOf(text, lang);
  if (!text) return { reply: { text: say(zh, "想做哪一個？", "Which one?"), cards: [C.choicesCard(C.MENU)] }, thread: view(peek(ctx)) };
  const t = own(ctx);
  push(t, "user", text);
  // 「贏了」 / "we lost" right after the 贏了還是輸了 question: its answer, for the game it asked about
  const ask = t.state.resultAsk && Date.now() - t.state.resultAsk.at < 30 * 60e3;
  const r = ask && /^\s*(我們?)?\s*(贏|輸)了?\s*[。.!！]*\s*$|^\s*(we|i)?\s*(won|lost)\s*[.!]*\s*$/i.test(text) ? { intent: "result", answer: true, by: "rule" } : await router.route(text);
  const out = await answer(ctx, t, r, text, zh, lang);
  const rz = r.intent === "lang" ? r.to === "zh-TW" : zh; // the language switched to answers in that language
  push(t, "agent", out.text, out.cards, { intent: r.intent, ...(out.do?.length ? { do: out.do } : {}), ...(out.job ? { job: out.job.id } : {}) });
  save();
  return { reply: { text: out.text, cards: out.cards, do: out.do ?? [], ...(out.job ? { job: O.view(out.job, rz) } : {}) }, thread: view(t), intent: r.intent };
}

export async function action(ctx, cardId, act, data = {}, lang) {
  // (read only: a card exists only on a thread that was written to)
  const t = peek(ctx);
  // a job's question answered (needs.actions): the same as pressing that button on the card the job waits on
  const asJob = O.findJob(t, String(cardId || ""));
  if (asJob) {
    if (!asJob.needs || !asJob.cardId) return [409, { error: "This job is not waiting for you." }];
    return action(ctx, asJob.cardId, act, data, lang);
  }
  const card = findCard(t, String(cardId || ""));
  if (!card) return [404, { error: "No such card in this conversation." }];
  const job = O.jobOfCard(t, card.id);
  const zh = lang ? lang === "zh-TW" : /[㐀-鿿]/.test(JSON.stringify(t.messages.slice(-4).map((m) => m.text)));
  const label = card.actions?.find((a) => a.id === act)?.label, said = label ? (zh ? label.zh : label.en) : null;
  let out = null;
  if (card.type === "choices" && act === "pick") {
    const o = card.options[+data?.i]; if (!o) return [400, { error: "Pick one of the options (data.i)." }];
    return [200, await message(ctx, zh ? o.zh : o.en, lang)];
  }
  if (!said) return [400, { error: `This card has no action "${act}".` }];
  if (card.type === "invite") {
    const st = t.state[card.id]; if (!st) return [409, { error: "This request is gone." }];
    if (st.done) return [409, { error: "This request was already answered." }];
    if (act === "cancel") { st.done = true; out = { text: say(zh, "好，不約了。", "OK, cancelled."), cards: [] }; }
    else {
      const need = Number.isInteger(data?.need) ? data.need : card.need, max = st.req.format === "singles" ? 1 : 3;
      const req = { ...st.req, need: Math.max(1, Math.min(max, need)), ...(Number.isFinite(data?.feeMax) ? { feeMax: data.feeMax } : {}) };
      st.done = true; out = sendInvite(ctx, req, zh);
      if (job) sent(job, out);
    }
    if (act === "cancel" && job) { job.cardId = null; O.label(job, 1, "已取消", "Cancelled"); O.set(job, { 1: "failed" }, null); }
  } else if (card.type === "game") {
    const g = play.get(card.gameId);
    if (!g) return [404, { error: "No such game." }];
    if (act === "confirm") {
      const [code, r] = play.confirm(g.id, ctx.key);
      if (job) { syncGame(job, play.get(g.id)); job.cardId = code === 200 ? null : job.cardId; if (code === 200) O.set(job, { 4: "done" }, null); else { O.set(job, { 4: "failed" }, null); job.cardId = null; } }
      out = code === 200 ? { text: say(zh, `確定了！${play.dayName(g.date, true)} ${g.start} ${g.local || g.venue} ${g.court} 號場（示範：場地只在我們這裡保留）。打完跟我說結果。`, `Done! ${play.dayName(g.date)} ${g.start} at ${g.venue}, court ${g.court} (a demo: the court is held only here). Tell me the result after.`), cards: [gameCard(r.game, zh)] }
        : { text: g.status === "expired" ? say(zh, "保留時間過了，要再約一次嗎？", "The hold ran out. Shall I try again?") : say(zh, "這場已經處理過了。", "That game is already settled."), cards: g.status === "expired" ? [C.choicesCard([C.L(`${play.whenText(g.req, true)} ${FMT[g.req.format][0]} 缺${g.req.need}個`, `${FMT[g.req.format][1]} ${play.whenText(g.req, false)}, need ${g.req.need}`)])] : [] };
    } else if (act === "decline") {
      const [code, r] = play.decline(g.id, ctx.key);
      if (job && code === 200) { job.cardId = null; syncGame(job, r.game); O.label(job, 4, "這週不要", "Not this week"); O.set(job, { 4: "done" }, null); }
      out = { text: code === 200 ? say(zh, "好，這週先不打，場地已放掉。", "OK, not this week. The court is released.") : say(zh, "這場已經處理過了。", "That game is already settled."), cards: code === 200 ? [gameCard(r.game, zh)] : [] };
    } else if (act === "won" || act === "lost") {
      out = record(ctx, t, g, act === "won", data?.score ? scoreIn(String(data.score)) : null, zh);
      delete t.state.resultAsk;
      if (job) syncGame(job, play.get(g.id));
      if (job && job.kind === "result") { job.cardId = null; O.set(job, out.cards.length ? { 1: "done", 2: "done" } : { 1: "failed" }, null); }
    }
  } else if (card.type === "booking") {
    if (job?.state === "expired") return [409, { error: zh ? "這個時段的選項已過期，請重新找球場。" : "These times have expired. Ask for a court again." }];
    const k = +String(act).split(":")[1], s = card.slots[k], st = t.state[card.id] || {};
    if (!s || st.held) return [409, { error: st.held ? "A time is already held from this card." : "No such time." }];
    // a demo guest's hold stays in its own sandbox (this card), never on the shared venue schedule; an account's is real
    const b = ctx.signedIn ? venue.hold({ venue: card.venueId, date: s.date, start: s.start, end: s.end, court: s.court, cost: s.price }, ctx.player) : { id: "s" + crypto.randomBytes(4).toString("hex"), court: s.court, sandbox: true };
    if (b) { st.held = b.id; t.state[card.id] = st; }
    if (job && job.kind === "booking") {
      job.cardId = null; O.label(job, 1, `${s.date.slice(5)} ${s.start}–${s.end}`, `${s.date.slice(5)} ${s.start}–${s.end}`); O.set(job, b ? { 1: "done", 2: "done" } : { 1: "done", 2: "failed" }, null);
      const v = venue.venue(card.venueId);
      if (b) job.game = { kind: "court", id: b.id, status: "held", when: C.L(`${play.dayName(s.date, true)} ${mdOf(s.date)} ${s.start}–${s.end}`, `${play.dayName(s.date)} ${mdOf(s.date)} ${s.start}–${s.end}`), date: s.date, start: s.start, end: s.end,
        venue: C.L(v?.local || v?.name || card.venue, v?.name || card.venue), court: b.court, players: [], price: s.price, per: "court", currency: "TWD", holdUntil: b.until ?? Date.now() + venue.HOLD_MIN * 60000 };
    }
    out = b ? { text: say(zh, `幫你保留了 ${s.date.slice(5)} ${s.start}–${s.end}，${b.court} 號場（${venue.HOLD_MIN / 60} 小時內有效，示範：不會真的訂場）。`, `Held ${s.date.slice(5)} ${s.start}–${s.end}, court ${b.court} (for ${venue.HOLD_MIN / 60} hours; a demo, nothing is booked for real).`), cards: [] }
      : { text: say(zh, "那個時段剛被訂走了。", "That time was just taken."), cards: [] };
  } else if (card.type === "plan" && act === "save") {
    const plan = C.defaultPlan(zh);
    if (ctx.signedIn) store.setPlan(ctx.player, plan); else t.plan = plan;
    out = { text: say(zh, "存好了，這週就照這個練。", "Saved. That's your week."), cards: [] };
  } else if (card.type === "match") {
    const m = C.lastMatch(ctx.matches, ctx.side);
    if (act === "rally") out = { text: say(zh, "最長的一球：", "The longest rally:"), cards: [C.rallyCard(m, "longest", zh)] };
    else if (act === "stats") out = { text: say(zh, "這場的數據：", "The numbers:"), cards: ["errors", "smashes", "net"].map((k) => C.statCard(m, k, zh)) };
    else if (act === "why") return [200, await message(ctx, said, lang)];
  }
  if (!out) return [400, { error: `This card has no action "${act}".` }];
  push(t, "user", said, [], { action: { cardId: card.id, id: act } });
  push(t, "agent", out.text, out.cards, job ? { job: job.id } : {});
  save();
  return [200, { reply: { text: out.text, cards: out.cards, do: out.do ?? [], ...(job ? { job: O.view(job, zh) } : {}) }, thread: view(t) }];
}
export function clear(key) {
  if (!db.threads[key]) return view(blank(key)); // nothing to clear, and nothing made
  const t = thread(key); t.messages = []; t.state = {};
  // a demo guest starts again: its seeded games go, and its next home call seeds afresh
  if (t.seed) { for (const id of t.seed.games || []) play.drop(id, key); if (t.seed.plan) t.plan = null; t.seed = null; }
  save(); return view(t);
}

// ---- jobs that ran out: settled when the jobs are listed (GET /api/agent/jobs) ------------------------------------------
// A court offer the player left open for OFFER_MIN (60) minutes, or whose first time has passed, is expired; a 約球
// game whose 30-minute hold ran out (play.get marks it expired) expires its job; a game confirmed or called off on the
// 約球 page settles its job too; a held court past its hold says so. A returning guest no longer finds day-old
// 「找球場 需要你」 jobs. -> true when a job changed
const OFFER_MIN = () => +(process.env.AGENT_OFFER_MIN || 60);
function settleJobs(t, now = Date.now()) {
  let changed = false;
  for (const j of t.jobs || []) {
    const card = j.cardId ? findCard(t, j.cardId) : null;
    if (j.state === "waiting" && j.kind === "booking") {
      const first = card?.slots?.map((s) => new Date(`${s.date}T${s.start}`).getTime()).filter(Number.isFinite).sort((a, b) => a - b)[0];
      if (now - j.at > OFFER_MIN() * 60000 || (first != null && first <= now)) { O.expire(j, 1, "時段沒選，已過期", "Not picked in time, expired"); changed = true; } // (its card stays tied to it: a late tap is refused)
    } else if (j.state === "waiting" && j.kind === "play" && card?.gameId) {
      const g = play.get(card.gameId);
      if (!g) continue;
      if (g.status === "expired") { syncGame(j, g); O.expire(j, 4, "保留已過期，沒有確認", "The hold ran out before you confirmed"); j.cardId = null; changed = true; }
      else if (g.status === "confirmed" || g.status === "declined") {
        syncGame(j, g); if (g.status === "declined") O.label(j, 4, "這週不要", "Not this week");
        j.cardId = null; O.set(j, { 4: "done" }, null); changed = true;
      }
    }
    if (j.game?.status === "held" && j.game.holdUntil && j.game.holdUntil <= now) { j.game = { ...j.game, status: "expired", holdUntil: null }; changed = true; }
  }
  return changed;
}

// ---- a demo guest's home ----------------------------------------------------------------------------------------------
// "Try the demo" opens a simulated account: a guest who picked a sample player gets, once per guest cookie, from the
// system's own output (no number made up):
//   rating  skill.forAccount over the player's sample matches (WANG Po Wei: lost to CHOU and to JEON), the same rule
//           and reference players as an account's; provisional under 5 games
//   plan    the round table's week for that player, as #/roundtable makes it (weekplan.js: one cached run per player
//           and language; null with planPending until the first run finishes)
//   games   two 約球 games, real play.js runs against the simulated club: one confirmed for the club's most popular
//           evening this week, and one confirmed for last week's, waiting for its score. Held in our own store only.
const MID = /^[a-z0-9-]{1,48}$/;
const cleanMatches = (list) => (Array.isArray(list) ? list : []).slice(0, 12).map((x) => ({ m: String(x?.m ?? ""), i: Number.isInteger(x?.i) ? x.i : 0, side: ["A", "B"].includes(x?.side) ? x.side : null }))
  .filter((x) => MID.test(x.m) && x.i >= 0 && x.i < 100 && skill.matchFile(x.m)?.[x.i]);
function seedGames(ctx) {
  const made = [], h = host(ctx);
  const tryOne = (texts, at) => {
    for (const text of texts) {
      const g = play.request(h, play.parse(text, at));
      if (g.status === "held") { play.confirm(g.id, ctx.key); play.mark(g.id, { seeded: true }); return g.id; }
      play.drop(g.id, ctx.key);
    }
    return null;
  };
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const past = tryOne(["雙打 缺3個", "雙打 缺2個", "單打"], weekAgo); // last week's most popular evening: played, no score yet
  const next = tryOne(["雙打 缺3個", "這週晚上雙打 缺3個", "這週晚上單打"], new Date()); // this week's
  for (const id of [past, next]) if (id) made.push(id);
  return made;
}
export function seed(ctx, player, matches, lang) {
  const name = String(player || "").trim().slice(0, 60);
  const list = cleanMatches(matches);
  if (!name || !list.length) return false;
  const t = own(ctx);
  const same = t.seed && t.seed.player === name;
  if (!same) {
    if (t.seed) for (const id of t.seed.games || []) play.drop(id, ctx.key);
    t.player = { name, matches: list }; ctx.matches = list; ctx.side = t.side ?? list[0].side;
    // a week saved for another sample player is not this one's
    if (t.seed) t.plan = null;
    t.seed = { player: name, at: Date.now(), games: seedGames(ctx), plan: false };
  }
  // the week, as soon as the round table's run for this player exists (and the guest has not saved one of their own)
  const plan = weekplan.planFor(name, lang);
  if (plan && (!t.plan || t.seed.plan)) { t.plan = plan; t.seed.plan = true; }
  save();
  return !same;
}
// the week a demo guest saved on #/roundtable ("Make this my week": web/src/player/me.js saveWeek, kept in the browser
// as sc.week) is sent here too, so the agent answers from the week the dashboard shows. null: back to the round
// table's week for the sample player. -> the week kept, or null
export function guestWeek(ctx, plan) {
  if (ctx.signedIn) return null; // an account's week is POST /api/account/plan
  const t = own(ctx), p = plan == null ? null : accounts.cleanPlan(plan);
  if (p) { t.plan = { ...p, at: Number.isFinite(plan.at) ? plan.at : Date.now() }; if (t.seed) t.seed.plan = false; }
  else if (plan == null) t.plan = null; // a seeded guest gets the round table's week again (weekOf, guestHome)
  save();
  return p ? t.plan : null;
}
function guestHome(ctx, lang) {
  const t = peek(ctx), s = skill.forAccount(ctx.me, ctx.matches);
  const plan = t.plan ?? (t.seed ? weekplan.planFor(t.seed.player, lang) : null);
  return { guest: true, player: t.player ?? null, matches: skill.withResults(ctx.matches),
    skill: { rating: s.rating, history: s.history, recent: s.history.slice(0, 5), waiting: s.waiting.length },
    plan, planPending: !!t.seed && !plan, games: play.mine(ctx.key).map(publicGame), seeded: t.seed ? { player: t.seed.player, at: t.seed.at, games: t.seed.games } : null };
}

// ---- HTTP ------------------------------------------------------------------------------------------------------------
const bodyOf = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 2e4) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch { ok({}); } }); });
const publicGame = (g) => g && ({ id: g.id, demo: true, status: g.status, req: g.req, date: g.date ?? null, start: g.start ?? null, end: g.end ?? null, venue: g.venue ?? null, local: g.local ?? null, court: g.court ?? null,
  seeded: !!g.seeded, awaitingResult: g.status === "confirmed" && !!g.end && new Date(`${g.date}T${g.end}`) < new Date(),
  cost: g.cost ?? null, feeEach: g.feeEach ?? null, players: (g.players ?? []).map((p) => ({ ...named(p), rating: +(+p.mu).toFixed(1), provisional: provisionalOf(p) })), teams: g.teams ?? null, holdUntil: g.holdUntil ?? null, result: g.result ?? null,
  answers: g.answers.map((a) => { const { name, zh } = named(a); return { name, ...(zh ? { zh } : {}), yes: a.yes, times: a.times, reason: a.reason, p: a.p }; }) });
// the hook for server.js: /api/agent/* and /api/play/*; true when it answered
export async function route(req, res, u, origins = []) {
  const p = u.pathname.replace(/\/$/, "");
  if (!p.startsWith("/api/agent/") && !p.startsWith("/api/play/")) return false; // not /api/players
  const o = req.headers.origin;
  const cors = o && origins.includes(o) ? { "access-control-allow-origin": o, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS", vary: "origin" } : {};
  let setCookie = null;
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...cors, ...(setCookie ? { "set-cookie": setCookie } : {}) }); res.end(JSON.stringify(body)); return true; };
  if (req.method === "OPTIONS") return send(204, {});
  // state changes only from this site, as accounts.js: a JSON body from a known or same-host origin
  if (req.method === "POST") {
    const h = req.headers["x-forwarded-host"] || req.headers.host;
    const sameHost = o && (() => { try { return new URL(o).host === h; } catch { return false; } })();
    if (!String(req.headers["content-type"] || "").startsWith("application/json")) return send(415, { error: "JSON body expected" });
    if (o && !sameHost && !origins.includes(o)) return send(403, { error: "origin not allowed" });
  } else if (req.method !== "GET") return send(405, { error: "method not allowed" });
  const ctx = who(req); setCookie = ctx.setCookie;
  const lang = (x) => (["zh-TW", "en"].includes(x) ? x : null);

  if (p === "/api/agent/thread" && req.method === "GET") return send(200, { thread: view(peek(ctx)) });
  if (p === "/api/agent/thread/clear" && req.method === "POST") return send(200, { thread: clear(ctx.key) });
  if (p === "/api/agent/jobs" && req.method === "GET") {
    const t = peek(ctx);
    if (db.threads[ctx.key] && settleJobs(t)) save();
    const zh = (lang(u.searchParams.get("lang")) || "zh-TW") === "zh-TW", jobs = [...(t.jobs || [])].reverse().map((j) => O.view(j, zh));
    return send(200, { jobs, running: jobs.filter((j) => j.state === "running").length, waiting: jobs.filter((j) => j.state === "waiting").length });
  }
  if (p === "/api/agent/home" && req.method === "GET") return send(200, ctx.signedIn ? { guest: false } : guestHome(ctx, lang(u.searchParams.get("lang")) || "zh-TW"));
  if (p === "/api/agent/home" && req.method === "POST") {
    const b = await bodyOf(req);
    if (ctx.signedIn) return send(200, { guest: false }); // an account's home is /api/account/home
    if (["A", "B"].includes(b?.side)) own(ctx).side = b.side;
    seed(ctx, b.player, b.matches, lang(b.lang) || "zh-TW");
    // the week this browser saved (sc.week), when it has one: a guest who saved it before the week was sent with it
    if (b.week && typeof b.week === "object") guestWeek(ctx, b.week);
    return send(200, guestHome(ctx, lang(b.lang) || "zh-TW"));
  }
  if (p === "/api/agent/week" && req.method === "POST") {
    const b = await bodyOf(req);
    if (ctx.signedIn) return send(409, { error: "Signed in: the week is POST /api/account/plan." });
    if (b.plan !== null && (typeof b.plan !== "object" || !accounts.cleanPlan(b.plan))) return send(400, { error: "plan: { event, goals, days }, or null" });
    return send(200, { plan: guestWeek(ctx, b.plan) });
  }
  // side: the sample player a guest picked ("A" | "B"), kept on its thread; an account's claimed side wins
  const pickSide = (b) => { if (["A", "B"].includes(b?.side)) { own(ctx).side = b.side; if (!ctx.signedIn || !ctx.side) ctx.side = b.side; } };
  // the chat never answers empty: over the shield's limits (req.shieldBusy, safety/shield.js) or on an error it says
  // so in a normal reply (200, busy: true, retryAfter). Nothing is stored for a busy request (nor a thread made).
  const soft = (b, kind) => {
    const t = peek(ctx), zh = zhOf(String(b.text || ""), lang(b.lang)) || (!b.text && lang(b.lang) === "zh-TW");
    const text = kind === "busy" ? say(zh, "太多人同時使用，請稍等幾秒再試。", "Busy right now, try again in a few seconds.") : say(zh, "出了點問題，請再試一次。", "Something went wrong. Please try again.");
    const at = Date.now(), msgs = [...(b.text ? [{ id: "m-" + at, role: "user", text: String(b.text).slice(0, 1000), cards: [], at }] : []), { id: "m-" + (at + 1), role: "agent", text, cards: [], at, [kind]: true }];
    return send(200, { reply: { text, cards: [] }, thread: { id: t.id, messages: [...t.messages.slice(-SHOW + msgs.length), ...msgs] }, intent: null, [kind]: true, retryAfter: req.shieldBusy?.retry ?? 3 });
  };
  if ((p === "/api/agent/message" || p === "/api/agent/action") && req.method === "POST") {
    const b = await bodyOf(req);
    if (req.shieldBusy) return soft(b, "busy");
    pickSide(b);
    try {
      if (p === "/api/agent/message") return send(200, await message(ctx, b.text, lang(b.lang), b.context));
      const [code, out] = await action(ctx, b.cardId, String(b.action || ""), b.data || {}, lang(b.lang)); return send(code, out);
    } catch (e) {
      // the model turned away at its gate (llm.js: too many players at once): "busy, try again", not an error
      if (isBusy(e)) return soft(b, "busy");
      console.error("agent:", e?.stack || e); return soft(b, "error");
    }
  }

  if (p === "/api/play/club" && req.method === "GET") { const l = lang(u.searchParams.get("lang")) || "en"; return send(200, { simulated: true, members: MEMBERS.map((m) => publicMember(m, l)), areas: Object.entries(AREAS).map(([id, a]) => ({ id, zh: a.zh, en: a.en })) }); }
  if (p === "/api/play/games" && req.method === "GET") return send(200, { games: play.mine(ctx.key).map(publicGame) });
  if (p === "/api/play/request" && req.method === "POST") {
    const b = await bodyOf(req), req0 = play.parse(String(b.text || ""));
    if (Number.isInteger(b.need)) req0.need = Math.max(1, Math.min(req0.format === "singles" ? 1 : 3, b.need));
    return send(200, { req: req0, game: publicGame(play.request(host(ctx), req0)) });
  }
  const gm = /^\/api\/play\/game\/(g[0-9a-f]{8})(?:\/(confirm|decline|result))?$/.exec(p);
  if (gm && !gm[2] && req.method === "GET") { const g = play.get(gm[1]); return g && g.host === ctx.key ? send(200, { game: publicGame(g) }) : send(404, { error: "No such game." }); }
  if (gm && gm[2] && req.method === "POST") {
    const b = await bodyOf(req);
    if (gm[2] === "result") {
      const g = play.get(gm[1]); if (!g || g.host !== ctx.key) return send(404, { error: "No such game." });
      if (typeof b.won !== "boolean") return send(400, { error: "Say whether you won (won: true or false)." });
      const out = record(ctx, own(ctx), g, b.won, b.score ? scoreIn(String(b.score)) : null, false);
      save(); return out.cards.length ? send(200, { game: publicGame(play.get(g.id)), skill: out.cards[1] }) : send(409, { error: out.text });
    }
    const [code, out] = gm[2] === "confirm" ? play.confirm(gm[1], ctx.key) : play.decline(gm[1], ctx.key);
    return send(code, out.game ? { ...out, game: publicGame(out.game) } : out);
  }
  return send(404, { error: "not found" });
}
