// Sign in with Facebook or Instagram (Meta), on top of the station's own accounts (accounts.js): the OAuth 2.0
// authorization-code flow, done on the server so the app secret and the access token never reach the browser.
// Ported from the provider table of the Serve project (agent/src/members/members.js, MIT, by the same author), with
// this station's session model: an HttpOnly sc_session cookie, not a session in the URL.
//
//   GET  /api/account/providers                          which sign-ins are set up: { facebook, instagram }
//   GET  /api/account/oauth/<provider>/start?next=&lang=  to the provider's login dialog (one-time state, 10 minutes,
//                                                         also kept in a short HttpOnly cookie so only this browser
//                                                         can finish it)
//   GET  /api/account/oauth/<provider>/callback           code -> token -> profile; signs in, links or creates the
//                                                         account, then back to the app (next, same site only)
//   POST /api/account/oauth/<provider>/data-deletion      Meta's data deletion callback (signed_request, HMAC-SHA256)
//   GET  /api/account/oauth/<provider>/deletion?code=     the status page that callback points to
//   POST /api/account/oauth/<provider>/deauthorize        Meta's deauthorize callback (the person removed the app)
//   POST /api/account/oauth/<provider>/unlink             (signed in, JSON) remove a provider from the account
//
// Facebook Login: FB_APP_ID, FB_APP_SECRET; scope public_profile (enough to know who it is; no email is asked for).
// Instagram API with Instagram Login: IG_APP_ID, IG_APP_SECRET; professional (creator or business) accounts only,
// scope instagram_business_basic. A provider is enabled only when both of its variables are set; otherwise its
// routes answer 404 and the web app hides its button. Graph API version: META_GRAPH_VERSION (default v27.0).
// Redirect URIs: ${PUBLIC_ORIGIN}/gw/api/account/oauth/<provider>/callback (PUBLIC_ORIGIN default below).
// Only the provider's id, the name and the picture URL are kept on the account; the access token is dropped as soon
// as the profile is read.
import crypto from "node:crypto";

const env = (k, d) => process.env[k] || d;
const VER = () => env("META_GRAPH_VERSION", "v27.0");
export const origin = () => env("PUBLIC_ORIGIN", "https://34-47-78-51.sslip.io").replace(/\/$/, "");
const GW = () => env("PUBLIC_GATEWAY_PATH", "/gw");
export const redirectUri = (p) => `${origin()}${GW()}/api/account/oauth/${p}/callback`;
const STATE_COOKIE = "sc_oauth", STATE_MS = 10 * 60000;

async function getJSON(url, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || j.error_message || `the provider answered ${r.status}`);
  return j;
}

export const PROVIDERS = {
  facebook: {
    id: () => process.env.FB_APP_ID, secret: () => process.env.FB_APP_SECRET,
    auth: (cid, back, state) => `${env("META_DIALOG_BASE", "https://www.facebook.com")}/${VER()}/dialog/oauth?${new URLSearchParams({ client_id: cid, redirect_uri: back, state, scope: "public_profile", response_type: "code" })}`,
    async profile(code, back) {
      const g = env("META_GRAPH_BASE", "https://graph.facebook.com");
      const t = await getJSON(`${g}/${VER()}/oauth/access_token?${new URLSearchParams({ client_id: this.id(), client_secret: this.secret(), redirect_uri: back, code })}`);
      const me = await getJSON(`${g}/${VER()}/me?${new URLSearchParams({ fields: "id,name,picture.type(large)", access_token: t.access_token })}`);
      return { id: me.id, name: me.name, picture: me.picture?.data?.url || null };
    },
  },
  instagram: {
    id: () => process.env.IG_APP_ID, secret: () => process.env.IG_APP_SECRET,
    auth: (cid, back, state) => `${env("IG_AUTH_BASE", "https://www.instagram.com")}/oauth/authorize?${new URLSearchParams({ client_id: cid, redirect_uri: back, state, scope: "instagram_business_basic", response_type: "code" })}`,
    async profile(code, back) {
      const t = await getJSON(`${env("IG_TOKEN_BASE", "https://api.instagram.com")}/oauth/access_token`, {
        method: "POST", body: new URLSearchParams({ client_id: this.id(), client_secret: this.secret(), grant_type: "authorization_code", redirect_uri: back, code }) });
      const me = await getJSON(`${env("IG_GRAPH_BASE", "https://graph.instagram.com")}/${VER()}/me?${new URLSearchParams({ fields: "user_id,username,profile_picture_url", access_token: t.access_token })}`);
      return { id: String(me.user_id || t.user_id || ""), name: me.username, picture: me.profile_picture_url || null };
    },
  },
};
export const enabled = (p) => !!(PROVIDERS[p]?.id() && PROVIDERS[p]?.secret());
export const providers = () => Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, enabled(p)]));

