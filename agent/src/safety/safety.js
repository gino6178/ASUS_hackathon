// What the safety checks did, for /api/safety and the status page: when a message or a reply was checked, by which
// guard, the verdict and what happened. Never the text: not what the player wrote, not what a model wrote.
//   on       "message"  what the player wrote, before a coach acts on it (Llama Guard 3)
//            "reply"    a model's reply for the player, before it is sent (Llama Guard 3)
//            "plan"     a round table's plan as the player will see it, every model-written turn and note at once,
//                       at the end of the meeting (Llama Guard 3)
//            "meeting"  a single round-table turn or note checked on its own (Llama Guard 3)
//            "documents" text from outside that a model will read: retrieved documents, uploaded file names, scraped
//                       text (Prompt Guard 2)
//   verdict  "safe" | "flagged" | "not checked" (the guard did not answer: off, not running, too slow, busy)
//   action   "passed" | "passed unchecked" (a model's text that went out without a verdict) | "refused" | "helpline" |
//            "busy" (a message answered "busy, try again": the guard had no place for it in time) | "replaced" | "left out"
// Kept in memory only, the latest 600 checks. Ported from Serve (github.com/gino6178/serve-meta-hackathon,
// agent/src/safety/safety.js, MIT, the same author), without its per-player scopes.
const recent = [];
export function note(x) {
  const row = { at: Date.now(), ...x };
  recent.push(row);
  if (recent.length > 600) recent.shift();
  return row;
}
// the latest checks, newest first; channel: only those from one channel (web, telegram, messenger, roundtable)
export const list = ({ n = 30, channel = null } = {}) => recent.filter((r) => !channel || r.channel === channel).slice(-Math.max(1, Math.min(200, n))).reverse();
// what the guards did since the gateway started, by kind of check
export function tally() {
  const t = {};
  for (const r of recent) {
    const k = (t[r.on] ||= { checked: 0, flagged: 0, notChecked: 0 });
    if (r.verdict === "not checked") k.notChecked++; else k.checked++;
    if (r.verdict === "flagged") k.flagged++;
  }
  return t;
}
