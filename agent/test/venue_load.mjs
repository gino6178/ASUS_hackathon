// A competition venue: 30 people behind one address (a NAT), each in their own browser (their own sc_guest cookie),
// sending a chat message every 10-20 s, through the shield (src/safety/shield.js) and the chat (src/agent/agent.js)
// as server.js wires them. Abusive clients on the same address at the same time: one with no cookie, sending as fast
// as it can, and one browser (one cookie) doing the same.
//   1. before: the shield keyed on the address alone (SHIELD_COOKIE=off, as it was): the venue shares 120 model
//      requests per 10 minutes, so people start getting "busy"
//   2. now: keyed on the cookie, with the address's higher ceiling: nobody honest is ever turned away, the abusers are
//   and in both, no reply is ever empty: over a limit the chat answers 200 with a short "busy" line.
//   node test/venue_load.mjs   (LOAD_SECONDS=120 for the main phase, BEFORE_SECONDS=45)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-venue-"));
Object.assign(process.env, { ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "500", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), GUARD: "off", AGENT_ROUTE_LLM: "off",
  // a venue (30 people behind one NAT) needs the address's ceiling raised: the default is 300 model requests in 10
  // minutes (one script on one address can no longer take the GPU), so a club event sets SHIELD_IP_HEAVY like this
  SHIELD_IP_HEAVY: "3000" });
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
process.env.SKILL_DATA = path.resolve(here, "../../web/public/data");
const shield = await import("../src/safety/shield.js");
const accounts = await import("../src/accounts.js");
accounts.useSkill(await import("../src/skill.js"));
const agent = await import("../src/agent/agent.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
// as server.js: the shield first, then the routes
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (shield.check(req, res, u)) return;
  if (await accounts.route(req, res, u, [ORIGIN])) return;
  if (await agent.route(req, res, u, [ORIGIN])) return;
  res.writeHead(404); res.end("{}");
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const agentKeep = new http.Agent({ keepAlive: true, maxSockets: 400 });
// a request "from" an address behind the proxy (the shield trusts X-Forwarded-For from loopback)
function call(ip, jar, p, body) {
  return new Promise((ok) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(base + p, { method: body ? "POST" : "GET", agent: agentKeep, headers: { "x-forwarded-for": ip, ...(jar ? { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(data ? { "content-type": "application/json", origin: ORIGIN, "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => {
        for (const c of [].concat(res.headers["set-cookie"] || [])) { const [kv] = c.split(";"); const [k, v] = kv.split("="); if (jar) jar[k] = v; }
        let j = null; try { j = JSON.parse(s); } catch { /* not JSON */ }
        ok({ status: res.statusCode, body: j });
      });
    });
    req.on("error", () => ok({ status: 0, body: null }));
    if (data) req.write(data); req.end();
  });
}
const PHRASES = [["我上一場打得怎樣？", "zh-TW"], ["失誤幾次", "zh-TW"], ["我的等級", "zh-TW"], ["這週的訓練計畫", "zh-TW"], ["週六晚上雙打 缺3個", "zh-TW"], ["How did my last match go?", "en"], ["what's my rating", "en"], ["how many smashes did I hit", "en"]];
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

async function venue(ip, seconds, label) {
  const end = Date.now() + seconds * 1000, tally = { honest: { sent: 0, ok: 0, busy: 0, empty: 0, other: 0, ms: [] }, noCookie: { sent: 0, ok: 0, busy: 0, refused: 0, empty: 0 }, oneCookie: { sent: 0, ok: 0, busy: 0, empty: 0 } };
  const classify = (t, r) => {
    t.sent++;
    if (!r.body || r.status === 0) { t.empty++; return; }
    if (r.status === 200 && r.body.busy) { t.busy++; return; }
    if (r.status === 200 && r.body.reply?.text) { t.ok++; return; }
    if (r.status === 429) { t.refused = (t.refused || 0) + 1; return; }
    t.other = (t.other || 0) + 1;
  };
  // 30 people, each in their own browser: open the chat (gets a cookie), then a message every 10-20 s
  const people = Array.from({ length: 30 }, (_, k) => (async () => {
    const jar = {};
    await call(ip, jar, "/api/agent/thread");
    await sleep(Math.random() * 10000);
    while (Date.now() < end) {
      const [text, lang] = PHRASES[Math.floor(Math.random() * PHRASES.length)], t0 = Date.now();
      const r = await call(ip, jar, "/api/agent/message", { text, lang });
      tally.honest.ms.push(Date.now() - t0); classify(tally.honest, r);
      await call(ip, jar, "/api/play/games"); // the app refreshes a list now and then
      await sleep(10000 + Math.random() * 10000);
    }
  })());
  // abusers on the same address: no cookie, and one cookie, each sending as fast as it can (5 at a time)
  const flood = (t, jar) => Array.from({ length: 5 }, async () => { while (Date.now() < end) { const r = await call(ip, jar, "/api/agent/message", { text: "我的等級", lang: "zh-TW" }); classify(t, r); } });
  const oneJar = {}; await call(ip, oneJar, "/api/agent/thread");
  await Promise.all([...people, ...flood(tally.noCookie, null), ...flood(tally.oneCookie, oneJar)]);
  const h = tally.honest;
  console.log(`  ${label}: 30 people sent ${h.sent} messages: ${h.ok} answered, ${h.busy} "busy", ${h.empty} empty, ${h.other} other; p50 ${pct(h.ms, 0.5)} ms, p95 ${pct(h.ms, 0.95)} ms`);
  console.log(`  ${label}: the cookieless flood sent ${tally.noCookie.sent}: ${tally.noCookie.ok} answered, ${tally.noCookie.busy} "busy", ${tally.noCookie.empty} empty`);
  console.log(`  ${label}: the one-cookie flood sent ${tally.oneCookie.sent}: ${tally.oneCookie.ok} answered, ${tally.oneCookie.busy} "busy", ${tally.oneCookie.empty} empty`);
  return tally;
}

try {
  const B = +(process.env.BEFORE_SECONDS || 45), N = +(process.env.LOAD_SECONDS || 120);
  console.log(`Before: the shield keyed on the address alone (${B} s):`);
  process.env.SHIELD_COOKIE = "off";
  const before = await venue("198.51.100.7", B, "before");
  expect(before.honest.busy > 0, "keyed on the address, the venue's people get \"busy\" once the shared 120 model requests are spent (the live failure)");
  expect(before.honest.empty + before.noCookie.empty + before.oneCookie.empty === 0, "and even then no reply is empty: 200 with a \"busy\" line");

  console.log(`\nNow: keyed on the cookie, with the address's ceiling (${N} s, another address so the buckets start full):`);
  delete process.env.SHIELD_COOKIE;
  const now = await venue("198.51.100.8", N, "now");
  expect(now.honest.sent >= 30 * Math.floor(N / 20) && now.honest.ok === now.honest.sent, `all 30 people are answered every time (${now.honest.ok}/${now.honest.sent})`);
  // one client's model budget: 120 at once, then one every 5 s
  const cap = 120 + Math.ceil(N / 5) + 2;
  expect(now.noCookie.busy > 0 && now.noCookie.ok <= cap, `the cookieless flood is held to its own limit: ${now.noCookie.ok} answered (at most ${cap} in ${N} s), the rest "busy"`);
  expect(now.oneCookie.busy > 0 && now.oneCookie.ok <= cap, `the one-cookie flood is held to one person's limit: ${now.oneCookie.ok} answered (at most ${cap}), the rest "busy"`);
  expect(now.honest.empty + now.noCookie.empty + now.oneCookie.empty === 0, "no reply is ever empty");
  // what the app gets when it is busy
  let r; for (let k = 0; k < 300; k++) { r = await call("198.51.100.9", null, "/api/agent/message", { text: "我的等級", lang: "zh-TW" }); if (r.body?.busy) break; }
  console.log("  a busy reply: HTTP " + r.status + " " + JSON.stringify({ reply: r.body.reply, busy: r.body.busy, retryAfter: r.body.retryAfter, lastMessages: r.body.thread.messages.slice(-2).map((m) => [m.role, m.text, m.busy ?? null]) }));
  expect(r.status === 200 && r.body.busy === true && r.body.reply.text === "太多人同時使用，請稍等幾秒再試。" && r.body.retryAfter > 0 && r.body.thread.messages.at(-1).busy === true, "a busy reply is 200 with the line, busy: true, retryAfter, and the thread to show it in");
  const s = shield.state();
  console.log(`  shield counters: busy ${s.busy}, refused ${s.limited}, by limit ${JSON.stringify(s.by)}`);
  expect(s.by.heavy > 0 && !s.by.ipHeavy, "the floods ran out of their own model budget; the address's ceiling was never reached");
} finally { srv.close(); agentKeep.destroy(); }
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
