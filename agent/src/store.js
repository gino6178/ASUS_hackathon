// Player store on this machine: who is linked on Telegram, what each coach has learned about them (memory),
// the conversation so far, the latest agreed training plan, and the 24-hour coach's lists: food at home (pantry),
// calendar events and the training log. One JSON file; /forget wipes a player's entry.
import path from "node:path";
import * as atomic from "./atomic.js";

const FILE = path.resolve(process.env.STORE_FILE || "data/players.json");
// a damaged file is loaded from its backup (atomic.js), never silently replaced by an empty store
let db = atomic.readJson(FILE, () => ({ players: {} }));
// Writes are batched: the whole file is rewritten at most once per STORE_FLUSH_MS (default 500 ms), so thousands of
// players updated in the same moment cost one write, not thousands. STORE_FLUSH_MS=0 writes on every change.
const FLUSH_MS = +(process.env.STORE_FLUSH_MS ?? 500);
export const saveStats = { requested: 0, written: 0, writeMs: 0, lastWriteMs: 0, bytes: 0 };
let timer = null, scrub = false;
const write = () => {
  timer = null;
  const t0 = performance.now(), s = JSON.stringify(db, null, 1);
  // atomic: temp file, fsync, rename; after a /forget the backup is overwritten too, so the deleted player is gone from both.
  // A failed write (a full disk) leaves the last good file in place and is tried again in 5 s instead of crashing the gateway.
  try { atomic.writeSync(FILE, s, { scrub }); scrub = false; } catch (e) {
    saveStats.failed = (saveStats.failed || 0) + 1; console.error(`[store] could not save ${FILE}: ${e.message}; trying again in 5 s`);
    timer ??= setTimeout(write, 5000); timer.unref?.(); return;
  }
  const ms = performance.now() - t0;
  saveStats.written++; saveStats.writeMs = Math.round(saveStats.writeMs + ms); saveStats.lastWriteMs = +ms.toFixed(1); saveStats.bytes = s.length;
};
const save = () => { saveStats.requested++; if (!FLUSH_MS) return write(); timer ??= setTimeout(write, FLUSH_MS); };
export const flush = () => { if (timer) { clearTimeout(timer); write(); } };
process.on("exit", flush);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));

// players linked before the 24-hour coach existed get its empty lists
const shape = (p) => { if (p) { p.pantry ??= []; p.events ??= []; p.logs ??= []; } return p; };
export const players = () => Object.values(db.players).map(shape);
export const get = (id) => shape(db.players[id]);
export function update(id, fn) { const p = get(id); if (p) { fn(p); save(); } return p; }

export function link(id, name) {
  // athlete: none until the player picks one; the coaches then use the demo's sample player (coach.js sheetFor), never
  // side A by default
  db.players[id] ??= { id, name, athlete: null, linkedAt: Date.now(), memories: [], history: [], plan: null, pantry: [], events: [], logs: [], prefs: { reminderHour: 7, coach: "head" } };
  db.players[id].name = name;
  save(); return db.players[id];
}
export function forget(id) { delete db.players[id]; scrub = true; save(); }

export function remember(id, items) {
  const p = db.players[id]; if (!p) return [];
  const fresh = items.filter((t) => t && !p.memories.some((m) => m.text.toLowerCase() === t.toLowerCase()));
  fresh.forEach((text) => p.memories.push({ text, at: Date.now(), source: "chat" }));
  p.memories = p.memories.slice(-40); save(); return fresh;
}

export function addTurn(id, role, content, meta = {}) {
  const p = db.players[id]; if (!p) return;
  p.history.push({ role, content, at: Date.now(), ...meta });
  p.history = p.history.slice(-60); save();
}

export function setPlan(id, plan) { const p = db.players[id]; if (p) { p.plan = { ...plan, at: Date.now() }; save(); } }
export function setPref(id, k, v) { const p = db.players[id]; if (p) { p.prefs[k] = v; save(); } }
export function markReminded(id, day, key = "lastReminder") { const p = db.players[id]; if (p) { p.prefs[key] = day; save(); } }
