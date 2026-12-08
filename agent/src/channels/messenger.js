// Facebook Messenger: the same coaching staff as the Telegram bot (telegram.js), through a Facebook Page on the
// Messenger Platform. Messenger calls the gateway's webhook (/webhook/messenger, behind Caddy at /gw/webhook/messenger)
// with each message, signed with the app secret over the raw body; replies go out through the Send API.
// Off unless all three are set in agent/.env (then GET /api/messenger says enabled):
//   MESSENGER_PAGE_TOKEN    the Page access token
//   MESSENGER_APP_SECRET    the Meta app's secret: every webhook call's X-Hub-Signature-256 is checked against it
//   MESSENGER_VERIFY_TOKEN  any string, entered again when the webhook is set up in the app dashboard
//   MESSENGER_PAGE_NAME     shown on the status page (optional); MESSENGER_API the Graph API base (tests: a mock)
// A Messenger chat is player "m:<page-scoped id>" in the store. Players link it to their web account with the same
// 6-character code as Telegram ("/link CODE"); /forget deletes what the station keeps about the chat. Messages are
// checked by the safety guards like Telegram's; a voice note is heard on this station when VOICE=on (media/asr.js).
// Ported from Serve (github.com/gino6178/serve-meta-hackathon, agent/src/channels/messenger.js, MIT, the same
// author): the webhook check, the signature, the Send API, message parts and the de-duplication are Serve's; the
// conversation is ShuttleCoach's own (coach.js, life.js, booking.js).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import * as life from "../life.js";
import * as booking from "../booking.js";
import * as evolve from "../evolve.js";
import * as trace from "../trace.js";
import { reply, learn, COACHES } from "../coach.js";
import { background } from "../llm.js";
import * as guard from "../safety/guard.js";

const env = (k) => process.env[k] || "";
const API = () => (process.env.MESSENGER_API || "https://graph.facebook.com/v21.0").replace(/\/$/, "");
// voice notes and files are downloaded only from Facebook's own file servers (MESSENGER_FILE_RX overrides, for tests)
const FILES = () => new RegExp(process.env.MESSENGER_FILE_RX || "^https://([a-z0-9-]+\\.)*(fbcdn\\.net|fbsbx\\.com)/");
export const enabled = () => !!(env("MESSENGER_PAGE_TOKEN") && env("MESSENGER_APP_SECRET") && env("MESSENGER_VERIFY_TOKEN"));
export const state = { page: process.env.MESSENGER_PAGE_NAME || null, error: null, lastEvent: null, received: 0, sent: 0, refusedSignature: 0 };
export const status = () => ({ enabled: enabled(), ...state, error: enabled() ? state.error : "MESSENGER_PAGE_TOKEN, MESSENGER_APP_SECRET and MESSENGER_VERIFY_TOKEN are not all set" });
const PREFIX = "m:";
export const isMessenger = (id) => String(id).startsWith(PREFIX);
const psid = (id) => String(id).slice(PREFIX.length);