// next: a page of this app only (a hash route like "#/me"), never another site
export const safeNext = (n) => (typeof n === "string" && /^#\/[A-Za-z0-9\-_/?=&.%~]*$/.test(n) && !n.includes("//") ? n : "#/");

const states = new Map(); // state -> { provider, next, lang, uid, at }
function newState(entry) {
  const now = Date.now();
  for (const [s, v] of states) if (now - v.at > STATE_MS) states.delete(s);
  const state = crypto.randomBytes(18).toString("base64url");
  states.set(state, { ...entry, at: now });
  return state;
}

// Meta's signed_request: base64url(HMAC-SHA256(payload, app secret)) "." base64url(JSON payload)
export function verifySigned(provider, signed) {
  const secret = PROVIDERS[provider]?.secret();
  if (!secret || typeof signed !== "string" || !signed.includes(".")) return null;
  const [sig, payload] = signed.split(".", 2);
  const want = crypto.createHmac("sha256", secret).update(payload).digest();
  let got; try { got = Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64"); } catch { return null; }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try { const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); return String(j.algorithm || "").toUpperCase() === "HMAC-SHA256" && j.user_id ? j : null; } catch { return null; }
}

const cookieOf = (req, name) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === name)?.[1];
const secure = (req) => (req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted ? "; Secure" : "");
const formOf = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 2e4) req.destroy(); }); req.on("end", () => ok(Object.fromEntries(new URLSearchParams(b)))); });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// the provider data kept on an account, as the account page shows it
export const linked = (u) => Object.fromEntries(Object.entries(u.oauth || {}).map(([p, x]) => [p, { name: x.name ?? null, picture: x.picture ?? null, since: x.at ?? null }]));

