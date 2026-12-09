// "Delete my data" end to end (accounts.remove and what server.js plugs into it): the real gateway in a temporary
// folder (every data file in it, nothing of the station's), a fake model, no Telegram. A new account signs up, talks
// to the agent, gets a 約球 game held, asks a coach on the web chat (a trace run), rates the reply (feedback), and
// checks that the trace shows its own run in full but hides its text from another visitor. Then it deletes the
// account and searches every file in the folder for the account's id, its player id and the words it typed: none may
// be left. Nothing here reaches the live station.
//   node test/delete_all.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killGateway } from "./killtree.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.resolve(HERE, "../src/server.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-delete-"));
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (fn) => new Promise((ok) => { const s = http.createServer(fn).listen(0, "127.0.0.1", () => ok(s)); });
const free = async () => { const s = await listen(() => {}); const p = s.address().port; s.close(); return p; };

// the model: one short coaching line for every chat call; nothing else is served (embeddings, guard: unreachable)
const llm = await listen((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    if (req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "test-model" }] })); }
    if (req.method === "POST" && req.url.endsWith("/chat/completions")) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ choices: [{ message: { content: "Keep your racket up and recover to the middle after each shot." } }], usage: { completion_tokens: 12 } })); }
    res.writeHead(404); res.end("{}");
  });
});
const DEAD = `http://127.0.0.1:${await free()}`;
const PORT = await free(), SITE = await free();
const D = (f) => path.join(dir, "data", f);
const env = { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", SITE_PORT: String(SITE), LLM_URL: `http://127.0.0.1:${llm.address().port}/v1`, LLM_MODEL: "test-model",
  EMBED_URL: DEAD, RERANK_URL: "", DECIDER_URL: DEAD, SMALL_LLM_URL: "", GUARD: "off", PROMPT_GUARD: "off", VOICE: "off", AGENT_ROUTE_LLM: "off", WEEKPLAN: "off", EVOLVE_AUTO: "0",
  TELEGRAM_BOT_TOKEN: "", MESSENGER_PAGE_TOKEN: "", FB_APP_ID: "", IG_APP_ID: "", ADMIN_USERS: "", STORE_FLUSH_MS: "0", DISTILL_LOG: "",
  ACCOUNTS_FILE: D("accounts.json"), STORE_FILE: D("players.json"), AGENT_FILE: D("agent_threads.json"), PLAY_FILE: D("play_games.json"), TRACE_FILE: D("trace.jsonl"),
  FEEDBACK_FILE: D("feedback.json"), PLAYBOOK_FILE: D("playbooks.json"), KB_FILE: D("kb.json"), VENUE_FILE: D("venues.json"), PARTY_FILE: D("parties.json"), WEEK_FILE: D("guest_weeks.json"),
  MESSENGER_SEEN_FILE: D("messenger_seen.json"), SHOT_DIR: D("shots"), GUEST_KEY_FILE: D("guest.key"), PERCEPTION_SPOOL: path.join(dir, "perception"), PERCEPTION_WEB: "",
  HIGHLIGHTS_SPOOL: path.join(dir, "highlights"), HIGHLIGHTS_WEB: path.join(dir, "web"), CHROME_PROFILE_DIR: path.join(dir, "chrome") };
const gw = spawn(process.execPath, [SRC], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; gw.stdout.on("data", (d) => (log += d)); gw.stderr.on("data", (d) => { log += d; });
const base = `http://127.0.0.1:${PORT}`, ORIGIN = "http://127.0.0.1:5190";
// a browser: keeps its cookies; via: true makes the request look as if it came through Caddy (X-Forwarded-For)
const browser = () => { const jar = {}; const call = async (p, body, { via = true } = {}) => {
  const r = await fetch(base + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json", origin: ORIGIN } : {}), ...(via ? { "x-forwarded-for": "203.0.113.7" } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body ? JSON.stringify(body) : undefined });
  for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
  return { status: r.status, body: await r.json().catch(() => null) };
}; call.jar = jar; return call; };
// every file under the folder, as text, with what it holds of `needles`
function leftovers(needles) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const t = fs.readFileSync(f, "latin1") + fs.readFileSync(f, "utf8"); const hit = needles.filter((n) => t.includes(n)); if (hit.length) out.push(`${path.relative(dir, f)}: ${hit.join(", ")}`); } } };
  walk(dir); return out;
}

