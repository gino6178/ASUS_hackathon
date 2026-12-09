// The booking agent's hands: it drives a real browser (headless Chrome on the station) through a venue's booking
// website the way a person would. Each step the local LLM sees the page (title, text, numbered controls) and picks
// one action; code carries it out and takes a screenshot for the trace. Guardrails sit in code, not in the prompt:
//   - the member password is typed by code from the station's config; the model only ever sees {{password}}
//   - the agent stops before any final "Confirm"/"Pay" control and waits for the player's OK
//   - a run has a step budget, a time limit per browser action and for the whole run, and every step is logged
//     with its screenshot
//   - every booking gets its own browser context (its own cookies and tabs), and only BOOKING_MAX run at once;
//     the rest wait their turn, so one stalled site cannot freeze everyone else's booking
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { chat, bookingLane } from "./llm.js";
import * as trace from "./trace.js";

const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const SHOTS = path.resolve(process.env.SHOT_DIR || "data/shots");
const FINAL = /\b(confirm booking|pay|payment|place order|submit payment)\b/i;
const TAKEN = /no longer (free|available)|already (been )?(booked|taken|reserved)|(court|slot|time) (is|was) (taken|gone)|已被(預約|預訂|訂走)/i;
export const LIMITS = {
  max: +(process.env.BOOKING_MAX || 6), // bookings driving the browser at the same time (4 until players could take an offered time)
  stepMs: +(process.env.BOOKING_STEP_MS || 20000), // one browser action (load, click, type, screenshot)
  totalMs: +(process.env.BOOKING_TOTAL_MS || 150000), // one booking, from opening the site to the review page
  queueMs: +(process.env.BOOKING_QUEUE_MS || 120000), // longest wait for a free slot before giving up
  openMax: +(process.env.BOOKING_OPEN_MAX || 24), // review pages kept open for the final confirm
};
const open = new Map(); // party id -> { ctx, page, at } kept on the review page until the player answers

// Chrome's profile folder. Left to itself, puppeteer makes /tmp/puppeteer_dev_chrome_profile-XXXX and removes it only
// on a clean close, so every gateway that was killed or restarted left one behind (121 of them, 7 GB, on the station).
// Every Chrome started here gets its own folder sc-chrome-<pid>-XXXX under CHROME_PROFILE_DIR (default: the system
// temp folder), removed once that Chrome has exited, when this process exits, and, for a process that was killed
// outright, by the next gateway that starts (a folder whose pid no longer runs).
const PROFILES = path.resolve(process.env.CHROME_PROFILE_DIR || os.tmpdir());
const PROFILE = /^sc-chrome-(\d+)-/;
const dropProfile = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { console.error(`[browser] could not remove ${dir}: ${e.message}`); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
export function sweepProfiles() {
  let n = 0;
  try {
    for (const f of fs.readdirSync(PROFILES)) {
      const m = PROFILE.exec(f);
      if (m && +m[1] !== process.pid && !alive(+m[1])) { dropProfile(path.join(PROFILES, f)); n++; }
    }
  } catch { /* no such folder yet */ }
  return n;
}
sweepProfiles();
const chromes = new Map(); // Browser -> { dir, proc, gone: Promise that settles once Chrome exited and its folder is removed }
// puppeteer.launch with a profile folder of our own; closeChrome(b) closes it and waits until its folder is gone
export async function launchChrome(options = {}) {
  fs.mkdirSync(PROFILES, { recursive: true });
  const dir = fs.mkdtempSync(path.join(PROFILES, `sc-chrome-${process.pid}-`));
  let b;
  try { b = await puppeteer.launch({ executablePath: CHROME, headless: true, ...options, userDataDir: dir }); } catch (e) { dropProfile(dir); throw e; }
  const proc = b.process();
  // Chrome closed or crashed: wait for its process to end (it may still be writing to the folder), then remove it
  const gone = new Promise((done) => b.once("disconnected", () => {
    const end = () => { dropProfile(dir); chromes.delete(b); done(); };
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return end();
    proc.once("exit", end);
    setTimeout(() => { try { process.kill(-proc.pid, "SIGKILL"); } catch { proc.kill("SIGKILL"); } }, 5000).unref(); // a Chrome that hangs on close
  }));
  chromes.set(b, { dir, proc, gone });
  return b;
}
export async function closeChrome(b) {
  if (!b) return;
  const c = chromes.get(b);
  await b.close().catch(() => { try { process.kill(-c?.proc?.pid, "SIGKILL"); } catch { /* already gone */ } });
  await c?.gone;
}
// the gateway exits (a restart, SIGTERM, a test's process.exit): no async step runs any more, so end each Chrome's
// process group at once and remove its folder synchronously
process.on("exit", () => {
  for (const { dir, proc } of chromes.values()) {
    if (proc?.pid) { try { process.kill(-proc.pid, "SIGKILL"); } catch { try { proc.kill("SIGKILL"); } catch { /* already gone */ } } }
    dropProfile(dir);
  }
});

let browser = null, launching = null;
const launch = async () => {
  if (browser?.connected) return browser;
  launching ??= launchChrome({ protocolTimeout: LIMITS.stepMs * 2, args: ["--no-sandbox", "--disable-dev-shm-usage"] })
    .then((b) => (browser = b)).finally(() => { launching = null; });
  return launching;
};
// close the booking browser (every open review page with it) and remove its profile folder
export async function shutdown() {
  for (const [k, v] of open) { open.delete(k); await v.ctx.close().catch(() => {}); }
  const b = browser ?? (await launching?.catch(() => null));
  browser = null;
  await closeChrome(b);
}

// at most LIMITS.max bookings in the browser; the others queue and are told where they stand
let active = 0;
const waiting = [];
export const load = () => ({ active, waiting: waiting.length, open: open.size, ...LIMITS });
function acquire(onQueue) {
  if (active < LIMITS.max) { active++; return Promise.resolve(true); }
  return new Promise((resolve) => {
    const w = { resolve, timer: setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); resolve(false); }, LIMITS.queueMs) };
    waiting.push(w); onQueue?.(waiting.length);
  });
}
function release() {
  const w = waiting.shift();
  if (w) { clearTimeout(w.timer); w.resolve(true); } else active--;
}
class Timeout extends Error {}
// one browser action with its own time limit
const within = (ms, what, p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Timeout(`${what} took over ${Math.round(ms / 1000)} s`)), ms); })]).finally(() => clearTimeout(t)); };
// keep only the newest review pages; an older hold is still confirmed directly if its page was closed
async function keep(party, s) {
  open.set(party, s);
  while (open.size > LIMITS.openMax) { const [k, v] = open.entries().next().value; open.delete(k); await v.ctx.close().catch(() => {}); }
}

