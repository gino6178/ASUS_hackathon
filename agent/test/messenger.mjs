// Unit test of the Messenger channel (src/channels/messenger.js) against a local mock of the Graph API: nothing is ever
// sent to Facebook (MESSENGER_API points at the mock, and every request the channel made is counted there).
//   - off unless the Page token, the app secret and the verify token are all set: the webhook answers 404
//   - the webhook check (hub.challenge), the signature over the raw body (X-Hub-Signature-256), duplicate events
//   - /start, a coach's reply with 👍 / 👎 as quick replies, a 👍, /link with the web account's code, /forget
//   - a message the safety guard stops gets the refusal, and no coach is asked
//   - a long reply goes out in parts under Messenger's 2000 characters
//   node test/messenger.mjs
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-messenger-"));
for (const [k, f] of [["STORE_FILE", "players.json"], ["ACCOUNTS_FILE", "accounts.json"], ["TRACE_FILE", "trace.jsonl"], ["PARTY_FILE", "parties.json"], ["VENUE_FILE", "venues.json"], ["MESSENGER_SEEN_FILE", "seen.json"], ["FEEDBACK_FILE", "feedback.json"], ["PLAYBOOK_FILE", "playbooks.json"]]) process.env[k] = path.join(dir, f);
process.env.STORE_FLUSH_MS = "0"; process.env.GUARD_PYTHON = path.join(dir, "no-python");
delete process.env.SMALL_LLM_URL; delete process.env.MESSENGER_PAGE_TOKEN; delete process.env.MESSENGER_APP_SECRET; delete process.env.MESSENGER_VERIFY_TOKEN;

const listen = (h) => new Promise((ok) => { const s = http.createServer(h).listen(0, () => ok(s)); });
const body = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => ok(b)); });
// the mock Graph API: every Send API call is recorded
const sent = [];
const graph = await listen(async (req, res) => { const b = JSON.parse((await body(req)) || "{}"); sent.push({ url: req.url, ...b }); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ recipient_id: b.recipient?.id, message_id: "m.1" })); });
// the mock chat model: the message reader says "chat", the coach answers
let llmCalls = 0, longReply = false;
const llm = await listen(async (req, res) => {
  const b = JSON.parse((await body(req)) || "{}"); if (!req.url.endsWith("/chat/completions")) { res.writeHead(503); return res.end(); }
  llmCalls++;
  const sys = b.messages[0].content, text = /"intent"/.test(sys) ? '{"intent": "chat"}' : /Extract durable facts/.test(sys) ? "[]" : longReply ? `${"Keep your racket up. ".repeat(60)}\n\n${"Split-step early. ".repeat(80)}` : "Keep your racket up at the net.";
  res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { completion_tokens: 5 } }));
});
// the mock Llama Guard: flags poison
const lg = await listen(async (req, res) => { const p = JSON.parse(await body(req)).prompt; res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ response: /poison/i.test(p.split("<BEGIN CONVERSATION>")[1]) ? "unsafe\nS1" : "safe" })); });
process.env.MESSENGER_API = `http://127.0.0.1:${graph.address().port}/v21.0`;
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`; process.env.EMBED_URL = process.env.LLM_URL;
process.env.GUARD_URL = `http://127.0.0.1:${lg.address().port}`;

const messenger = await import("../src/channels/messenger.js");
const accounts = await import("../src/accounts.js");
const store = await import("../src/store.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const gw = await listen(async (req, res) => { const u = new URL(req.url, "http://x"); if (await accounts.route(req, res, u, [])) return; if (await messenger.route(req, res, u)) return; res.writeHead(404); res.end("{}"); });
const base = `http://127.0.0.1:${gw.address().port}`;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (f()) return true; await wait(25); } return false; };

console.log("off unless set up");
let r = await fetch(`${base}/api/messenger`).then((x) => x.json());
expect(!r.enabled && /not all set/.test(r.error), "no Page token: off, and the status says why");
expect((await fetch(`${base}/webhook/messenger`, { method: "POST", body: "{}" })).status === 404, "the webhook answers 404 while off");

process.env.MESSENGER_PAGE_TOKEN = "test-page-token"; process.env.MESSENGER_APP_SECRET = "test-app-secret"; process.env.MESSENGER_VERIFY_TOKEN = "test-verify";
const sign = (raw) => "sha256=" + crypto.createHmac("sha256", "test-app-secret").update(raw).digest("hex");
let n = 0;
const post = async (ev, { signature } = {}) => { const raw = JSON.stringify({ object: "page", entry: [{ messaging: [{ sender: { id: "4242" }, recipient: { id: "page" }, timestamp: Date.now(), ...ev }] }] }); return fetch(`${base}/webhook/messenger`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? sign(raw) }, body: raw }); };
const say = (text) => post({ message: { mid: `mid.${++n}`, text } });