async function graph(body) {
  if (!enabled()) throw new Error("Messenger is not set up on this station");
  const r = await fetch(`${API()}/me/messages?access_token=${encodeURIComponent(env("MESSENGER_PAGE_TOKEN"))}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Send API: ${j.error?.message ?? r.status}`);
  return j;
}
// Messenger caps a message at 2000 characters: longer ones go out in parts, split between paragraphs
export function parts(text, max = 1900) {
  const out = []; let cur = "";
  for (const para of String(text).split("\n\n")) {
    const add = cur ? `${cur}\n\n${para}` : para;
    if (add.length <= max) { cur = add; continue; }
    if (cur) out.push(cur);
    cur = para;
    while (cur.length > max) { out.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) out.push(cur);
  return out;
}
// send(id, text, extra): extra may carry Telegram's inline keyboard (the booking agent's buttons); it becomes quick
// replies (at most 13, titles of 20 characters) whose payload is the button's callback data
export async function send(id, text, extra = {}) {
  const buttons = (extra.reply_markup?.inline_keyboard || []).flat().slice(0, 13);
  const chunks = parts(text);
  trace.step("message", "send on Messenger", { to: store.get(String(id))?.name ?? id, text, buttons: buttons.map((b) => b.text).join(" | ") || null });
  for (let k = 0; k < chunks.length; k++) {
    const message = { text: chunks[k] };
    if (k === chunks.length - 1 && buttons.length) message.quick_replies = buttons.map((b) => ({ content_type: "text", title: String(b.text).slice(0, 20), payload: String(b.callback_data).slice(0, 1000) }));
    // a reply to the player is a RESPONSE (inside Messenger's 24-hour window)
    await graph({ recipient: { id: psid(id) }, messaging_type: "RESPONSE", message });
    state.sent++;
  }
}
const typing = (id) => graph({ recipient: { id: psid(id) }, sender_action: "typing_on" }).catch(() => {});
// the booking agent may message players on either channel (a Messenger host inviting Telegram friends)
async function sendAny(id, text, extra) {
  if (isMessenger(id)) return send(id, text, extra);
  const tg = await import("../telegram.js");
  return tg.send(id, text, extra);
}

// GET: Meta checks the webhook once, when it is set up
export function verify(u) {
  const ok = u.searchParams.get("hub.mode") === "subscribe" && env("MESSENGER_VERIFY_TOKEN") && u.searchParams.get("hub.verify_token") === env("MESSENGER_VERIFY_TOKEN");
  return ok ? u.searchParams.get("hub.challenge") : null;
}
// POST: every call is signed with the app secret over the raw body (X-Hub-Signature-256: sha256=<hex>)
export function signed(raw, header) {
  const secret = env("MESSENGER_APP_SECRET");
  if (!secret || !String(header || "").startsWith("sha256=")) return false;
  const want = Buffer.from(crypto.createHmac("sha256", secret).update(raw).digest("hex")), got = Buffer.from(String(header).slice(7));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
// Messenger can deliver the same event twice (it retries a webhook that was slow to answer): each message id is
// handled once; the latest 2000 ids are kept on disk, so a restart does not handle them again
const SEEN = path.resolve(process.env.MESSENGER_SEEN_FILE || "data/messenger_seen.json");
let seen = (() => { try { return JSON.parse(fs.readFileSync(SEEN, "utf8")); } catch { return []; } })();
const seenSet = new Set(seen);
function firstTime(mid) {
  if (!mid) return true;
  if (seenSet.has(mid)) return false;
  seen.push(mid); seenSet.add(mid);
  if (seen.length > 2000) seenSet.delete(seen.shift());
  try { fs.mkdirSync(path.dirname(SEEN), { recursive: true }); fs.writeFileSync(SEEN, JSON.stringify(seen)); } catch { /* kept in memory */ }
  return true;
}

const HELP = `I'm your ShuttleCoach staff on Messenger: Coach Lin (tactics), Coach Kai (technique), Coach Ren (fitness), Coach Ada (data), Coach Mei (nutrition) and the Head Coach.
Write to us any time: a question about your game, what food you have, your schedule, what you trained, or that you want a game ("doubles with Amy on Saturday evening").
/link CODE links this chat to your web account (the code is on your account page) · /coach lin|kai|ren|ada|mei|head · /plan · /today · /week · /courts · /forget deletes everything we stored about you`;

// one Messenger event (a message, a quick reply, a postback)
export async function event(ev) {
  const sender = String(ev.sender?.id || "");
  if (!sender || ev.message?.is_echo) return;
  const id = PREFIX + sender;
  const qp = ev.message?.quick_reply?.payload || ev.postback?.payload || "";
  const fb = /^fb:(\d+):(-?1)$/.exec(qp), p = store.get(id);
  if (fb && p) {
    const turn = p.history[+fb[1]], ask = [...p.history.slice(0, +fb[1])].reverse().find((h) => h.role === "user");
    evolve.feedback({ coach: turn?.coach, question: ask?.content, reply: turn?.content, value: +fb[2], source: "messenger" });
    return send(id, +fb[2] > 0 ? "Thanks, noted for your coaches." : "Thanks, your coaches will review this.");
  }
  if (qp.startsWith("bk:")) {
    const msg = await booking.button(sendAny, id, qp, (t) => (t ? send(id, t) : Promise.resolve())).catch((e) => String(e.message));
    return msg ? send(id, msg).catch(() => {}) : undefined;
  }
  if (qp === "GET_STARTED") return handle(id, "/start");
  // a voice note: heard on this station (VOICE=on), then handled as if it had been typed
  const clip = (ev.message?.attachments || []).find((a) => a.type === "audio" && FILES().test(a.payload?.url || ""));
  if (clip) return voice(id, clip.payload.url);
  if (ev.message?.text) return handle(id, ev.message.text);
}

async function voice(id, url) {
  const asr = await import("../media/asr.js");
  if (!asr.enabled()) return send(id, "I can't listen to voice notes on this station yet; please type it.");
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!r.ok || bytes.length > asr.MAX_BYTES) return send(id, "I couldn't open that voice note; please type it.");
    const heard = await asr.transcribe(bytes, { lang: store.get(id)?.prefs?.lang ?? null });
    if (!heard.text) return send(id, "I couldn't make out any words; please try again or type it.");
    await send(id, `I heard: "${heard.text}"`);
    return handle(id, heard.text);
  } catch (e) { return send(id, `I couldn't listen to that one (${String(e.message).slice(0, 80)}); please type it.`); }
}

