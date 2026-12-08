// Facebook and Instagram sign-in (src/oauth.js through src/accounts.js) against mock Meta servers: never the real
// Facebook or Instagram. Covers: providers hidden without their env vars; start -> callback -> a new account and a
// session; a wrong, replayed or other-browser state refused; next limited to this site; the same Facebook id signs in
// to the same account; linking to a signed-in account (and not to two); unlinking only when another way in remains;
// Meta's data deletion callback (signed_request HMAC-SHA256: a good one deletes, a bad one is refused) and its status
// page; the access token and the app secret are never stored or sent to the browser. Its own data files.
//   node test/oauth.mjs
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-oauth-"));
process.env.ACCOUNTS_FILE = path.join(dir, "accounts.json");
process.env.STORE_FILE = path.join(dir, "players.json");
process.env.STORE_FLUSH_MS = "0";
for (const k of ["FB_APP_ID", "FB_APP_SECRET", "IG_APP_ID", "IG_APP_SECRET"]) delete process.env[k];
const accounts = await import("../src/accounts.js");
const store = await import("../src/store.js");
const oauth = await import("../src/oauth.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };

// test values only, made up for this run
const FB = { id: "fixture-fb-app", secret: "fixture-fb-secret-" + crypto.randomBytes(6).toString("hex") };
const IG = { id: "fixture-ig-app", secret: "fixture-ig-secret-" + crypto.randomBytes(6).toString("hex") };
const PASS = "fixture-" + Math.random().toString(36).slice(2, 10);

// the mock Meta: Facebook Graph (token, /me) and Instagram (token POST, graph /me); "code" decides who signs in
const people = { "fb-a": { id: "1001", name: "FB Tester" }, "fb-b": { id: "1002", name: "Second FB" }, "ig-a": { user_id: "2002", username: "ig.tester" } };
const seen = [];
const meta = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push({ method: req.method, path: u.pathname, q: Object.fromEntries(u.searchParams), body: Object.fromEntries(new URLSearchParams(body)) });
    const send = (c, j) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
    const q = u.searchParams;
    if (u.pathname === "/fb/v27.0/oauth/access_token") return q.get("client_secret") === FB.secret && people[q.get("code")] ? send(200, { access_token: "tok:" + q.get("code"), token_type: "bearer" }) : send(400, { error: { message: "bad code" } });
    if (u.pathname === "/fb/v27.0/me") { const p = people[String(q.get("access_token")).slice(4)]; return p ? send(200, { ...p, picture: { data: { url: "https://cdn.example.test/" + p.id + ".jpg" } } }) : send(401, { error: { message: "bad token" } }); }
    const b = new URLSearchParams(body);
    if (u.pathname === "/igapi/oauth/access_token" && req.method === "POST") return b.get("client_secret") === IG.secret && b.get("grant_type") === "authorization_code" && people[b.get("code")] ? send(200, { access_token: "tok:" + b.get("code"), user_id: people[b.get("code")].user_id }) : send(400, { error_message: "bad code" });
    if (u.pathname === "/iggraph/v27.0/me") { const p = people[String(q.get("access_token")).slice(4)]; return p ? send(200, { ...p, profile_picture_url: "https://cdn.example.test/ig.jpg" }) : send(401, { error: { message: "bad token" } }); }
    send(404, {});
  });
}).listen(0);
const M = `http://127.0.0.1:${meta.address().port}`;

const srv = http.createServer(async (req, res) => {
  if (!(await accounts.route(req, res, new URL(req.url, "http://x"), []))) { res.writeHead(404); res.end("{}"); }
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
process.env.PUBLIC_ORIGIN = base;

// a browser: its own cookie jar; redirects are read, not followed
function browser() {
  const jar = {};
  const go = async (p, init = {}) => {
    const r = await fetch(p.startsWith("http") ? p : base + p, { redirect: "manual", ...init, headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(init.headers || {}) } });
    const cookies = r.headers.getSetCookie();
    for (const c of cookies) { const [kv, ...attrs] = c.split(";"); const [k, v] = kv.split("="); if (/Max-Age=0/.test(attrs.join(";")) || v === "") delete jar[k]; else jar[k] = v; }
    const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch { body = text; }
    return { status: r.status, location: r.headers.get("location"), cookies, body };
  };
  const post = (p, b) => go(p, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(b) });
  return { jar, go, post };
}
// start -> the provider's dialog -> (the person approves; the mock answers with `code`) -> callback
async function login(b, provider, code, { next = "#/me", lang = "zh-TW" } = {}) {
  const s = await b.go(`/api/account/oauth/${provider}/start?${new URLSearchParams({ next, lang })}`);
  const state = s.location ? new URL(s.location).searchParams.get("state") : null;
  const cb = await b.go(`/api/account/oauth/${provider}/callback?${new URLSearchParams(code ? { code, state } : { error: "access_denied", state })}`);
  return { start: s, state, cb };
}
const userCount = () => Object.keys(JSON.parse(fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8")).users).length;
const sign = (secret, payload, alg = "HMAC-SHA256") => {
  const p = Buffer.from(JSON.stringify({ algorithm: alg, issued_at: Math.floor(Date.now() / 1000), ...payload })).toString("base64url");
  return crypto.createHmac("sha256", secret).update(p).digest("base64url") + "." + p;
};
const deletion = (provider, signed) => fetch(`${base}/api/account/oauth/${provider}/data-deletion`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ signed_request: signed }) }).then(async (r) => ({ status: r.status, body: await r.json() }));

