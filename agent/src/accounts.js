// Accounts on this station: sign up, sign in and out, a session cookie, and the link to the player store.
// An account holds only what signing in needs (username, scrypt hash, sessions) and the id of its player in store.js;
// the display name, the athlete it coaches and the language live on that player, like a Telegram player's do.
// "Delete my data" is /forget for the web: the player, its linked Telegram chat and the account itself go, and with
// them the agent thread, the 約球 games, the uploads, the trace runs and the feedback (remove, useForget).
// Facebook and Instagram sign-in (oauth.js) keep only the provider's id, name and picture URL on the account.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import * as atomic from "./atomic.js";
import * as store from "./store.js";
import * as oauth from "./oauth.js";
import { untrusted } from "./safety/guard.js";

const FILE = path.resolve(process.env.ACCOUNTS_FILE || "data/accounts.json");
const COOKIE = "sc_session";
const SESSION_DAYS = 30, LINK_MIN = 30;
// failed sign-ins in 15 minutes before a pause: 5 per username; 20 per address (a club shares one address)
const LIMIT = { tries: 5, windowMs: 15 * 60000 }, IP_LIMIT = { tries: 20, windowMs: 15 * 60000 };
const SIGNUPS = { tries: 10, windowMs: 60 * 60000 }; // new accounts per address
const scrypt = promisify(crypto.scrypt);
const KEY = { N: 16384, r: 8, p: 1, len: 64 };

