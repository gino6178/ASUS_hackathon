// An optional CPU fast path for the booking agent: which of the court times that work the player would like best,
// read in one forward pass by Serve's decision model (Llama-3.2-1B-Serve-Decision-v4, int4 GGUF on llama.cpp,
// decider/worker.py) instead of a call to the 8B on the L4. The booking agent (booking.js) already finds the times
// that work for everyone and ranks them by fairness (venue.search); this only says which of them to suggest first.
//   BOOKING_DECIDER=on   ask the worker (DECIDER_URL, default http://127.0.0.1:11447) and mark its pick in the list
//                        the player sees; anything that fails or is unsure (DECIDER_SURE, 0.6) leaves the list as it is
// Off by default. Measured on 120 generated cases (test/decider_eval.mjs, docs/serve_ports.md): it agreed with the 8B's
// pick on 59% (64% of the 92 it was sure of), and took 1.45 s at p50 on 4 CPU threads against 0.10 s for the 8B on the
// L4 (one token, its prefix cached). The 8B agreed with itself on only 56% when the other times were listed in reverse
// order, so neither is a stable truth here; the switch needed 90% and faster, and gets neither.
// The prompt is Serve's (decider/prompt.py: one line per time with its "works?" marker, then the options as letters
// in time order, A yes to the proposed time, Z can't play); the case is built here from ShuttleCoach's slots.
export const on = () => process.env.BOOKING_DECIDER === "on";
const URL_ = () => (process.env.DECIDER_URL || "http://127.0.0.1:11447").replace(/\/$/, "");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const mins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// a time in words, as Serve's agents write it: "Sat 13 Dec 19:00–21:00 at Da'an Sports Center"
export const spell = (s, minutes) => { const d = new Date(`${s.date}T12:00`); return `${DAYS[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${s.start}–${hm(mins(s.start) + minutes)} at ${s.name}`; };

// the decision for one player: profile (who they are, when they are free, their habits in words), the slots that work
// (venue.search's, fairest first: the first one is the proposed time), the game's format and length
export function caseOf({ name, format = "singles", hours = 2, level = "club", free = [], habits = [], limit = null, slots }) {
  const first = String(name || "The player").split(" ")[0], minutes = Math.round(hours * 60);
  const offers = slots.map((s, i) => ({ id: `t${i + 1}`, text: spell(s, minutes), trip: s.trip ?? null, date: s.date, start: s.start }));
  return {
    profile: `You are ${first}'s agent. ${first} plays ${format}, level ${level}. Free: ${free.join(", ") || "any time this week"}.${limit ? ` Health limit: ${limit}.` : ""} ${habits.join(" ")}`.trim(),
    name: first, sport: "badminton", format, minutes, cur: offers[0]?.id, offers, works: offers.map((o) => o.id), short: true,
  };
}
// the options as prompt.py declares them: A = yes to the proposed time, B... the other times in time order, Z = none
export function options(c) {
  const alts = c.offers.filter((o) => o.id !== c.cur).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return [{ letter: "A", kind: "accept", id: c.cur }, ...alts.map((o, i) => ({ letter: "BCDEFGHIJKLM"[i], kind: "counter", id: o.id })), { letter: "Z", kind: "decline", id: null }];
}

export const stats = { asked: 0, answered: 0, unsure: 0, failed: 0, ms: 0 };
// { pick: { letter, kind, id, p }, options, ms } or null (off, not running, too slow, unsure)
export async function decide(c, { timeoutMs = +(process.env.DECIDER_TIMEOUT_MS || 4000), sure = +(process.env.DECIDER_SURE || 0.6) } = {}) {
  stats.asked++;
  const t0 = Date.now();
  try {
    const r = await fetch(`${URL_()}/decide`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify({ ...c, max_wait_ms: timeoutMs, deadline: Date.now() + timeoutMs }) });
    if (!r.ok) throw new Error(`decider ${r.status}`);
    const j = await r.json(); stats.ms += Date.now() - t0;
    if (j.pick.p < sure) { stats.unsure++; return null; }
    stats.answered++;
    return { ...j, wall: Date.now() - t0 };
  } catch { stats.failed++; return null; }
}
// for booking.js: the index of the slot to suggest, or null. The player still picks; nothing is booked by this.
export async function suggest(player, req, slots) {
  if (!on() || slots.length < 2) return null;
  const mem = (player?.memories || []).map((m) => m.text.replace(/^Player said: /, ""));
  const limit = mem.find((t) => /(knee|ankle|shoulder|back|wrist|膝|腳踝|肩|腰)/i.test(t) && /(sore|pain|hurt|injur|痛|痠|傷)/i.test(t)) ?? null;
  const c = caseOf({ name: player?.name, format: req.format, hours: req.hours, level: player?.level ?? "club", free: [`${req.from}-${req.to} on the days asked`], habits: mem.filter((t) => t !== limit).slice(-4), limit,
    slots: slots.map((s) => ({ ...s, trip: s.dists?.find((d) => d.name === player?.name)?.min ?? s.maxMin })) });
  const r = await decide(c);
  if (!r || r.pick.kind === "decline") return null;
  const i = c.offers.findIndex((o) => o.id === r.pick.id);
  return i >= 0 ? { index: i, p: r.pick.p, ms: r.ms } : null;
}