console.log("without the env vars");
const a = browser();
let r = await a.go("/api/account/providers");
expect(r.status === 200 && r.body.facebook === false && r.body.instagram === false, "providers: both hidden");
r = await a.go("/api/account/oauth/facebook/start?next=%23%2Fme");
expect(r.status === 404, "start answers 404");
r = await a.go("/api/account/oauth/instagram/callback?code=ig-a&state=x");
expect(r.status === 404, "callback answers 404");
expect((await deletion("facebook", sign("anything", { user_id: "1001" }))).status === 404, "data deletion answers 404");

Object.assign(process.env, { FB_APP_ID: FB.id, FB_APP_SECRET: FB.secret, IG_APP_ID: IG.id, IG_APP_SECRET: IG.secret,
  META_DIALOG_BASE: M + "/dialog", META_GRAPH_BASE: M + "/fb", IG_AUTH_BASE: M + "/igauth", IG_TOKEN_BASE: M + "/igapi", IG_GRAPH_BASE: M + "/iggraph" });
r = await a.go("/api/account/providers");
expect(r.body.facebook === true && r.body.instagram === true && !JSON.stringify(r.body).includes("fixture"), "with them set: both shown, and nothing else is sent");
delete process.env.IG_APP_SECRET;
expect((await a.go("/api/account/providers")).body.instagram === false, "a provider needs both its id and its secret");
process.env.IG_APP_SECRET = IG.secret;

console.log("Facebook: a new account");
let L = await login(a, "facebook", "fb-a");
const dlg = new URL(L.start.location);
expect(L.start.status === 302 && dlg.origin + dlg.pathname === M + "/dialog/v27.0/dialog/oauth", "start redirects to the Facebook login dialog (Graph v27.0)");
expect(dlg.searchParams.get("client_id") === FB.id && dlg.searchParams.get("scope") === "public_profile" && dlg.searchParams.get("response_type") === "code", "with the app id, scope public_profile and the code flow");
expect(dlg.searchParams.get("redirect_uri") === `${base}/gw/api/account/oauth/facebook/callback`, "redirect URI is PUBLIC_ORIGIN/gw/api/account/oauth/facebook/callback");
expect(!L.start.location.includes(FB.secret) && (L.state || "").length >= 20, "an unguessable state, and the secret is not in the URL");
expect(L.start.cookies.some((c) => c.startsWith("sc_oauth=" + L.state) && /HttpOnly/.test(c) && /SameSite=Lax/.test(c)), "the state is also bound to this browser (HttpOnly cookie)");
expect(L.cb.status === 302 && L.cb.location === `${base}/#/me`, "callback returns to next (#/me)");
expect(!!a.jar.sc_session && !a.jar.sc_oauth, "signed in with the session cookie; the state cookie is cleared");
r = await a.go("/api/account");
const fbUser = r.body.user;
expect(fbUser?.name === "FB Tester" && fbUser.logins?.facebook?.name === "FB Tester" && fbUser.password === false, "the account shows the Facebook name and has no password");
expect(/^fb-[0-9a-f]{8}$/.test(fbUser.username) && fbUser.lang === "zh-TW" && fbUser.logins.facebook.picture === "https://cdn.example.test/1001.jpg", "username fb-xxxxxxxx, the language of the page, the picture");
const tokenCall = seen.find((x) => x.path === "/fb/v27.0/oauth/access_token");
expect(tokenCall?.q.redirect_uri === `${base}/gw/api/account/oauth/facebook/callback` && tokenCall.q.client_id === FB.id, "the code is exchanged on the server with the same redirect URI");
const file = fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8");
expect(!file.includes("tok:fb-a") && !file.includes(FB.secret) && !file.includes("access_token"), "neither the access token nor the secret is stored");
expect(JSON.stringify(JSON.parse(file).users[fbUser.id].oauth.facebook).match(/"\w+"(?=:)/g).sort().join() === '"at","id","name","picture"', "only id, name, picture and when are kept");
r = await a.go(`/api/account/oauth/facebook/callback?code=fb-a&state=${L.state}`);
expect(r.location?.endsWith("#/account?oauth_error=expired"), "the same state cannot be used twice");