// what the model sees: the page text and every control with a number
async function observe(page) {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll("a, button, input:not([type=hidden]), select")].filter((e) => e.offsetParent !== null);
    els.forEach((e, i) => e.setAttribute("data-agent", i));
    const label = (e) => (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.placeholder || e.name || "").trim();
    const ctrl = els.map((e, i) => {
      const tag = e.tagName.toLowerCase();
      if (tag === "select") return `[${i}] select "${label(e)}" options: ${[...e.options].map((o) => o.text).join(" | ")} (now: ${e.options[e.selectedIndex]?.text})`;
      if (tag === "input") return `[${i}] input ${e.type} "${label(e)}" value="${e.type === "password" ? (e.value ? "****" : "") : e.value}"`;
      const ctx = e.closest("td") ? ` (${e.closest("tr")?.querySelector("th")?.innerText ?? ""}, ${e.closest("table")?.querySelectorAll("th")[e.closest("td").cellIndex]?.innerText ?? ""})` : "";
      return `[${i}] ${tag} "${(e.getAttribute("aria-label") || e.innerText).trim().slice(0, 60)}"${ctx}`;
    });
    return { url: location.pathname + location.search, title: document.title, text: document.querySelector("main")?.innerText.replace(/\n{2,}/g, "\n").slice(0, 900) ?? "", controls: ctrl.slice(0, 160) };
  });
}

