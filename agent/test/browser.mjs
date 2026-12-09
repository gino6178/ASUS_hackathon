// Test of the booking agent's browser limits with a real headless Chrome and a fake model (no GPU needed):
// a site that never answers ends in a timeout instead of a hang, bookings beyond BOOKING_MAX wait their turn and are
// told so, a wait that is too long gives up, and a site that never reaches the review page ends at the step budget.
//   node test/browser.mjs            (CHROME_PATH defaults to /usr/bin/google-chrome)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { profiles } from "./killtree.mjs";

process.env.BOOKING_MAX = "1"; process.env.BOOKING_STEP_MS = "3000"; process.env.BOOKING_TOTAL_MS = "8000"; process.env.BOOKING_QUEUE_MS = "20000";
process.env.SHOT_DIR = "data/test-shots"; process.env.LLM_PRIORITY = "1";
// the model always clicks control 0; the priority of every chat request is kept (other requests, such as a metrics
// scraper probing local ports, are ignored)
const priorities = [];
const llm = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { if (req.method === "POST" && req.url.endsWith("/chat/completions")) priorities.push(JSON.parse(b || "{}").priority); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"click","id":0}' } }] })); }); }).listen(0);
// /hang never answers; /loop is a page whose only link leads back to itself
const site = http.createServer((req, res) => {
  if (req.url.startsWith("/hang")) return; // never answers
  if (req.url.startsWith("/taken")) { res.writeHead(409, { "content-type": "text/html" }); return res.end(`<title>Not available</title><main><h1>That court is no longer free</h1><a href="/loop">Back to the timetable</a></main>`); }
  res.writeHead(200, { "content-type": "text/html" }); res.end(`<main><h1>Courts</h1><a href="/loop?${Date.now()}">Next</a></main>`);
}).listen(0);
await Promise.all([llm, site].map((s) => new Promise((r) => (s.listening ? r() : s.once("listening", r)))));
process.env.LLM_URL = `http://127.0.0.1:${llm.address().port}/v1`;
const browser = await import("../src/browser.js");
const SITE = `http://127.0.0.1:${site.address().port}`;
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const go = (party, path, onQueue) => browser.prepare({ party, site: SITE + path, goal: "test", secrets: { password: "x" }, onQueue });

try {
  let t0 = Date.now(), r = await go("p1", "/hang");
  let s = (Date.now() - t0) / 1000;
  expect(!r.ok && r.reason === "timeout" && s < 8, `a site that never answers stops with a timeout after ${s.toFixed(1)} s (step limit 3 s): ${r.text}`);

  const queued = [];
  t0 = Date.now();
  const [a, b] = await Promise.all([go("p2", "/hang"), go("p3", "/hang", (n) => queued.push(n))]);
  s = (Date.now() - t0) / 1000;
  expect(queued.length === 1 && queued[0] === 1, "with BOOKING_MAX=1 the second booking waits and is told it is next");
  expect(a.reason === "timeout" && b.reason === "timeout" && s >= 5.5, `both end in a timeout, one after the other (${s.toFixed(1)} s)`);
  expect(browser.load().active === 0 && browser.load().waiting === 0, "every slot is free again afterwards");

  process.env.BOOKING_QUEUE_MS = "1000"; browser.LIMITS.queueMs = 1000;
  const [c, d] = await Promise.all([go("p4", "/hang"), go("p5", "/hang")]);
  expect(c.reason === "timeout" && d.reason === "busy", "a booking that cannot get a slot in time gives up as busy");
  browser.LIMITS.queueMs = 20000;

  browser.LIMITS.stepMs = 5000; browser.LIMITS.totalMs = 60000;
  const before = priorities.length;
  t0 = Date.now(); r = await go("p7", "/taken");
  expect(!r.ok && r.reason === "taken" && priorities.length === before && (Date.now() - t0) < 5000,
    `a site that says the court is no longer free stops at once as "taken", without asking the model or going back (${((Date.now() - t0) / 1000).toFixed(1)} s): ${r.text}`);
  t0 = Date.now(); r = await go("p6", "/loop");
  expect(!r.ok && r.reason === "steps", `a site that never reaches the review page ends at the step budget (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  expect(browser.load().open === 0, "no page is left open after a failed booking");
  expect(priorities.length >= 16 && priorities.every((p) => p === 5), `the agent's model calls go in the booking lane, behind live replies (priority ${[...new Set(priorities)].join(", ")}; ${priorities.length} calls)`);
  // item 13: Chrome runs with a profile folder of its own (not puppeteer's /tmp/puppeteer_dev_chrome_profile-*), and
  // closing it removes the folder
  const mine = profiles(process.pid);
  expect(mine.length === 1, `the booking Chrome has its own profile folder (${mine.map((d) => path.basename(d)).join(", ") || "none"})`);
  await browser.shutdown();
  expect(profiles(process.pid).length === 0 && !mine.some((d) => fs.existsSync(d)), "closing the booking browser removes its profile folder");
  // a Chrome started (and closed) again for the next booking gets a fresh folder, also removed
  const chrome = await browser.launchChrome({ args: ["--no-sandbox", "--disable-dev-shm-usage"] }), dir = profiles(process.pid)[0];
  await browser.closeChrome(chrome);
  expect(dir && !fs.existsSync(dir), "launchChrome / closeChrome: the folder exists while Chrome runs and is gone after");
} catch (e) { fails.push(String(e.message)); console.log("ERROR", e); }
await browser.shutdown().catch(() => {}); // the browser and its profile folder go even when a check failed
llm.close(); site.closeAllConnections?.(); site.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