console.log("the state");
const b = browser();
let s = await b.go("/api/account/oauth/facebook/start?next=%23%2Fme");
let st = new URL(s.location).searchParams.get("state");
r = await b.go(`/api/account/oauth/facebook/callback?code=fb-a&state=wrong-${st}`);
expect(r.status === 302 && r.location === `${base}/#/account?oauth_error=expired` && !b.jar.sc_session, "a state this server did not issue is refused");
s = await b.go("/api/account/oauth/facebook/start");
st = new URL(s.location).searchParams.get("state");
const other = browser();
r = await other.go(`/api/account/oauth/facebook/callback?code=fb-a&state=${st}`);
expect(r.location?.endsWith("oauth_error=expired") && !other.jar.sc_session, "a state started in another browser is refused (no state cookie)");
s = await b.go("/api/account/oauth/instagram/start");
st = new URL(s.location).searchParams.get("state");
r = await b.go(`/api/account/oauth/facebook/callback?code=fb-a&state=${st}`);
expect(r.location?.endsWith("oauth_error=expired"), "a state for Instagram does not finish a Facebook login");
L = await login(b, "facebook", null);
expect(L.cb.location?.endsWith("oauth_error=cancelled") && !b.jar.sc_session, "cancelled in the dialog: back to the account page, not signed in");
L = await login(b, "facebook", "fb-nobody");
expect(L.cb.location?.endsWith("oauth_error=failed") && !b.jar.sc_session, "a code the provider refuses: not signed in");

console.log("next stays on this site");
for (const n of ["https://evil.example/", "//evil.example", "#//evil.example", "/\\evil.example", "javascript:alert(1)", "#/me\n"]) expect(oauth.safeNext(n) === "#/", `next ${JSON.stringify(n)} -> home`);
for (const n of ["#/me", "#/match?m=sample&i=0", "#/account"]) expect(oauth.safeNext(n) === n, `next ${n} kept`);
const c = browser();
L = await login(c, "facebook", "fb-a", { next: "https://evil.example/steal" });
expect(L.cb.location === `${base}/#/`, "an outside next sends the browser home instead");

console.log("the same person again");
const n0 = userCount();
L = await login(c, "facebook", "fb-a");
r = await c.go("/api/account");
expect(r.body.user?.id === fbUser.id && userCount() === n0, "the same Facebook id signs in to the same account");
r = await c.post("/api/account/signin", { username: fbUser.username, password: "" });
expect(r.status === 401, "an account made through Facebook has no password to sign in with");
r = await c.post("/api/account/signin", { username: fbUser.username, password: "anything-at-all" });
expect(r.status === 401, "nor any password");

console.log("Instagram, linked to a signed-in account");
const d = browser();
r = await d.post("/api/account/signup", { username: "pwuser" + Date.now().toString(36).slice(-4), password: PASS, name: "Password User" });
const pwUser = r.body.user;
expect(r.status === 201 && pwUser.password === true && Object.keys(pwUser.logins).length === 0, "a password account, nothing linked");
L = await login(d, "instagram", "ig-a", { next: "#/account" });
const ig = new URL(L.start.location);
expect(ig.origin + ig.pathname === M + "/igauth/oauth/authorize" && ig.searchParams.get("scope") === "instagram_business_basic" && ig.searchParams.get("redirect_uri") === `${base}/gw/api/account/oauth/instagram/callback`, "Instagram: instagram.com/oauth/authorize, instagram_business_basic, its own redirect URI");
const igTok = seen.find((x) => x.path === "/igapi/oauth/access_token");
expect(igTok?.method === "POST" && igTok.body.grant_type === "authorization_code" && igTok.body.redirect_uri === `${base}/gw/api/account/oauth/instagram/callback`, "the Instagram code is exchanged by POST");
r = await d.go("/api/account");
expect(L.cb.location === `${base}/#/account` && r.body.user.id === pwUser.id && r.body.user.logins.instagram?.name === "ig.tester", "linked to the signed-in account, which keeps its id");
L = await login(d, "facebook", "fb-a", { next: "#/account" });
r = await d.go("/api/account");
expect(L.cb.location.endsWith("oauth_error=taken") && !r.body.user.logins.facebook, "a Facebook id another account has is not linked twice");
const e = browser();
L = await login(e, "instagram", "ig-a");
r = await e.go("/api/account");
expect(r.body.user?.id === pwUser.id, "signing in with that Instagram later opens the linked account");