try {
  for (let k = 0; k < 120; k++) { try { if ((await fetch(base + "/api/agent/home")).status) break; } catch { /* not up yet */ } await wait(250); }
  const me = browser(), MARK = `zebra${Date.now().toString(36)}`, PASS = "fixture-" + Math.random().toString(36).slice(2, 10);
  const USER = `del${Date.now().toString(36)}`;
  console.log("an account with a thread, a game, a trace run and feedback");
  let r = await me("/api/account/signup", { username: USER, password: PASS, name: `Del ${MARK}` });
  expect(r.status === 201 && r.body.user.admin === false, "signed up; not an admin (ADMIN_USERS unset)");
  const id = r.body.user.id, player = r.body.user.player;
  r = await me("/api/agent/message", { text: `my note ${MARK}`, lang: "en" });
  expect(r.status === 200, "a message to the agent");
  r = await me("/api/agent/message", { text: "週六晚上雙打 缺3個", lang: "zh-TW" });
  const game = r.body?.reply?.cards?.find((c) => c.type === "game");
  expect(r.status === 200 && game?.status === "held", "a 約球 game is held for the account");
  r = await me("/api/chat", { coach: "head", message: `What should I train? ${MARK}`, history: [] });
  expect(r.status === 200, "a web chat with a coach (a trace run)");
  r = await me("/api/feedback", { coach: "head", question: `What should I train? ${MARK}`, reply: "Keep your racket up.", value: 1, key: "u:someone-else" });
  expect(r.status === 200 && r.body.ok, "feedback on the reply");
  await wait(500);

  console.log("the trace: one's own runs in full, others' without text");
  const mine = (await me("/api/trace?n=100")).body;
  expect(Array.isArray(mine) && mine.some((x) => x.own && x.input.includes(MARK)), "the account sees its own run with its text");
  const other = browser(); await other("/api/agent/home");
  const theirs = (await other("/api/trace?n=100")).body;
  expect(Array.isArray(theirs) && theirs.length >= 1 && !JSON.stringify(theirs).includes(MARK) && theirs.every((x) => !x.own && x.redacted && x.input === ""), "another visitor sees the run's shape, not its text");
  expect((await other("/api/trace?n=100000")).body.length <= 100, "n is capped at 100");
  const fb = JSON.parse(fs.readFileSync(D("feedback.json"), "utf8"));
  const item = fb.items.find((x) => String(x.question).includes(MARK));
  expect(item && (item.key === undefined || item.key === `u:${id}`), `the feedback is tied to the caller, never to a key the client sent (key: ${item?.key})`);
  const before = leftovers([id, MARK]);
  console.log("  before deleting:\n    " + before.join("\n    "));
  expect(before.some((x) => x.startsWith(path.join("data", "agent_threads.json"))) && before.some((x) => x.startsWith(path.join("data", "trace"))), "the thread and the trace hold the account's data before deleting");

  console.log("delete my data");
  r = await me("/api/account/delete", { password: PASS });
  expect(r.status === 200 && r.body.deleted, "the account is deleted");
  expect((await me("/api/account")).body.user === null, "signed out");
  await wait(1000);
  const left = leftovers([id, player, USER, MARK]);
  if (left.length) console.log("  still there:\n    " + left.join("\n    "));
  expect(!left.length, "no file in the data folder holds the account id, its player, its username or what it typed");
} catch (e) {
  fails.push(String(e.stack || e)); console.log("  ERROR " + (e.stack || e));
} finally {
  try { killGateway(gw); } catch { gw.kill("SIGKILL"); }
  llm.close();
  if (fails.length) console.log("\ngateway log (tail):\n" + log.split("\n").slice(-30).join("\n"));
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