async function shot(page, run, n) {
  const dir = path.join(SHOTS, run); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${String(n).padStart(2, "0")}.jpg`);
  await page.screenshot({ path: file, type: "jpeg", quality: 62 });
  return `/api/shot/${run}/${path.basename(file)}`;
}

// run the site until the review page, in the booking's own browser context, within the time limits.
// Returns { ok: true, hold, text } or { ok: false, reason: "busy" | "timeout" | "taken" | "steps" | "error", text }.
// onQueue(position) is called when the booking has to wait for a free slot.
export async function prepare({ party, site, goal, secrets, hint = () => "", onQueue }) {
  const t0 = Date.now();
  if (!(await acquire(onQueue))) {
    trace.step("check", "browser: no free slot", { waited: `${Math.round((Date.now() - t0) / 1000)} s`, running: active });
    return { ok: false, reason: "busy", text: "too many bookings were running" };
  }
  if (Date.now() - t0 > 1000) trace.step("tool", "browser: waited for a free slot", { waited: `${Math.round((Date.now() - t0) / 1000)} s` });
  let ctx = null, kept = false, timer;
  try {
    const b = await within(LIMITS.stepMs, "starting the browser", launch());
    ctx = await within(LIMITS.stepMs, "opening a browser context", b.createBrowserContext());
    const deadline = new Promise((_, no) => { timer = setTimeout(() => no(new Timeout(`the booking took over ${Math.round(LIMITS.totalMs / 1000)} s`)), LIMITS.totalMs); });
    // the agent's model calls run in the booking lane: behind live replies, ahead of background work
    const stop = { now: false }, driving = bookingLane(() => drive(ctx, { party, site, goal, secrets, hint, stop }));
    driving.catch(() => {}); // after a timeout it may still settle (rejected, once its context is closed)
    const r = await Promise.race([driving, deadline]).catch((e) => { stop.now = true; throw e; });
    if (r.ok) { kept = true; await keep(party, { ctx, page: r.page, at: Date.now() }); delete r.page; }
    return r;
  } catch (e) {
    const reason = e instanceof Timeout || /timed? ?out|timeout/i.test(String(e.message)) ? "timeout" : "error";
    trace.step("check", `browser: stopped (${reason})`, { error: String(e.message).slice(0, 200) });
    return { ok: false, reason, text: String(e.message).slice(0, 160) };
  } finally {
    clearTimeout(timer);
    if (!kept) await ctx?.close().catch(() => {}); // closing the context also ends any action still waiting in it
    release();
  }
}

// every JSON object in the model's answer that names an action, in order (at most 3); string-aware, because a value
// like "{{password}}" has braces in it
export function actions(t) {
  const out = [];
  let depth = 0, start = -1, str = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = depth > 0;
    else if (c === "{") { if (!depth++) start = i; }
    else if (c === "}" && depth && !--depth) {
      try { const a = JSON.parse(t.slice(start, i + 1)); if (a && ["click", "type", "select"].includes(a.action)) out.push(a); } catch { /* not an action */ }
    }
  }
  return out.slice(0, 3);
}

async function drive(ctx, { party, site, goal, secrets, hint, stop }) {
  const S = LIMITS.stepMs;
  const page = await within(S, "opening a tab", ctx.newPage());
  page.setDefaultTimeout(S); page.setDefaultNavigationTimeout(S);
  await within(S, "setting up the tab", page.setViewport({ width: 1280, height: 800 }));
  const run = trace.current()?.id ?? party, history = [], seen = new Map();
  await within(S, "loading the booking site", page.goto(site, { waitUntil: "domcontentloaded" }));
  trace.step("tool", "browser: open the booking site", { url: site, shot: await within(S, "taking a screenshot", shot(page, run, 0)) });
  for (let n = 1; n <= 16; n++) {
    if (stop.now) return { ok: false, reason: "timeout", text: "stopped" };
    const o = await within(S, "reading the page", observe(page));
    const hold = o.text.match(/Reservation hold (b[a-z0-9]+)/);
    if (hold) { trace.step("check", "browser: reached the review page, stopping before the final confirm", { hold: hold[1] }); return { ok: true, hold: hold[1], text: o.text, page }; }
    // the site says the slot went to someone else: going back to the timetable cannot bring it back, so stop here
    // and let the booking agent offer the nearest free times instead of spending the rest of the step budget
    if (TAKEN.test(`${o.title}\n${o.text.slice(0, 300)}`)) { trace.step("check", "browser: the site says the court is no longer free", { step: n }); return { ok: false, reason: "taken", text: o.text.split("\n")[0].slice(0, 120) }; }
    // the agent's plan says what this page is for; the model picks the action that moves it forward
    const step = hint(o);
    const r = await chat([
      { role: "system", content: `You operate a website for a user, one action at a time. Overall goal: ${goal}
Reply with one JSON object only: {"action": "click"|"type"|"select", "id": control number, "value": "text to type or option to choose"}.
Use "select" only on select controls and "type" only on inputs. Do not type into a field that already has the right value. Never click a control that confirms a booking or pays.` },
      { role: "user", content: `Page: ${o.title} (${o.url})\n${o.text}\n\nControls:\n${o.controls.join("\n")}\n\nOn this page: ${step || "move towards the goal"}\nDone on this page: ${(seen.get(o.url) || []).join("; ") || "nothing yet"}\nNext action?` },
    ], { maxTokens: 80, temperature: 0, purpose: "browser: decide the next action" });
    // the model often answers with two actions on one line (type the password, then click "Log in"); reading that
    // as one broken object made it repeat the login until the step budget ran out. Carry them out in order, up to
    // the first click, which may load a new page.
    const acts = actions(r.text), done = seen.get(o.url) ?? (seen.set(o.url, []), seen.get(o.url));
    if (!acts.length) { done.push("(no action read: reply with one JSON object)"); continue; }
    for (const a of acts) {
      const el = await within(S, "finding the control", page.$(`[data-agent="${a.id}"]`));
      if (!el) { done.push(`(there is no control ${a.id})`); break; }
      const { what, tag, now } = await within(S, "reading the control", el.evaluate((e) => ({ what: (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.innerText || e.name || "").trim().replace(/\s+/g, " ").slice(0, 50),
        tag: e.tagName.toLowerCase(), now: (e.tagName === "SELECT" ? e.options[e.selectedIndex]?.text : e.value) ?? "" })));
      if (a.action === "select" && tag !== "select") a.action = tag === "input" ? "type" : "click";
      if (a.action === "type" && tag !== "input") a.action = "click";
      const key = `${a.action} ${what} ${a.value ?? ""}`;
      const value = String(a.value ?? "").replace("{{password}}", secrets.password).replace(/^\*+$/, secrets.password);
      // skip a repeat only when the field already shows that value (the password is compared as it would be typed)
      if (a.action !== "click" && a.value && String(now).toLowerCase() === value.toLowerCase()) { done.push(`(${what} already shows ${/password/i.test(what) ? "****" : a.value}; do the next thing)`); continue; }
      if (a.action === "click" && FINAL.test(what)) { history.push("(stopped: final confirm is for the player)"); break; }
      if (a.action === "type") await within(S, `typing into "${what}"`, (async () => { await el.click({ clickCount: 3 }); await el.type(value); })());
      else if (a.action === "select") await within(S, `choosing in "${what}"`, el.evaluate((e, v) => { const t = v.toLowerCase(), opts = [...e.options]; const o = opts.find((x) => x.text.toLowerCase() === t || x.value === v) ?? opts.find((x) => x.text.toLowerCase().startsWith(t)) ?? opts.find((x) => x.text.toLowerCase().includes(t)); if (o) { e.value = o.value; e.dispatchEvent(new Event("change", { bubbles: true })); } }, value));
      else await within(S, `clicking "${what}"`, Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => {}), el.click()]));
      const shown = a.action === "type" && /password/i.test(what + a.value) ? "****" : a.value ?? "";
      history.push(`${a.action} "${what}"${shown ? ` = ${shown}` : ""}`); done.push(key);
      trace.step("tool", `browser: ${a.action} "${what}"${shown ? ` = ${shown}` : ""}`, { shot: await within(S, "taking a screenshot", shot(page, run, n)) });
      if (a.action === "click") break;
    }
  }
  trace.step("check", "browser: stopped (out of steps)", { steps: 16 });
  return { ok: false, reason: "steps", text: "the agent ran out of steps" };
}

// after the player's OK: press the final confirm on the page the agent left open, and read the reference
export async function confirm(party) {
  const s = open.get(party); if (!s) return null;
  const { page } = s, run = trace.current()?.id ?? party, S = LIMITS.stepMs;
  open.delete(party);
  try {
    await within(S, "clicking Confirm booking", Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => {}), page.click("#confirm")]));
    const text = await within(S, "reading the page", page.evaluate(() => document.querySelector("main")?.innerText ?? ""));
    const ref = text.match(/Reference\s+(TS-[A-Z0-9]+)/)?.[1] ?? null;
    trace.step("tool", "browser: confirm booking (the player said yes)", { reference: ref, shot: await within(S, "taking a screenshot", shot(page, run, 99)) });
    return ref;
  } finally { await s.ctx.close().catch(() => {}); }
}
export const forget = async (party) => { const s = open.get(party); if (s) { open.delete(party); await s.ctx.close().catch(() => {}); } };
