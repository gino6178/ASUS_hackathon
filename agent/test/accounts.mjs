// Accounts (src/accounts.js) over HTTP, without the rest of the gateway: sign up, a wrong password, sign in, the
// session cookie, profile and Telegram link code, sign out, the sign-in rate limit, and "delete my data", which must
// also remove the account's player from the player store. Its own data files; no model, no Telegram.
//   node test/accounts.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-accounts-"));
process.env.ACCOUNTS_FILE = path.join(dir, "accounts.json");
process.env.STORE_FILE = path.join(dir, "players.json");
process.env.STORE_FLUSH_MS = "0";
const accounts = await import("../src/accounts.js");
const store = await import("../src/store.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => {
  if (!(await accounts.route(req, res, new URL(req.url, "http://x"), [ORIGIN]))) { res.writeHead(404); res.end("{}"); }
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;

// test values only, generated for this run (fixture, not a real password)
const USER = `t${Date.now().toString(36)}`, PASS = "fixture-" + Math.random().toString(36).slice(2, 10), WRONG = "not-the-password";
let jar = "";
async function call(p, body, { origin = ORIGIN, type = "application/json" } = {}) {
  const r = await fetch(base + p, body === undefined ? { headers: { cookie: jar } } :
    { method: "POST", headers: { "content-type": type, cookie: jar, ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
  const sc = r.headers.get("set-cookie");
  if (sc) jar = sc.split(";")[0].endsWith("=") ? "" : sc.split(";")[0];
  return { status: r.status, body: await r.json(), cookie: sc };
}

console.log("sign up");
let r = await call("/api/account/signup", { username: "x", password: PASS });
expect(r.status === 400, "a too-short username is refused");
r = await call("/api/account/signup", { username: USER, password: "short" });
expect(r.status === 400, "a password under 8 characters is refused");
r = await call("/api/account/signup", { username: USER, password: PASS, name: "Test Player" });
expect(r.status === 201 && r.body.user.username === USER && r.body.user.name === "Test Player", "account created and signed in");
expect(/HttpOnly/.test(r.cookie) && /SameSite=Lax/.test(r.cookie) && /Path=\//.test(r.cookie), "session cookie is HttpOnly, SameSite=Lax");
const player = r.body.user.player;
expect(!!store.get(player) && store.get(player).name === "Test Player", "the account's player is in the player store");
const saved = JSON.parse(fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8"));
const rec = Object.values(saved.users)[0];
expect(rec.hash.length === 128 && rec.salt.length === 32 && !JSON.stringify(saved).includes(PASS), "only a salted scrypt hash is stored, never the password");
expect(Object.keys(saved.sessions).length === 1 && !(jar.split("=")[1] in saved.sessions) && /^[0-9a-f]{64}$/.test(Object.keys(saved.sessions)[0]), "sessions are stored as token hashes, not tokens");
r = await call("/api/account/signup", { username: USER, password: PASS });
expect(r.status === 409, "the same username cannot sign up twice");

console.log("session");
r = await call("/api/account");
expect(r.body.user?.username === USER, "GET /api/account returns the signed-in user");
r = await call("/api/account/profile", { athlete: "B", lang: "zh-TW", name: "Renamed" });
expect(r.body.user.athlete === "B" && r.body.user.lang === "zh-TW" && r.body.user.name === "Renamed", "profile saved: athlete, language, name");
expect(store.get(player).athlete === "B" && store.get(player).prefs.lang === "zh-TW", "profile lives on the store player");
r = await call("/api/account/telegram", {});
const code = r.body.user.telegram.code;
expect(/^[A-Z2-9]{6}$/.test(code), "a Telegram link code is issued");
expect(accounts.claimLink(code, "tg-42")?.telegram.linked === true, "the bot can claim the code for a chat");
expect(accounts.claimLink(code, "tg-43") === null, "a code works only once");
r = await call("/api/account/profile", { name: "Evil" }, { origin: "https://evil.example" });
expect(r.status === 403, "a POST from another site is refused");
r = await call("/api/account/profile", { name: "Evil" }, { type: "text/plain" });
expect(r.status === 415, "a POST without a JSON body is refused");

console.log("sign out and sign in");
r = await call("/api/account/signout", {});
expect(r.status === 200 && /Max-Age=0/.test(r.cookie), "signed out, cookie cleared");
r = await call("/api/account");
expect(r.body.user === null, "no user after sign out");
r = await call("/api/account/profile", { name: "x" });
expect(r.status === 401, "profile needs a session");
r = await call("/api/account/signin", { username: USER, password: WRONG });
expect(r.status === 401 && r.body.error === "Wrong username or password.", "wrong password is refused");
r = await call("/api/account/signin", { username: "nobody-here", password: WRONG });
expect(r.status === 401 && r.body.error === "Wrong username or password.", "unknown user gets the same answer");
r = await call("/api/account/signin", { username: USER.toUpperCase(), password: PASS });
expect(r.status === 200 && r.body.user.username === USER, "signed in (username is case-insensitive)");
r = await call("/api/account");
expect(r.body.user?.name === "Renamed", "the new session sees the saved profile");

console.log("delete my data");
store.link("tg-42", "Telegram self"); // the chat the code was claimed for
r = await call("/api/account/delete", { password: WRONG });
expect(r.status === 401 && !!store.get(player), "a wrong password deletes nothing");
r = await call("/api/account/delete", { password: PASS });
expect(r.status === 200 && r.body.deleted, "account deleted");
expect(!store.get(player) && !store.get("tg-42"), "its web player and linked Telegram player are gone from the store");
const left = JSON.parse(fs.readFileSync(process.env.ACCOUNTS_FILE, "utf8"));
expect(!Object.keys(left.users).length && !Object.keys(left.sessions).length, "no account or session left on disk");
r = await call("/api/account/signin", { username: USER, password: PASS });
expect(r.status === 401, "the deleted account cannot sign in");

console.log("rate limit");
const other = `${USER}b`;
for (let k = 0; k < 5; k++) await call("/api/account/signin", { username: other, password: WRONG });
r = await call("/api/account/signin", { username: other, password: WRONG });
expect(r.status === 429, "the 6th failed sign-in in 15 minutes is paused");

srv.close(); store.flush(); fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