console.log("unlink");
r = await c.post("/api/account/oauth/facebook/unlink", {});
expect(r.status === 409, "the only way into an account cannot be unlinked");
r = await d.post("/api/account/oauth/instagram/unlink", {});
expect(r.status === 200 && !r.body.user.logins.instagram, "an account with a password can unlink Instagram");
r = await d.post("/api/account/oauth/instagram/unlink", {});
expect(r.status === 404, "unlinking what is not linked: 404");
r = await fetch(`${base}/api/account/oauth/facebook/unlink`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: `sc_session=${c.jar.sc_session}` }, body: "x=1" });
expect(r.status === 415, "unlink only as JSON (the same checks as the rest of the account API)");
L = await login(d, "instagram", "ig-a", { next: "#/account" });

console.log("Meta's deauthorize callback");
const deauth = (provider, signed) => fetch(`${base}/api/account/oauth/${provider}/deauthorize`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ signed_request: signed }) }).then((r) => r.status);
expect(await deauth("instagram", sign("not-the-secret", { user_id: "2002" })) === 400, "deauthorize: a wrong signature is refused");
expect(await deauth("instagram", sign(IG.secret, { user_id: "2002" })) === 200 && !(await d.go("/api/account")).body.user.logins.instagram, "deauthorize: an account with a password loses only the link");
expect(await deauth("facebook", sign(FB.secret, { user_id: "1001" })) === 200 && !!(await c.go("/api/account")).body.user?.logins.facebook, "deauthorize: a Facebook-only account keeps its only way in");
L = await login(d, "instagram", "ig-a", { next: "#/account" });

console.log("Meta's data deletion callback");
let x = await deletion("facebook", sign("not-the-secret", { user_id: "1001" }));
expect(x.status === 400, "a signed_request with a wrong signature is refused");
x = await deletion("facebook", sign(FB.secret, { user_id: "1001" }, "HMAC-SHA1"));
expect(x.status === 400, "an unexpected algorithm is refused");
x = await deletion("facebook", "garbage");
expect(x.status === 400, "a malformed signed_request is refused");
expect(!!(await c.go("/api/account")).body.user, "and nothing was deleted");
const fbPlayer = fbUser.player;
x = await deletion("facebook", sign(FB.secret, { user_id: "1001" }));
expect(x.status === 200 && /^[0-9a-f]{18}$/.test(x.body.confirmation_code) && x.body.url === `${base}/gw/api/account/oauth/facebook/deletion?code=${x.body.confirmation_code}`, "a good one answers { url, confirmation_code }");
expect(!(await c.go("/api/account")).body.user && !store.get(fbPlayer) && !fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8").includes('"1001"'), "the Facebook-only account, its sessions and its player are gone");
r = await c.go(`/api/account/oauth/facebook/deletion?code=${x.body.confirmation_code}`);
expect(r.status === 200 && /deleted/.test(r.body) && /已刪除/.test(r.body), "the status page confirms it, in English and Chinese");
r = await c.go("/api/account/oauth/facebook/deletion?code=nope");
expect(r.status === 404, "an unknown code: 404");
x = await deletion("instagram", sign(IG.secret, { user_id: "2002" }));
r = await d.go("/api/account");
expect(x.status === 200 && r.body.user?.id === pwUser.id && !r.body.user.logins.instagram, "for an account with a password only the Instagram link is removed");
x = await deletion("facebook", sign(FB.secret, { user_id: "424242" }));
expect(x.status === 200 && !!x.body.confirmation_code, "someone with nothing stored still gets a confirmation");

console.log("delete my data, without a password");
const f = browser();
L = await login(f, "facebook", "fb-b");
r = await f.go("/api/account");
const u2 = r.body.user;
r = await f.post("/api/account/delete", { confirm: "someone-else" });
expect(r.status === 400 && !!(await f.go("/api/account")).body.user, "the wrong username: nothing deleted");
r = await f.post("/api/account/delete", { confirm: u2.username });
expect(r.status === 200 && !(await f.go("/api/account")).body.user && !store.get(u2.player), "typing the username deletes the account and its player");
r = await d.post("/api/account/delete", { confirm: pwUser.username });
expect(r.status === 401 && !!(await d.go("/api/account")).body.user, "an account with a password still needs the password");

srv.close(); meta.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} failed` : "\nall passed");
process.exit(fails.length ? 1 : 0);
