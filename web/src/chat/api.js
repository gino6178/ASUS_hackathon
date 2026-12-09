// The chat agent and 約球 (agent/src/agent/agent.js, agent/src/play/; contract in docs/agent_api.md). One thread for the
// whole app, kept on the station per account (or per guest cookie); a message comes back as a short reply plus cards.
import { useSyncExternalStore } from "react";
import { call } from "../account.js";
import { AGENT_URL } from "../agent.js";
import { getLang } from "../i18n.js";
import { currentUser } from "../account.js";
import { guestSide } from "../player/me.js";

// retry: after a busy / error reply (HTTP 200, a muted line in the thread, nothing stored), how to send it again and when
let state = { thread: null, busy: false, error: null, retry: null };
const subs = new Set();
const set = (s) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
export const useThread = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);

// a guest's side in the sample matches; an account's side comes from its own claimed matches on the station
const who = () => { const s = currentUser() ? null : guestSide(); return s ? { side: s } : {}; };
let primed = null; // the app's first GET /api/agent/thread
let last = null; // the request that produced the reply now showing: () => promise
const take = (j) => {
  const again = j.busy || j.error ? { run: last, at: Date.now() + 1000 * (Number(j.retryAfter) || 3) } : null;
  set({ thread: j.thread ?? state.thread, busy: false, error: null, retry: again }); return j;
};
// the thread as stored: a busy / error line, and the message that got it, were never kept
const stored = () => { const ms = state.thread?.messages || [], out = [];
  for (const m of ms) { if (m.busy || m.error) { if (out.length && out[out.length - 1].role === "user") out.pop(); continue; } out.push(m); }
  return { ...(state.thread || {}), messages: out }; };
// the first call when the app opens: the station gives this visitor its own guest cookie before any message
export const primeThread = () => (primed ||= call("/api/agent/thread").catch(() => null));
export function retryNow() { const r = state.retry; if (!r?.run || state.busy) return; set({ retry: null }); return r.run(); }
const fail = (e) => { set({ busy: false, error: e.status === 429 ? "busy" : "down" }); throw e; };

export function loadThread() {
  // the first GET gets this visitor its guest cookie; any other waits for it, so one browser stays one guest
  const p = primed ? primed.then(() => call("/api/agent/thread")) : call("/api/agent/thread");
  if (!primed) primed = p.catch(() => null);
  return p.then(take).catch((e) => set({ error: "down", thread: state.thread ?? { messages: [] } }));
}
// the player's words appear at once; the agent's answer replaces the thread when it comes
// extra: more fields for the request, e.g. the agent dock's { context: { route, m, i, r, p } } (where the player is)
export function send(text, extra) {
  const t = String(text || "").trim(); if (!t || state.busy) return Promise.resolve();
  const mine = { id: "local-" + Date.now(), role: "user", text: t, cards: [], at: Date.now(), pending: true };
  const base = stored();
  set({ busy: true, error: null, retry: null, thread: { ...base, messages: [...base.messages, mine] } });
  last = () => send(t, extra);
  return call("/api/agent/message", { text: t, lang: getLang(), ...who(), ...(extra || {}) }).then(take).catch(fail);
}
export function act(cardId, action, data) {
  if (state.busy) return Promise.resolve();
  set({ busy: true, error: null, retry: null, thread: stored() });
  last = () => act(cardId, action, data);
  return call("/api/agent/action", { cardId, action, data, lang: getLang(), ...who() }).then(take).catch(fail);
}
export const clearThread = () => call("/api/agent/thread/clear", {}).then(take);
export const forgetThread = () => set({ thread: null });

// 約球
export const playGames = () => call("/api/play/games").then((j) => j.games || []);
export const playClub = () => call(`/api/play/club?lang=${getLang()}`);
export const playDo = (id, what, body = {}) => call(`/api/play/game/${encodeURIComponent(id)}/${what}`, body).then((j) => j.game);

// voice: warm the model when the mic opens; then the clip itself is the body
export const voiceState = () => call("/api/voice").catch(() => ({ enabled: false }));
export const voiceWarm = () => call("/api/voice/warm", {}).catch(() => null);
export async function transcribe(blob) {
  // the speech model may need a moment to load: a minute at most, so the mic never spins forever
  const r = await fetch(`${AGENT_URL}/api/voice/transcribe?lang=${getLang()}`, { method: "POST", credentials: "include", headers: { "content-type": (blob.type || "audio/webm").split(";")[0] }, body: blob,
    ...(AbortSignal.timeout ? { signal: AbortSignal.timeout(60000) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || String(r.status)), { status: r.status });
  return j.text || "";
}
