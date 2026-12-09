// Client for the agent gateway (../agent): coach chat on the local LLM, Telegram status and plan delivery.
// The gateway runs on the coaching station; set VITE_AGENT_URL if it is not on this machine.
import { getLang } from "./i18n.js";
export const AGENT_URL = (import.meta.env.VITE_AGENT_URL || "http://127.0.0.1:8787").replace(/\/$/, "");

// Every call gives up in time, like account.js call(): 90 s for the coach chat and the round table (they wait on the
// model), 10 minutes for a research or reflection run (the Lab's buttons: minutes of model work), 10 s for the rest. A
// timeout or no connection is an error with status 0 and `timeout`, so a caller can say "Coaches unavailable" instead
// of waiting forever. (The same limits as account.js timeoutOf, which imports this file, so they are written here.)
const timeoutOf = (path) => (/^\/api\/(research|evolve)\/run\b/.test(path) ? 600000 : /^\/api\/(chat|roundtable)\b/.test(path) ? 90000 : 10000);
async function call(path, body) {
  const timeout = timeoutOf(path);
  let r;
  try {
    r = await fetch(AGENT_URL + path, { ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
      ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  } catch (e) {
    throw Object.assign(new Error(e?.name === "TimeoutError" ? "timeout" : "offline"), { status: 0, timeout: e?.name === "TimeoutError" });
  }
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error || `gateway ${r.status}`), { status: r.status });
  return r.json().catch(() => { throw Object.assign(new Error("not JSON"), { status: r.status }); });
}
export const agentStatus = () => call("/api/status");
export const agentPlayers = () => call("/api/players");
// lang: the interface language, so the coaches answer (and the round table meets) in it. who: { side, matches }, the
// player's side ("A" | "B", match/side.js) and their matches ([{ m, i, side }]), so the coach answers from that
// player's numbers (the gateway validates both and otherwise uses the account's or the demo player's)
export const agentChat = (coach, message, history, who = {}) => call("/api/chat", { coach, message, history, lang: getLang(), ...who });
export const agentNotify = (plan, text) => call("/api/notify", { plan, text });
export const agentRemind = () => call("/api/remind", {});
// the self-evolving staff: knowledge base from the research agent, playbooks, proposals and feedback
export const agentKb = () => call("/api/kb");
export const agentKbSearch = (q) => call(`/api/kb/search?q=${encodeURIComponent(q)}`);
export const agentResearch = (topics) => call("/api/research/run", { topics, maxPapers: 6 });
export const agentPlaybooks = () => call("/api/playbooks");
export const agentEvolve = () => call("/api/evolve/run", {});
export const agentDecide = (coach, id, approve) => call("/api/evolve/decide", { coach, id, approve });
export const agentRollback = (coach) => call("/api/evolve/rollback", { coach });
export const agentRetire = (coach, id) => call("/api/evolve/retire", { coach, id });
export const agentFeedback = (fb) => call("/api/feedback", fb);
// the club's courts and the games the booking agent is organising
export const agentVenue = () => call("/api/venue");
// what the agents did: recent runs with their LLM calls, tool calls, checks, messages and human confirmations
export const agentTrace = (n = 40, kind = null) => call(`/api/trace?n=${n}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`);

// the round table held by the coach agents on the local model
export const agentRoundTable = (b) => call("/api/roundtable", { lang: getLang(), ...b });