// written atomically with a backup (atomic.js): a damaged file is loaded from accounts.json.bak instead of crashing
let db = atomic.readJson(FILE, () => ({ users: {}, sessions: {} }));
const save = (opts) => atomic.writeSync(FILE, JSON.stringify(db, null, 1), opts);

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hashPw = async (pw, salt) => (await scrypt(pw, Buffer.from(salt, "hex"), KEY.len, { N: KEY.N, r: KEY.r, p: KEY.p })).toString("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const DUMMY = { salt: "00".repeat(16), hash: "00".repeat(KEY.len) }; // unknown users cost the same time as known ones
const byName = (u) => Object.values(db.users).find((x) => x.username === u);

// rate limits: failures in a sliding window, kept in memory (a restart forgets them, which is fine for a station)
const hits = new Map();
function limited(key, { tries, windowMs }) {
  const now = Date.now(), h = (hits.get(key) || []).filter((t) => now - t < windowMs);
  hits.set(key, h);
  return h.length >= tries ? Math.ceil((windowMs - (now - h[0])) / 1000) : 0;
}
const hit = (key) => hits.set(key, [...(hits.get(key) || []), Date.now()]);

export const USERNAME = /^[a-z0-9._-]{3,32}$/;
export const ATHLETES = { A: "JEON Hyeok Jin", B: "WANG Po Wei" }; // the analysed sample match (matches.json, match 0)
const LANGS = ["en", "zh-TW"];
const HANDS = ["right", "left"], LEVELS = ["club", "school", "elite"];

function view(u) {
  const p = store.get(u.player) || {};
  const tg = u.telegram ? store.get(u.telegram) : null;
  return {
    id: u.id, username: u.username, created: u.created, name: p.name ?? u.username, athlete: p.athlete ?? null,
    lang: p.prefs?.lang ?? "en", player: u.player, hand: p.hand ?? null, level: p.level ?? null, club: p.club ?? null, matches: (u.matches || []).length,
    password: !!u.hash, logins: oauth.linked(u), // Facebook / Instagram sign-ins on this account (oauth.js)
    telegram: { linked: !!u.telegram, name: tg?.name ?? null, code: u.link && u.link.exp > Date.now() ? u.link.code : null, expires: u.link?.exp ?? null },
    messenger: { linked: !!u.messenger }, // the same link code works in Messenger (channels/messenger.js) when it is set up
    admin: adminUser(u), // may approve the coaches' rules and run the Lab (ADMIN_USERS); the web app goes read-only otherwise
  };
}

// ---- who may change what everyone shares ------------------------------------------------------------------------------
// The Lab (approving, retiring and rolling back the coaches' rules, research and reflection runs), the Telegram plan
// push and the reminders change things for every player, so they need an admin: an account whose username is listed
// in ADMIN_USERS (comma-separated, set in .env; unset means no account is one), or the station itself, a request
// from this machine that did not come through Caddy (Caddy always adds X-Forwarded-For), as the clock and tests make.
const adminNames = () => new Set(String(process.env.ADMIN_USERS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
const adminUser = (u) => !!u && adminNames().has(u.username);
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const fromStation = (req) => LOOPBACK.has(req.socket?.remoteAddress) && !req.headers["x-forwarded-for"] && !req.headers.forwarded && !req.headers["x-real-ip"];
export const isAdmin = (req, me = userOf(req)) => fromStation(req) || adminUser(me);
// state changes only from this site: a JSON body (which forces a CORS preflight) from a known or same-host origin.
// Returns null when the request may go on, or [status, { error }]. server.js applies it to its own POST routes too.
export function sameSite(req, origins = []) {
  const o = req.headers.origin, host = req.headers["x-forwarded-host"] || req.headers.host;
  const sameHost = o && (() => { try { return new URL(o).host === host; } catch { return false; } })();
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) return [415, { error: "JSON body expected" }];
  if (o && !sameHost && !origins.includes(o)) return [403, { error: "origin not allowed" }];
  return null;
}

async function signup({ username, password, name, lang }) {
  username = String(username || "").trim().toLowerCase();
  if (!USERNAME.test(username)) return [400, { error: "Username: 3 to 32 characters, letters, digits, dot, dash or underscore." }];
  if (String(password || "").length < 8) return [400, { error: "Password: at least 8 characters." }];
  if (String(password).length > 200) return [400, { error: "Password: at most 200 characters." }];
  if (byName(username)) return [409, { error: "That username is taken." }];
  const id = crypto.randomUUID(), salt = crypto.randomBytes(16).toString("hex");
  const u = { id, username, salt, hash: await hashPw(String(password), salt), player: `web:${id}`, created: Date.now(), telegram: null, link: null };
  // the player lives in the same store as Telegram players; athlete is set on the account page
  store.link(u.player, String(name || username).trim().slice(0, 60) || username);
  store.update(u.player, (p) => { p.athlete = null; p.source = "web"; p.prefs.lang = LANGS.includes(lang) ? lang : "en"; }); // the language the page was in
  db.users[id] = u; save();
  return [201, u];
}

async function signin({ username, password }, ip) {
  username = String(username || "").trim().toLowerCase();
  const wait = Math.max(limited("u:" + username, LIMIT), limited("ip:" + ip, IP_LIMIT));
  if (wait) return [429, { error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.`, retryAfter: wait }];
  const u = byName(username), rec = u?.hash ? u : DUMMY;
  const ok = same(await hashPw(String(password || ""), rec.salt), rec.hash) && !!u?.hash;
  if (!ok) { hit("u:" + username); hit("ip:" + ip); return [401, { error: "Wrong username or password." }]; }
  hits.delete("u:" + username);
  return [200, u];
}

function newSession(u) {
  const token = crypto.randomBytes(32).toString("base64url");
  db.sessions[sha(token)] = { uid: u.id, exp: Date.now() + SESSION_DAYS * 864e5 };
  for (const [k, s] of Object.entries(db.sessions)) if (s.exp < Date.now()) delete db.sessions[k];
  save(); return token;
}
const tokenOf = (req) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1];
export function userOf(req) {
  const t = tokenOf(req), s = t && db.sessions[sha(t)];
  if (!s || s.exp < Date.now() || !db.users[s.uid]) return null;
  return db.users[s.uid];
}
const cookie = (req, token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted ? "; Secure" : ""}`;

// a code the player sends to the bot as /link CODE; the bot then calls claimLink (6 characters, no look-alikes)
function linkCode(u) {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  u.link = { code: Array.from(crypto.randomBytes(6), (b) => A[b % A.length]).join(""), exp: Date.now() + LINK_MIN * 60000 };
  save(); return u.link;
}
// channel: "telegram" (the bot's /link) or "messenger" (channels/messenger.js, the same code)
export function claimLink(code, chatId, channel = "telegram") {
  const u = Object.values(db.users).find((x) => x.link && x.link.code === String(code).trim().toUpperCase() && x.link.exp > Date.now());
  if (!u) return null;
  u[channel === "messenger" ? "messenger" : "telegram"] = String(chatId); u.link = null; save();
  return view(u);
}

// everything stored about this person: the web player, the linked Telegram and Messenger players, the account and its
// sessions here; then what the other stores keep under the account (useForget: server.js plugs in the agent thread,
// the 約球 games, the uploads, the trace and the feedback, so this file and its tests need none of those stores).
// The account is gone before the others run; a store that fails is logged and the rest still run.
const forgetters = [];
export const useForget = (fn) => { forgetters.push(fn); };
export async function remove(u) {
  for (const id of [u.player, u.telegram, u.messenger].filter(Boolean)) store.forget(id);
  for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k];
  delete db.users[u.id]; save({ scrub: true }); // nor in accounts.json.bak
  for (const fn of forgetters) { try { await fn(u); } catch (e) { console.error(`accounts: deleting ${u.id}: ${e.message || e}`); } }
}

// ---- the player's own matches ------------------------------------------------------------------------------
// Like claiming your shirt number on a team video: the account keeps a list of the matches it plays in, each one a
// match id as the web app opens it (?m=<id>: "sample" for the sample file, or a perception upload u-YYYYMMDD-xxxxxx),
// the index of the match in that file and the side the player is on (A, B, or null until they say which). Uploads made
// while signed in are added by watchUpload; the web app adds sample matches and sets the side.
const MID = /^[a-z0-9-]{1,48}$/, MAX_MATCHES = 200;
function claim(u, b, source = "web") {
  if (!b || typeof b !== "object") return null;
  const m = String(b?.m ?? ""), i = Number.isInteger(b?.i) ? b.i : 0;
  if (!MID.test(m) || i < 0 || i > 99) return null;
  const list = (u.matches ||= []), side = ["A", "B"].includes(b.side) ? b.side : null;
  let x = list.find((y) => y.m === m && y.i === i);
  if (!x) { if (list.length >= MAX_MATCHES) return null; x = { m, i, side: null, title: null, source, added: Date.now() }; list.push(x); }
  if (side) x.side = side;
  if (typeof b.title === "string" && b.title.trim()) {
    x.title = b.title.trim().slice(0, 120);
    // a title is an uploaded file's name or a player's note: dropped if Prompt Guard 2 says it instructs a model
    const t = x.title; untrusted(t, { what: "match title" }).then((bad) => { if (bad && x.title === t) { x.title = null; save(); } }, () => {});
  }
  save(); return x;
}
const unclaim = (u, b) => { const n = (u.matches || []).length; u.matches = (u.matches || []).filter((y) => !(y.m === String(b?.m) && y.i === (Number.isInteger(b?.i) ? b.i : 0))); if (u.matches.length !== n) save(); return u.matches.length !== n; };
export const matchesOf = (u) => u.matches || [];
// The upload hook for server.js, called before the perception route: when a signed-in player uploads a match video,
// the job id the perception route answers with becomes one of their matches. It only reads the answer.
export function watchUpload(req, res, u) {
  if (req.method !== "POST" || u.pathname.replace(/\/$/, "") !== "/api/perception") return;
  const me = userOf(req); if (!me) return;
  const end = res.end.bind(res);
  res.end = (body, ...rest) => {
    try { const j = res.statusCode === 200 && body ? JSON.parse(String(body)) : null; if (j?.id) claim(me, { m: j.id, i: 0, title: u.searchParams.get("name") || null }, "upload"); } catch { /* not JSON: nothing to add */ }
    return end(body, ...rest);
  };
}
// the court bookings the player holds, from the booking agent's venue (venue.upcoming); server.js plugs it in
let bookingsOf = () => [];
export const useBookings = (fn) => { bookingsOf = fn; };
// the skill rating (skill.js: api for /api/account/skill*, summary for the home page); server.js plugs it in
let skill = null;
export const useSkill = (s) => { skill = s; };
// the matches with their result from the player's side (skill.withResults: { games: [[me, opp]], won, final }), when the data has a score
const listed = (u) => { try { return skill?.withResults ? skill.withResults(matchesOf(u)) : matchesOf(u); } catch { return matchesOf(u); } };
// a week's plan as the round table agreed it: goals and seven days of blocks, kept on the store player like a Telegram one
export function cleanPlan(b) {
  const str = (v, n) => String(v ?? "").slice(0, n);
  const days = Array.isArray(b?.days) ? b.days.slice(0, 7).map((d) => ({ d: str(d?.d, 12), kind: str(d?.kind, 20), min: Number.isFinite(d?.min) ? d.min : 0,
    blocks: (Array.isArray(d?.blocks) ? d.blocks : []).slice(0, 8).map((x) => [str(x?.[0], 20), Number.isFinite(x?.[1]) ? x[1] : 0, str(x?.[2], 300)]) })) : [];
  const goals = Array.isArray(b?.goals) ? b.goals.slice(0, 6).map((g) => (typeof g === "string" ? { text: str(g, 300) } : { owner: str(g?.owner, 20), text: str(g?.text, 300) })) : [];
  return days.length || goals.length ? { event: str(b?.event, 120), goals, days } : null;
}

const bodyOf = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 6e4) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch { ok({}); } }); });
const ipOf = (req) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";

