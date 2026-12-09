// The gate on the gateway's shared routes (server.js, accounts.isAdmin / sameSite): the real gateway in a temporary
// folder with a fake model, called as Caddy would pass a visitor (X-Forwarded-For) and as the station itself (loopback,
// no X-Forwarded-For). Checks: the Lab, research, plan push and reminder routes answer 403 to a visitor and to a
// signed-in account not in ADMIN_USERS, but not to an account in it or to the station; a POST without a JSON body is
// 415 and one from another site's Origin 403; /api/players is refused to a guest and shows an account only its own
// player; /api/status is trimmed for the public; the gateway listens on 127.0.0.1. Only harmless bodies are sent (a
// coach that does not exist), so even a route that let one through changes nothing.
//   node test/gate.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killGateway } from "./killtree.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.resolve(HERE, "../src/server.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-gate-"));
const fails = [];
const ADMIN = `ga${Date.now().toString(36)}`;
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
  TELEGRAM_BOT_TOKEN: "", MESSENGER_PAGE_TOKEN: "", FB_APP_ID: "", IG_APP_ID: "", ADMIN_USERS: `someone, ${ADMIN.toUpperCase()} `, STORE_FLUSH_MS: "0", DISTILL_LOG: "",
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
try {
  for (let k = 0; k < 120; k++) { try { if ((await fetch(base + "/api/agent/home")).status) break; } catch { /* not up yet */ } await wait(250); }
  expect(/agent gateway on http:\/\/127\.0\.0\.1:/.test(log), "the gateway listens on 127.0.0.1 only");
  const ADMIN_ONLY = ["/api/evolve/run", "/api/evolve/decide", "/api/evolve/retire", "/api/evolve/rollback", "/api/research/run", "/api/notify", "/api/remind"];
  const HARMLESS = { coach: "nobody", id: "none", approve: false, to: "nobody", kind: "nothing", topics: [], coaches: ["nobody"] };
  const PASS = "fixture-" + Math.random().toString(36).slice(2, 10), stamp = Date.now().toString(36);

  console.log("a visitor (through Caddy)");
  const guest = browser();
  for (const p of ADMIN_ONLY) { const r = await guest(p, HARMLESS); expect(r.status === 403 && r.body?.error === "admin only", `${p}: 403 admin only`); }
  const raw = (p, headers) => fetch(base + p, { method: "POST", headers: { "x-forwarded-for": "203.0.113.7", ...headers }, body: JSON.stringify(HARMLESS) }).then((r) => r.status);
  expect(await raw("/api/evolve/rollback", { "content-type": "application/json", origin: "https://evil.example" }) === 403, "another site's Origin: 403");
  expect(await raw("/api/evolve/rollback", { "content-type": "text/plain" }) === 415, "no JSON content type: 415");
  expect(await raw("/api/feedback", { "content-type": "text/plain" }) === 415 && await raw("/api/chat", { "content-type": "application/json", origin: "https://evil.example" }) === 403, "the same checks on the public POSTs (feedback, chat)");
  let r = await guest("/api/players");
  expect(r.status === 403, "/api/players: refused without an account");
  r = await guest("/api/status");
  expect(r.status === 200 && r.body.admin === false && "telegram" in r.body && "feedback" in r.body && "llm" in r.body && !("lanes" in r.body) && !("playbooks" in r.body) && !r.body.llm.url, "/api/status: the public payload, no internals");
  r = await guest("/api/trace?n=5000");
  expect(r.status === 200 && Array.isArray(r.body) && r.body.length <= 100, "/api/trace: answered, at most 100 runs");

  console.log("an account not in ADMIN_USERS");
  const plain = browser();
  r = await plain("/api/account/signup", { username: `gp${stamp}`, password: PASS });
  expect(r.status === 201 && r.body.user.admin === false, "signed up, admin: false");
  const myPlayer = r.body.user.player;
  for (const p of ["/api/evolve/decide", "/api/notify", "/api/remind"]) expect((await plain(p, HARMLESS)).status === 403, `${p}: 403`);
  r = await plain("/api/players");
  expect(r.status === 200 && r.body.length === 1 && r.body[0].id === myPlayer, "/api/players: only its own player");

  console.log("an account in ADMIN_USERS");
  const admin = browser();
  r = await admin("/api/account/signup", { username: ADMIN, password: PASS });
  expect(r.status === 201 && r.body.user.admin === true && (await admin("/api/account")).body.user.admin === true, "signed up, admin: true in the account payload");
  r = await admin("/api/evolve/rollback", HARMLESS);
  expect(r.status !== 403 && r.status !== 415, `an admin gets past the gate (${r.status}: ${r.body?.error})`);
  r = await admin("/api/players");
  expect(r.status === 200 && r.body.length >= 2, "/api/players: every player for an admin");
  r = await admin("/api/status");
  expect(r.status === 200 && r.body.admin === true && "lanes" in r.body && "playbooks" in r.body, "/api/status: the full payload for an admin");

  console.log("the station itself (loopback, no X-Forwarded-For)");
  const station = browser();
  r = await station("/api/evolve/rollback", HARMLESS, { via: false });
  expect(r.status !== 403, `the station gets past the gate (${r.status}: ${r.body?.error})`);
  r = await station("/api/players", undefined, { via: false });
  expect(r.status === 200 && r.body.length >= 2, "/api/players: every player for the station");
  r = await guest("/api/evolve/rollback", HARMLESS);
  expect(r.status === 403, "still 403 for the visitor afterwards");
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