async function handle(id, raw) {
  const text = String(raw || "").trim();
  if (!text) return;
  if (text.startsWith("/start")) {
    store.link(id, store.get(id)?.name ?? "Messenger player");
    store.update(id, (q) => { q.source = "messenger"; });
    return send(id, `Hi, you're linked to your ShuttleCoach staff.\n\nOnly these text messages pass through Messenger; match video and analysis stay on the coaching station.\n\n${HELP}`);
  }
  const p = store.get(id);
  if (!p) return send(id, "Send /start to link this chat to your coaching staff first.");
  if (text.startsWith("/forget")) { store.forget(id); return send(id, "Done: your memories, messages, plan, kitchen list, calendar and training log are deleted from the station. Send /start to begin again."); }
  if (text.startsWith("/link")) { const { claimLink } = await import("../accounts.js"); return send(id, claimLink(text.split(/\s+/)[1] || "", id, "messenger") ? "Linked: this chat is now part of your ShuttleCoach account." : "That code is not valid or has expired. Make a new one on your account page."); }
  if (text.startsWith("/help")) return send(id, HELP);
  const tg = await import("../telegram.js"); // the plan, today and the week read the same as on Telegram
  if (text.startsWith("/plan")) return send(id, tg.planText(p.plan));
  if (text.startsWith("/today")) return send(id, tg.todayText(p));
  if (text.startsWith("/week")) return send(id, life.weekText(p, p.plan));
  if (text.startsWith("/courts")) return send(id, booking.summary(id));
  if (text.startsWith("/coach")) {
    const want = { lin: "tactics", kai: "technique", ren: "fitness", ada: "analyst", mei: "nutrition", head: "head" }[text.split(/\s+/)[1]?.toLowerCase()];
    if (!want) return send(id, "Use /coach lin, kai, ren, ada, mei or head.");
    store.setPref(id, "coach", want); return send(id, `${COACHES[want].name} will take your questions from now on.`);
  }
  await typing(id);
  // the safety check (Llama Guard 3, CPU) runs while the model reads the message; nothing is filed before it
  const screened = guard.checkIn(text, { lang: p.prefs?.lang, channel: "messenger" });
  const r = await life.read(text).catch(() => ({ intent: "chat", items: [], events: [], log: {} }));
  const g = await screened;
  if (g.blocked) return send(id, g.refusal);
  if (r.intent === "play") { await booking.start(sendAny, id, r.play); return learnFrom(id, text); }
  if (r.intent === "pantry" && r.items.length) { const added = life.addPantry(id, r.items); await send(id, `Added to your kitchen: ${added.join(", ") || "(already there)"}. Ask "what should I eat?" any time.`); return learnFrom(id, text); }
  if (r.intent === "event" && r.events.length) { const evs = life.addEvents(id, r.events); await send(id, `In your calendar:\n${evs.map((e) => `• ${life.evText(e)}`).join("\n")}\nSee the week with /week.`); return learnFrom(id, text); }
  if (r.intent === "log") {
    const l = life.addLog(id, r.log, text);
    await send(id, `Logged for ${l.date}: ${l.what}${l.minutes ? `, ${l.minutes} min` : ""}${l.pain ? ` · pain: ${l.pain}` : ""}.`);
    await answer(id, `I just finished this session: ${text}. Give me one short reaction and what to do next.`, l.pain ? "fitness" : null);
    return learnFrom(id, text);
  }
  await answer(id, text, null);
  return learnFrom(id, text);
}
// a coach reply, with 👍 / 👎 as quick replies
async function answer(id, ask, coach) {
  store.addTurn(id, "user", ask);
  const r = await reply({ text: ask, playerId: id, coach, checked: true, channel: "messenger" }); // handle() checked the player's text
  store.addTurn(id, "assistant", r.text, { coach: r.coach, verified: r.verified.ok, cites: r.cites, evidence: r.evidence });
  const turn = store.get(id).history.length - 1;
  const sources = r.evidence?.length ? `\n\nSources: ${r.evidence.map((e) => `${e.id} ${e.cite}`).join("; ")}` : "";
  await send(id, `${r.coachName}: ${r.text}${sources}`, { reply_markup: { inline_keyboard: [[{ text: "👍 Helpful", callback_data: `fb:${turn}:1` }, { text: "👎 Not helpful", callback_data: `fb:${turn}:-1` }]] } });
  return r;
}
async function learnFrom(id, text) {
  const learned = await background(() => learn(id, text));
  if (learned.length && !(await guard.checkOut(learned.join("; "), { ask: text, fallback: "", channel: "messenger", on: "note" })).replaced) await send(id, `(Noted for your coaches: ${learned.join("; ")}. Send /forget to delete.)`);
}

