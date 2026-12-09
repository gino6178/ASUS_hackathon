// The gateway's shield, before any route: who is asking, how often and how big, so one client cannot wear the station
// down with requests that each look fine (the guards then never have to queue behind a flood).
//   Who: Caddy (server/l4.sh) is the only thing in front, on the same machine, so the client is the first address of
//   X-Forwarded-For when the request comes from loopback; from anywhere else the header is ignored. A request from
//   loopback without that header is the station itself (tests, load simulations, the Telegram bot): not limited.
//   IPv6 counts by its /64.
//   How often: token buckets per client and class (SHIELD_* to change a rate):
//     all      every request                                               600 a minute
//     heavy    a request that starts model work (chat, a card's action,     120 in 10 minutes
//              round table, voice, a video upload, document search, research
//              and reflection runs)
//   and at most 40 requests open at once per client. Over a limit: 429 with Retry-After.
//   A client is its cookie when the server issued it (one person in a browser), else its address: an sc_session
//   cookie of a live session (accounts.js), or an sc_guest cookie that carries this server's signature (signGuest
//   below). Any other cookie value counts for nothing, so a script that makes up a new cookie for every request is
//   still one address. Many people share one address at a venue (a NAT), so the address as a whole has a higher
//   ceiling (SHIELD_IP_*): every request from it counts there too, 6000 a minute, 1200 model requests in 10 minutes (a judging room or club behind one NAT shares it; signed guest cookies carry the per-person limit)
//   (one every 2 s: 20 people each sending a message every 40 s) and 200 open. A client without a cookie keeps the
//   per-client limits on its address, so one cookieless client is held as before. SHIELD_COOKIE=off keys on the
//   address alone.
//   The chat (POST /api/agent/message and /api/agent/action) is never refused here: over a limit, the request goes on
//   marked req.shieldBusy = { retry } and the chat answers 200 with a short "busy, try again in a few seconds" reply
//   (agent/agent.js), so the app never shows an empty answer.
//   How big: a JSON body over 1 MB is refused (413) before it is read; uploads keep their own limits.
// SHIELD=off turns it off. Ported from Serve (github.com/gino6178/serve-meta-hackathon, agent/src/safety/shield.js,
// MIT, the same author), with ShuttleCoach's routes and its proxy.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { userOf } from "../accounts.js";

const env = (k, d) => +(process.env[k] || d);
export const RATES = { all: { n: env("SHIELD_ALL", 600), per: 60e3 }, heavy: { n: env("SHIELD_HEAVY", 120), per: 600e3 },
  ipAll: { n: env("SHIELD_IP_ALL", 6000), per: 60e3 }, ipHeavy: { n: env("SHIELD_IP_HEAVY", 1200), per: 600e3 } };
export const OPEN_MAX = env("SHIELD_OPEN", 40), OPEN_IP = env("SHIELD_IP_OPEN", 200), JSON_MAX = env("SHIELD_JSON_MAX", 1 << 20);
// limited: refused (429) · busy: a chat request answered "busy" instead · by: which limit, the last hour's count
export const stats = { limited: 0, tooBig: 0, tooMany: 0, busy: 0, by: {}, since: Date.now() };
const note = (why) => { stats.by[why] = (stats.by[why] || 0) + 1; };

const loopback = (a) => /^(127\.|::1$|::ffff:127\.)/.test(a || "");
// the client's address, or null for the station itself
export function clientOf(req) {
  const peer = req.socket?.remoteAddress || "", fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  if (loopback(peer) && !fwd) return null;
  let ip = (loopback(peer) && fwd ? fwd : peer).replace(/^::ffff:/, "");
  if (ip.includes(":")) ip = prefix64(ip);
  return ip;
}
function prefix64(ip) {
  const [head, tail = ""] = ip.split("%")[0].split("::"), h = head ? head.split(":") : [], t = ip.includes("::") && tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return full.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(":") + "::/64";
}

// the requests that start model work: these POSTs (a card's action can start a coach's job), and a document search
// by any method (the embedder and the reranker on the GPU)
const HEAVY = [/^\/api\/chat$/, /^\/api\/agent\/message$/, /^\/api\/agent\/action$/, /^\/api\/roundtable$/, /^\/api\/voice\/transcribe$/, /^\/api\/perception\/?$/, /^\/api\/research\/run$/, /^\/api\/evolve\/run$/, /^\/api\/remind$/];
const HEAVY_ANY = [/^\/api\/rag\/search$/];
export const classesOf = (method, p) => ((method === "POST" && HEAVY.some((r) => r.test(p))) || HEAVY_ANY.some((r) => r.test(p)) ? ["all", "heavy"] : ["all"]);

const buckets = new Map(), open = new Map();
// takes one from each bucket the request falls in; { ok: false, retry } when one is empty
export function take(keys, now = Date.now()) {
  const got = keys.map(([cls, who]) => {
    const r = RATES[cls], k = `${cls}|${who}`, b = buckets.get(k) || { t: r.n, at: now };
    b.t = Math.min(r.n, b.t + ((now - b.at) * r.n) / r.per); b.at = now;
    return { k, b, r };
  });
  const empty = got.find((g) => g.b.t < 1);
  if (empty) return { ok: false, retry: Math.ceil(((1 - empty.b.t) * empty.r.per) / empty.r.n / 1000), which: empty.k.split("|")[0] };
  for (const g of got) { g.b.t -= 1; buckets.set(g.k, g.b); }
  return { ok: true };
}
export function sweep(now = Date.now()) {
  for (const [k, b] of buckets) { const r = RATES[k.split("|")[0]]; if (b.t + ((now - b.at) * r.n) / r.per >= r.n) buckets.delete(k); }
  for (const [k, n] of open) if (n <= 0) open.delete(k);
}
setInterval(sweep, 60e3).unref();