// acc: what this needs from accounts.js: users() (all records), find(provider, id), create({ provider, profile, lang }),
// signIn(req, user) -> a session cookie, me(req) -> the signed-in user or null, save(), remove(user), deletions()
export async function route(req, res, u, acc) {
  const p = u.pathname.replace(/\/$/, "");
  if (p === "/api/account/providers" && req.method === "GET") return json(res, 200, providers());
  const m = p.match(/^\/api\/account\/oauth\/(facebook|instagram)\/(start|callback|data-deletion|deletion|deauthorize|unlink)$/);
  if (!m) return false;
  const [, provider, step] = m;
  if (step === "unlink") return false; // a normal JSON POST: accounts.js handles it after its origin checks
  if (!enabled(provider)) return json(res, 404, { error: "not found" });

  if (step === "start" && req.method === "GET") {
    const me = acc.me(req);
    const state = newState({ provider, next: safeNext(u.searchParams.get("next")), lang: ["en", "zh-TW"].includes(u.searchParams.get("lang")) ? u.searchParams.get("lang") : null, uid: me?.id ?? null });
    res.writeHead(302, { location: PROVIDERS[provider].auth(PROVIDERS[provider].id(), redirectUri(provider), state), "cache-control": "no-store",
      "set-cookie": `${STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${STATE_MS / 1000}${secure(req)}` });
    res.end(); return true;
  }
  if (step === "callback" && req.method === "GET") {
    const state = u.searchParams.get("state") || "", s = states.get(state);
    states.delete(state);
    const clear = `${STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req)}`;
    const fail = (code) => { res.writeHead(302, { location: `${origin()}/#/account?oauth_error=${code}`, "set-cookie": clear, "cache-control": "no-store" }); res.end(); return true; };
    // the state must be one this server issued, for this provider, recently, to this same browser
    if (!s || s.provider !== provider || Date.now() - s.at > STATE_MS || cookieOf(req, STATE_COOKIE) !== state) return fail("expired");
    if (u.searchParams.get("error") || !u.searchParams.get("code")) return fail("cancelled");
    let prof;
    try { prof = await PROVIDERS[provider].profile(String(u.searchParams.get("code")), redirectUri(provider)); } catch { return fail("failed"); }
    if (!prof?.id) return fail("failed");
    const data = { id: String(prof.id), name: String(prof.name || "").slice(0, 60) || null, picture: typeof prof.picture === "string" && /^https:\/\//.test(prof.picture) ? prof.picture.slice(0, 500) : null, at: Date.now() };
    const owner = acc.find(provider, data.id);
    let user;
    if (s.uid) {
      // signed in when it started: link this provider to that account (unless another account already has it)
      user = acc.users()[s.uid];
      if (!user) return fail("expired");
      if (owner && owner.id !== user.id) return fail("taken");
      user.oauth = { ...(user.oauth || {}), [provider]: data }; acc.save();
    } else if (owner) {
      user = owner; user.oauth[provider] = { ...user.oauth[provider], ...data }; acc.save();
    } else user = acc.create({ provider, profile: data, lang: s.lang });
    res.writeHead(302, { location: `${origin()}/${s.next}`, "set-cookie": [clear, acc.signIn(req, user)], "cache-control": "no-store" });
    res.end(); return true;
  }
  if (step === "data-deletion" && req.method === "POST") {
    const b = await formOf(req), j = verifySigned(provider, b.signed_request);
    if (!j) return json(res, 400, { error: "invalid signed_request" });
    const code = crypto.randomBytes(9).toString("hex");
    const user = acc.find(provider, String(j.user_id));
    let what = "nothing stored";
    if (user) {
      const others = Object.keys(user.oauth || {}).filter((x) => x !== provider);
      if (!user.hash && !others.length) { acc.remove(user); what = "account deleted"; } // the account existed only through this login
      else { delete user.oauth[provider]; acc.save(); what = "login data removed"; }
    }
    acc.deletions()[code] = { provider, at: Date.now(), what };
    acc.save();
    return json(res, 200, { url: `${origin()}${GW()}/api/account/oauth/${provider}/deletion?code=${code}`, confirmation_code: code });
  }
  if (step === "deauthorize" && req.method === "POST") {
    // the person removed the app: forget the link when the account has another way in; an account that has only this
    // one keeps it, so signing in again opens the same account (deleting it is the data deletion callback's job)
    const j = verifySigned(provider, (await formOf(req)).signed_request);
    if (!j) return json(res, 400, { error: "invalid signed_request" });
    const user = acc.find(provider, String(j.user_id));
    if (user && (user.hash || Object.keys(user.oauth).length > 1)) { delete user.oauth[provider]; acc.save(); }
    return json(res, 200, { ok: true });
  }
  if (step === "deletion" && req.method === "GET") {
    const d = acc.deletions()[u.searchParams.get("code") || ""];
    const title = d ? "Your data has been deleted · 你的資料已刪除" : "Unknown request · 查無此請求";
    const body = d ? `<p>On ${new Date(d.at).toISOString().slice(0, 10)} the ShuttleCoach station deleted what it kept from your ${provider === "facebook" ? "Facebook" : "Instagram"} login (${esc(d.what)}).</p><p>ShuttleCoach 已於 ${new Date(d.at).toISOString().slice(0, 10)} 刪除透過 ${provider === "facebook" ? "Facebook" : "Instagram"} 登入所保存的資料。</p>`
      : "<p>No deletion request has this code. · 沒有這個代碼的刪除請求。</p>";
    res.writeHead(d ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:40em;margin:3em auto;padding:0 1em;background:#04070a;color:#eef1f2"><h1 style="font-size:22px">${title}</h1>${body}<p><code>${esc(u.searchParams.get("code") || "")}</code></p><p><a style="color:#f2e6c9" href="${origin()}/privacy.html">Privacy policy · 隱私權政策</a></p></body>`);
    return true;
  }
  return json(res, 405, { error: "method not allowed" });
}
const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); return true; };
