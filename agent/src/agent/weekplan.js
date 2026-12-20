// A demo guest's week: the real round table's plan, as #/roundtable makes it. The station opens the web app in headless
// Chrome as a guest who picked that sample player (in that language), lets the page hold the round table on the local
// model through the gateway, presses "Make this my week" and reads the week the page saved (the guest's sc.week, the
// same { event, goals, days } the dashboard shows). One run per sample player and language, cached in WEEK_FILE
// (data/guest_weeks.json): one LLM meeting, not one per visitor. A meeting the page had to fall back from (the template,
// when the gateway did not answer) is not cached, so the next guest tries again.
//   planFor(player, lang) -> the cached week, or null while it is being made (made in the background, once at a time)
// WEEKPLAN=off: never made (tests on a machine without the app or the model). SITE_URL: the app's address (default:
// the station's Caddy site from server/caddy/Caddyfile).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as atomic from "../atomic.js";

const FILE = path.resolve(process.env.WEEK_FILE || "data/guest_weeks.json");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
// a cache (a damaged file only costs a new meeting), written like every store: atomically, with a .bak (atomic.js)
let db = atomic.readJson(FILE, () => ({ weeks: {} }));
const save = () => atomic.writeSync(FILE, JSON.stringify(db, null, 1));
const key = (player, lang) => `${player}|${lang === "zh-TW" ? "zh-TW" : "en"}`;
export const stats = { runs: 0, ok: 0, failed: 0, lastError: null, lastMs: null };

function site() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  try { const host = fs.readFileSync(path.join(ROOT, "server/caddy/Caddyfile"), "utf8").trim().split(/\s/)[0]; if (host) return `https://${host}`; } catch { /* no Caddy here */ }
  return "http://127.0.0.1:5190";
}

// one capture: { plan, llm } or throws
export async function capture(player, lang = "zh-TW", { timeoutMs = 150000 } = {}) {
  // its own Chrome profile folder, removed when the capture ends (browser.js launchChrome; puppeteer's default
  // /tmp/puppeteer_dev_chrome_profile-* folders leaked whenever the gateway stopped mid-capture)
  const { launchChrome, closeChrome } = await import("../browser.js");
  const browser = await launchChrome({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const t0 = Date.now();
  try {
    const page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]); // the transcript at once
    let llm = null;
    page.on("response", (r) => { if (/\/api\/roundtable$/.test(new URL(r.url()).pathname) && r.request().method() === "POST") llm = r.ok(); });
    const base = site();
    await page.goto(base + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.evaluate((p, l) => { localStorage.setItem("sc.guest", JSON.stringify(p)); localStorage.setItem("sc.lang", l); localStorage.setItem("sc.tour.seen", "1"); localStorage.removeItem("sc.week"); }, player, lang === "zh-TW" ? "zh-TW" : "en");
    await page.goto(base + "/#/roundtable", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    // the page asks the gateway (up to 60 s, then its template); its "Make this my week" button appears with the plan
    const label = /設為我的本週計畫|Make this my week/;
    const end = Date.now() + timeoutMs;
    let clicked = false;
    while (Date.now() < end && !clicked) {
      clicked = await page.evaluate((src) => { const re = new RegExp(src); const b = [...document.querySelectorAll("button")].find((x) => re.test(x.textContent) && !x.disabled); if (b) { b.click(); return true; } return false; }, label.source);
      if (!clicked) await new Promise((ok) => setTimeout(ok, 1000));
    }
    if (!clicked) throw new Error("the round table did not finish");
    let week = null;
    for (let k = 0; k < 20 && !week; k++) { week = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem("sc.week")); } catch { return null; } }); if (!week) await new Promise((ok) => setTimeout(ok, 500)); }
    if (!week?.days?.length) throw new Error("no week was saved");
    stats.lastMs = Date.now() - t0;
    return { plan: week, llm: llm === true };
  } finally { await closeChrome(browser); }
}

const making = new Map();
// The version of the page's meeting a cached week was made by. A week made before the round table met from the sample
// player's own side (WEEK_VERSION 2; before it, every sample player's week used side A's numbers: WANG Po Wei's goals
// were JEON Hyeok Jin's) is still shown while its replacement is made once, in the background, then replaced.
export const WEEK_VERSION = 2;
// the cached week (an older version's too, while its replacement is made), or null while the first one is made; made
// at most once at a time per player and language
export function planFor(player, lang) {
  const k = key(player, lang), hit = db.weeks[k];
  if (hit && (hit.v ?? 1) >= WEEK_VERSION) return hit.plan;
  if (process.env.WEEKPLAN === "off" || making.has(k)) return hit?.plan ?? null;
  stats.runs++;
  making.set(k, capture(player, lang).then(({ plan, llm }) => {
    if (llm) { db.weeks[k] = { plan, at: Date.now(), source: "roundtable", v: WEEK_VERSION }; save(); stats.ok++; }
    else { stats.failed++; stats.lastError = "the round table fell back to its template (the gateway did not answer); not cached"; }
    return llm ? plan : null;
  }).catch((e) => { stats.failed++; stats.lastError = String(e.message || e); return null; }).finally(() => making.delete(k)));
  return hit?.plan ?? null;
}
// for tests and warm-up: wait for the week
export async function waitFor(player, lang) { planFor(player, lang); await making.get(key(player, lang)); return db.weeks[key(player, lang)]?.plan ?? null; }
export const cached = (player, lang) => db.weeks[key(player, lang)]?.plan ?? null;