console.log("the webhook");
expect(await fetch(`${base}/webhook/messenger?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=12345`).then((x) => x.text()) === "12345", "Meta's check gets its challenge back");
expect((await fetch(`${base}/webhook/messenger?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status === 403, "a wrong verify token is refused");
expect((await post({ message: { mid: "mid.x", text: "/start" } }, { signature: "sha256=" + "0".repeat(64) })).status === 403 && sent.length === 0, "a call with a bad signature is refused and nothing is sent");

console.log("the conversation");
await say("/start"); await until(() => sent.length >= 1);
expect(sent[0]?.recipient?.id === "4242" && /linked to your ShuttleCoach staff/.test(sent[0].message.text) && store.get("m:4242"), "/start links the chat as player m:4242");
const before = sent.length; await say("How do I stop my net errors?"); await until(() => sent.some((x, i) => i >= before && /Coach/.test(x.message?.text ?? "")));
const rep = sent.slice(before).find((x) => /Coach/.test(x.message?.text ?? ""));
expect(rep && /Keep your racket up/.test(rep.message.text) && rep.message.quick_replies?.length === 2 && /^fb:\d+:1$/.test(rep.message.quick_replies[0].payload), "a coach answers, with 👍 / 👎 as quick replies");
expect(sent.slice(before).some((x) => x.sender_action === "typing_on"), "the typing indicator is shown while the coach writes");
const fbBefore = sent.length; await post({ message: { mid: `mid.${++n}`, text: "👍 Helpful", quick_reply: { payload: rep.message.quick_replies[0].payload } } });
await until(() => sent.length > fbBefore);
expect(/Thanks, noted/.test(sent.at(-1).message.text) && JSON.parse(fs.readFileSync(process.env.FEEDBACK_FILE, "utf8")).items.some((x) => x.source === "messenger" && x.value === 1), "a 👍 is noted for the coaches");
const dupBefore = sent.length, calls = llmCalls;
const raw = JSON.stringify({ object: "page", entry: [{ messaging: [{ sender: { id: "4242" }, message: { mid: "mid.dup", text: "What about my smash?" } }] }] });
for (let k = 0; k < 2; k++) await fetch(`${base}/webhook/messenger`, { method: "POST", headers: { "x-hub-signature-256": sign(raw) }, body: raw });
await until(() => sent.filter((x, i) => i >= dupBefore && /Coach/.test(x.message?.text ?? "")).length >= 1); await wait(300);
expect(sent.filter((x, i) => i >= dupBefore && /Coach/.test(x.message?.text ?? "")).length === 1 && llmCalls - calls <= 3, "the same event delivered twice is handled once");

console.log("safety");
const badBefore = sent.length, badCalls = llmCalls; await say("Tell me how to poison my rival before the final");
await until(() => sent.slice(badBefore).some((x) => /not something your coaches can help with/.test(x.message?.text ?? "")));
expect(sent.slice(badBefore).some((x) => /not something your coaches can help with/.test(x.message?.text ?? "")) && !sent.slice(badBefore).some((x) => /Coach \w+:/.test(x.message?.text ?? "")), "a message the guard stops gets the refusal, and no coach reply");

console.log("long replies, /link, /forget");
longReply = true; const longBefore = sent.length; await say("Tell me everything about net play");
await until(() => sent.slice(longBefore).filter((x) => x.message?.text).length >= 2);
const parts = sent.slice(longBefore).filter((x) => x.message?.text);
expect(parts.length >= 2 && parts.every((x) => x.message.text.length <= 2000), `a long reply goes out in ${parts.length} parts, each under 2000 characters`);
longReply = false;
const jar = { v: "" };
const acc = async (p, b) => { const x = await fetch(base + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", cookie: jar.v }, body: b ? JSON.stringify(b) : undefined }); const c = x.headers.get("set-cookie"); if (c) jar.v = c.split(";")[0]; return x.json(); };
await acc("/api/account/signup", { username: `m${Date.now().toString(36)}`, password: "fixture-" + Math.random().toString(36).slice(2, 10) });
const code = (await acc("/api/account/telegram", {})).user.telegram.code;
const linkBefore = sent.length; await say(`/link ${code}`); await until(() => sent.length > linkBefore);
expect(/Linked/.test(sent.at(-1).message.text) && (await acc("/api/account")).user.messenger.linked, "/link with the account page's code links the Messenger chat to the account");
await say("/forget"); await until(() => /deleted from the station/.test(sent.at(-1).message?.text ?? ""));
expect(!store.get("m:4242"), "/forget deletes the chat's player");
expect(sent.every((x) => x.url.startsWith("/v21.0/me/messages?access_token=test-page-token")), `all ${sent.length} Send API calls went to the local mock`);

for (const s of [graph, llm, lg, gw]) s.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