// what oauth.js needs from the accounts: find the account a provider id belongs to, make a new one (no password), sign in
const oauthAcc = {
  users: () => db.users, save, remove, me: (req) => userOf(req), deletions: () => (db.deletions ||= {}),
  find: (provider, id) => Object.values(db.users).find((x) => x.oauth?.[provider]?.id === id) || null,
  signIn: (req, user) => cookie(req, newSession(user), SESSION_DAYS * 86400),
  create({ provider, profile, lang }) {
    const id = crypto.randomUUID(), pre = provider === "facebook" ? "fb" : "ig";
    let username; do username = `${pre}-${crypto.randomBytes(4).toString("hex")}`; while (byName(username));
    const u = { id, username, salt: null, hash: null, player: `web:${id}`, created: Date.now(), telegram: null, link: null, oauth: { [provider]: profile } };
    store.link(u.player, profile.name || username);
    store.update(u.player, (pl) => { pl.athlete = null; pl.source = provider; pl.prefs.lang = LANGS.includes(lang) ? lang : "en"; });
    db.users[id] = u; save(); return u;
  },
};

// The route hook for server.js: handles /api/account/* and returns true, or returns false for anything else.
// Same origin in production (/gw behind Caddy); in development the Vite proxy keeps it same origin too, and a
// listed origin may also call it directly with credentials.
export async function route(req, res, u, origins = []) {
  if (!u.pathname.startsWith("/api/account")) return false;
  const o = req.headers.origin;
  const cors = o && origins.includes(o) ? { "access-control-allow-origin": o, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS", vary: "origin" } : {};
  const send = (code, body, extra = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...cors, ...extra }); res.end(JSON.stringify(body)); return true; };
  if (req.method === "OPTIONS") return send(204, {});
  if (await oauth.route(req, res, u, oauthAcc)) return true; // Facebook / Instagram sign-in (oauth.js)
  // state changes only from this site (sameSite above)
  if (req.method === "POST") { const no = sameSite(req, origins); if (no) return send(...no); }
  else if (req.method !== "GET") return send(405, { error: "method not allowed" });

  const p = u.pathname.replace(/\/$/, ""), me = userOf(req);
  const signedIn = (user, code = 200) => send(code, { user: view(user) }, { "set-cookie": cookie(req, newSession(user), SESSION_DAYS * 86400) });
  if (p === "/api/account" && req.method === "GET") return send(200, { user: me ? view(me) : null, athletes: ATHLETES });
  if (p === "/api/account/signup" && req.method === "POST") {
    const ip = ipOf(req), wait = limited("su:" + ip, SIGNUPS);
    if (wait) return send(429, { error: `Too many new accounts from here. Try again in ${Math.ceil(wait / 60)} min.` });
    const [code, r] = await signup(await bodyOf(req));
    if (code !== 201) return send(code, r);
    hit("su:" + ip); return signedIn(r, 201);
  }
  if (p === "/api/account/signin" && req.method === "POST") {
    const [code, r] = await signin(await bodyOf(req), ipOf(req));
    return code === 200 ? signedIn(r) : send(code, r, r.retryAfter ? { "retry-after": String(r.retryAfter) } : {});
  }
  if (p === "/api/account/signout" && req.method === "POST") {
    const t = tokenOf(req); if (t && db.sessions[sha(t)]) { delete db.sessions[sha(t)]; save(); }
    return send(200, { user: null }, { "set-cookie": cookie(req, "", 0) });
  }
  if (!me) return send(401, { error: "Sign in first." });
  if (p === "/api/account/profile" && req.method === "POST") {
    const b = await bodyOf(req);
    store.update(me.player, (pl) => {
      if (typeof b.name === "string" && b.name.trim()) pl.name = b.name.trim().slice(0, 60);
      if ("athlete" in b) pl.athlete = b.athlete in ATHLETES ? b.athlete : null;
      if (LANGS.includes(b.lang)) pl.prefs.lang = b.lang;
      if ("hand" in b) pl.hand = HANDS.includes(b.hand) ? b.hand : null;
      if ("level" in b) pl.level = LEVELS.includes(b.level) ? b.level : null;
      if (typeof b.club === "string") pl.club = b.club.trim().slice(0, 60) || null;
    });
    return send(200, { user: view(me) });
  }
  // the personal home: the player's matches, this week's plan and their court bookings
  if (p === "/api/account/home" && req.method === "GET") {
    const pl = store.get(me.player);
    let bookings = []; try { bookings = (bookingsOf([me.player, me.telegram].filter(Boolean)) || []).slice(0, 10); } catch { /* the venue is optional */ }
    let rating = null; try { rating = skill ? skill.summary(me, matchesOf(me)) : null; } catch { /* the rating is optional */ }
    return send(200, { user: view(me), matches: listed(me), plan: pl?.plan ?? null, bookings, skill: rating });
  }
  // the skill rating: GET /api/account/skill, POST /api/account/skill/result, POST /api/account/skill/result/remove
  if (p.startsWith("/api/account/skill") && skill) { const [code, out] = await skill.api(me, { method: req.method, path: p, body: req.method === "POST" ? await bodyOf(req) : null, matches: matchesOf(me) }); return send(code, out); }
  if (p === "/api/account/matches" && req.method === "GET") return send(200, { matches: listed(me) });
  if (p === "/api/account/matches" && req.method === "POST") {
    const b = await bodyOf(req), list = Array.isArray(b.matches) ? b.matches.slice(0, 20) : [b];
    const added = list.map((x) => claim(me, x)).filter(Boolean);
    return added.length ? send(200, { matches: listed(me) }) : send(400, { error: "A match id (m), its index (i) and a side (A or B) are expected." });
  }
  if (p === "/api/account/matches/remove" && req.method === "POST") return send(unclaim(me, await bodyOf(req)) ? 200 : 404, { matches: listed(me) });
  if (p === "/api/account/plan" && req.method === "POST") {
    const b = await bodyOf(req), plan = b.plan === null ? null : cleanPlan(b.plan);
    if (b.plan !== null && !plan) return send(400, { error: "A plan with goals or days is expected." });
    if (plan) store.setPlan(me.player, plan); else store.update(me.player, (pl) => { pl.plan = null; });
    return send(200, { plan: store.get(me.player)?.plan ?? null });
  }
  if (p === "/api/account/telegram" && req.method === "POST") { linkCode(me); return send(200, { user: view(me) }); }
  if (p === "/api/account/telegram/unlink" && req.method === "POST") { me.telegram = null; me.link = null; save(); return send(200, { user: view(me) }); }
  // remove a Facebook or Instagram sign-in, as long as the account can still be signed in to another way
  const un = p.match(/^\/api\/account\/oauth\/(facebook|instagram)\/unlink$/);
  if (un && req.method === "POST") {
    if (!me.oauth?.[un[1]]) return send(404, { error: "Not linked." });
    if (!me.hash && Object.keys(me.oauth).length < 2) return send(409, { error: "This is the only way into this account." });
    delete me.oauth[un[1]]; save(); return send(200, { user: view(me) });
  }
  if (p === "/api/account/delete" && req.method === "POST") {
    const b = await bodyOf(req);
    if (!me.hash) { // made through Facebook or Instagram: typing the username confirms
      if (String(b.confirm || "").trim().toLowerCase() !== me.username) return send(400, { error: "Type your username to confirm; nothing was deleted." });
    } else {
      const [code, r] = await signin({ username: me.username, password: b.password }, ipOf(req));
      if (code !== 200) return send(code, code === 401 ? { error: "Wrong password; nothing was deleted." } : r);
    }
    await remove(me);
    return send(200, { deleted: true, user: null }, { "set-cookie": cookie(req, "", 0) });
  }
  return send(404, { error: "not found" });
}