const rawOf = (req, max = 1 << 20) => new Promise((ok) => { const b = []; let n = 0; req.on("data", (c) => { n += c.length; if (n <= max) b.push(c); }); req.on("end", () => ok(n > max ? null : Buffer.concat(b))); req.on("error", () => ok(null)); });
// the hook for server.js: /webhook/messenger (Meta) and GET /api/messenger (the status page)
export async function route(req, res, u) {
  const p = u.pathname.replace(/\/$/, "");
  if (p !== "/webhook/messenger" && p !== "/api/messenger") return false;
  const out = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(type === "application/json" ? JSON.stringify(body) : String(body)); return true; };
  if (p === "/api/messenger") return out(200, status());
  if (!enabled()) { req.resume(); return out(404, { error: "Messenger is not set up on this station" }); }
  if (req.method === "GET") { const c = verify(u); return c ? out(200, c, "text/plain") : out(403, { error: "verification failed" }); }
  if (req.method !== "POST") return out(405, { error: "method not allowed" });
  const raw = await rawOf(req);
  if (!raw) return out(413, { error: "too big" });
  if (!signed(raw, req.headers["x-hub-signature-256"])) { state.refusedSignature++; return out(403, { error: "bad signature" }); }
  let body; try { body = JSON.parse(raw.toString("utf8")); } catch { return out(400, { error: "not JSON" }); }
  out(200, "EVENT_RECEIVED", "text/plain"); // Meta wants an answer within seconds; the events are handled after it
  if (body.object !== "page") return true;
  state.lastEvent = Date.now();
  for (const entry of body.entry || []) for (const ev of entry.messaging || []) {
    if (!firstTime(ev.message?.mid || ev.postback?.mid)) continue;
    state.received++;
    trace.run("messenger message", { who: "messenger", input: ev.message?.text ?? ev.postback?.payload ?? (ev.message?.attachments ? "(attachment)" : "") }, () => event(ev))
      .then(() => { state.error = null; }, (e) => { state.error = String(e.message || e).slice(0, 200); });
  }
  return true;
}