// ---- the guest cookie, signed ----
// A guest's id is random (16 bytes); its sc_guest cookie is "<id>.<signature>", the signature an HMAC-SHA256 of the id
// under a secret made once on this station (GUEST_KEY_FILE, by default guest_key next to AGENT_FILE in the gateway's
// data folder; never in .env, and never sent anywhere). agent/agent.js issues it; this file and agent.js check it.
// A cookie from before the signature ("<id>" alone) is still read here as { signed: false }: agent.js keeps it only
// when that guest's thread exists, and then issues the signed one.
const ID = /^[A-Za-z0-9_-]{16,40}$/, SIGNED = /^([A-Za-z0-9_-]{16,40})\.([A-Za-z0-9_-]{22})$/;
const keyFile = () => path.resolve(process.env.GUEST_KEY_FILE || path.join(path.dirname(path.resolve(process.env.AGENT_FILE || "data/agent_threads.json")), "guest_key"));
let secret = null;
function guestKey() {
  if (secret) return secret;
  const f = keyFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  // made once ("wx": never over one that exists, so two processes starting together end up with the same key)
  try { fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }); } catch (e) { if (e.code !== "EEXIST") throw e; }
  const k = fs.readFileSync(f, "utf8").trim();
  if (k.length < 32) throw new Error(`the guest key in ${f} is too short`);
  return (secret = Buffer.from(k));
}
const mac = (id) => crypto.createHmac("sha256", guestKey()).update(`sc_guest:${id}`).digest("base64url").slice(0, 22);
// the cookie value for a guest id
export const signGuest = (id) => `${id}.${mac(id)}`;
// a guest cookie's value read: { id, signed: true } (issued here), { id, signed: false } (a cookie from before the
// signature, or one made up: the caller decides), or null (not a guest id at all)
export function guestOf(v) {
  v = String(v ?? "");
  const m = SIGNED.exec(v);
  if (m) { const want = Buffer.from(mac(m[1])), got = Buffer.from(m[2]); return want.length === got.length && crypto.timingSafeEqual(want, got) ? { id: m[1], signed: true } : null; }
  return ID.test(v) ? { id: v, signed: false } : null;
}
export const newGuestId = () => crypto.randomBytes(16).toString("base64url");

// the person behind a request (hashed), or null: a live session's cookie, or a guest cookie this server signed
const SESSION = /(?:^|;\s*)sc_session=([A-Za-z0-9_-]{16,64})(?:;|$)/, GUEST = /(?:^|;\s*)sc_guest=([A-Za-z0-9_.-]{16,64})(?:;|$)/;
const hash = (v) => { let h = 2166136261; for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + v.length; };
export function cookieOf(req) {
  if (process.env.SHIELD_COOKIE === "off") return null;
  const c = String(req.headers?.cookie || ""), s = SESSION.exec(c);
  if (s) { try { if (userOf(req)) return `c:${hash(s[1])}`; } catch { /* no accounts here: not a client */ } }
  const g = GUEST.exec(c);
  if (g) { try { const x = guestOf(g[1]); if (x?.signed) return `c:${hash(x.id)}`; } catch { /* no key: not a client */ } }
  return null;
}
// the chat: answered "busy" instead of refused
const SOFT = [/^\/api\/agent\/message$/, /^\/api\/agent\/action$/];

// the hook for server.js: true when the request was answered here (refused), false to go on
export function check(req, res, u) {
  if (process.env.SHIELD === "off") return false;
  const ip = clientOf(req);
  if (!ip) return false;
  const who = cookieOf(req) ?? ip, soft = req.method === "POST" && SOFT.some((r) => r.test(u.pathname));
  const refuse = (code, body, headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); return true; };
  const busy = (retry, why) => { stats.busy++; note(why); req.shieldBusy = { retry }; return false; };
  const len = +(req.headers["content-length"] || 0);
  if (len > JSON_MAX && /json/i.test(req.headers["content-type"] || "")) { stats.tooBig++; return refuse(413, { error: "That request is too big." }); }
  if ((open.get(who) || 0) >= OPEN_MAX || (open.get(`ip:${ip}`) || 0) >= OPEN_IP) {
    const why = (open.get(who) || 0) >= OPEN_MAX ? "open" : "ipOpen";
    if (soft) return busy(5, why);
    stats.tooMany++; note(why); return refuse(429, { error: "Too many requests at once from here. Try again in a moment." }, { "retry-after": "5" });
  }
  const cls = classesOf(req.method, u.pathname);
  // the client's own buckets (its cookie, or its address without one) and the address's ceiling
  const t = take([...cls.map((c) => [c, who]), ...cls.map((c) => [c === "all" ? "ipAll" : "ipHeavy", ip])]);
  if (!t.ok) {
    if (soft) return busy(t.retry, t.which);
    stats.limited++; note(t.which); return refuse(429, { error: `Slow down: too many requests. Try again in ${t.retry} s.`, retryAfter: t.retry }, { "retry-after": String(t.retry) });
  }
  for (const k of [who, `ip:${ip}`]) open.set(k, (open.get(k) || 0) + 1);
  let done = false;
  const end = () => { if (!done) { done = true; for (const k of [who, `ip:${ip}`]) open.set(k, (open.get(k) || 1) - 1); } };
  res.on("finish", end); res.on("close", end);
  return false;
}
// for /api/safety: the counters and the limits
export const state = () => ({ on: process.env.SHIELD !== "off", byCookie: process.env.SHIELD_COOKIE !== "off", rates: RATES, open: { client: OPEN_MAX, ip: OPEN_IP }, ...stats, buckets: buckets.size });
