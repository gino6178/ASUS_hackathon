// Client for the station's accounts (agent/src/accounts.js). The session is an HttpOnly cookie, so this side
// never sees a token: it only asks who is signed in. One shared state, read with useAccount().
import { useSyncExternalStore } from "react";
import { AGENT_URL } from "./agent.js";
import { setLang, getLang } from "./i18n.js";

// user: undefined while loading, null when signed out; offline: the gateway did not answer
let state = { user: undefined, athletes: {}, offline: false };
const subs = new Set();
const set = (s) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
export const currentUser = () => state.user;
export const useAccount = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);

// How long a call may take before it is given up: the agent's messages and actions and the coaches wait on the model,
// everything else answers at once. A call that times out or never reaches the gateway sets state.offline (the app shows
// a banner from it); any answer from the gateway clears it.
const SLOW = /^\/api\/(agent\/(message|action)|chat|roundtable)\b/;
export const timeoutOf = (path) => (SLOW.test(path) ? 90000 : 10000);
const offline = (v) => { if (state.offline !== v) set({ offline: v }); };
export async function call(path, body, { timeout = timeoutOf(path) } = {}) {
  let r;
  try {
    r = await fetch(AGENT_URL + path, { credentials: "include", ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
      ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  } catch (e) {
    // a timeout (TimeoutError) or no connection at all (TypeError): status 0, so callers tell it from a refusal
    offline(true);
    throw Object.assign(new Error(e?.name === "TimeoutError" ? "timeout" : "offline"), { status: 0, timeout: e?.name === "TimeoutError" });
  }
  // the proxy answers 502-504 when the gateway behind it is down
  offline(r.status >= 502 && r.status <= 504);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status });
  return j;
}
const apply = (j) => { set({ user: j.user ?? null, offline: false }); if (j.user?.lang) setLang(j.user.lang); return j.user; };

export const refreshAccount = () => call("/api/account")
  .then((j) => { set({ athletes: j.athletes || {} }); return apply(j); })
  .catch((e) => set({ user: null, offline: !e?.status || e.status >= 502 }));
export const signUp = (b) => call("/api/account/signup", { lang: getLang(), ...b }).then(apply);
export const signIn = (b) => call("/api/account/signin", b).then(apply);
export const signOut = () => call("/api/account/signout", {}).then(apply);
export const saveProfile = (b) => call("/api/account/profile", b).then(apply);
export const telegramCode = () => call("/api/account/telegram", {}).then(apply);
export const telegramUnlink = () => call("/api/account/telegram/unlink", {}).then(apply);
// an account with a password confirms with it; one made through Facebook or Instagram types its username
export const deleteAccount = (b) => call("/api/account/delete", typeof b === "string" ? { password: b } : b).then(apply);

// Facebook / Instagram sign-in (agent/src/oauth.js): which ones the station has set up (both false: no buttons),
// the address that starts one (a full page visit to the provider and back), and unlinking one
let providers = null;
export const loadProviders = () => (providers ||= call("/api/account/providers").catch(() => ({ facebook: false, instagram: false })));
export const oauthStart = (p, next = "#/") => `${AGENT_URL}/api/account/oauth/${p}/start?${new URLSearchParams({ next, lang: getLang() })}`;
export const unlinkLogin = (p) => call(`/api/account/oauth/${p}/unlink`, {}).then(apply);
