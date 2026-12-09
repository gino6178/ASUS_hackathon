import { useEffect, useRef, useState } from "react";
import Avatar from "./Avatar.jsx";
import { agentChat, agentStatus, agentFeedback } from "../agent.js";
import { useMe } from "../player/me.js";
import { sideFrom } from "../match/side.js";
import { memory } from "../memory.js";
import { scrollBehavior } from "../hooks.js";
import "../pages/lab.css";
import { tr } from "../lang.js";
import { getLang } from "../i18n.js";
import { Cited } from "../chat/cards.jsx";
import "../chat/chat.css";

// Free conversation with one coach agent through the gateway. Every reply is grounded in the match facts sheet; the
// gateway's verifier checks every number before it is shown. "Remember this" also saves the message to player memory,
// which every coach retrieves next time it answers. The UI never names the model, device or URL: when the gateway or
// model is down it shows one short error with Retry, otherwise nothing.
// Suggested questions for an empty chat: two shared, one per coach.
const SUGGEST = { fitness: "What should I train?", tactics: "How do I beat them?", technique: "My weakest shot?", analyst: "Opponent's habits?" };
// the sources a reply cited, by tag: its research findings (E) and coaching documents (D); a match fact (F) has none
const sourcesOf = (r) => Object.fromEntries([...(r?.evidence || []), ...(r?.documents || [])].map((e) => [e.id, e]));
export default function CoachChat({ coach, onRemember }) {
  // whose numbers the coach answers from: the player's side (match/side.js) and their list of matches
  const me = useMe(), { side } = sideFrom(me);
  const mine = (me.matches || []).filter((r) => r.side === "A" || r.side === "B").map((r) => ({ m: r.m, i: r.i || 0, side: r.side }));
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(false);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const box = useRef(null);
  const check = () => { setStatus(null); agentStatus().then(setStatus).catch(() => setStatus({ offline: true })); };
  useEffect(check, []);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: scrollBehavior() }); }, [msgs, busy]);

  const send = async (e, asked) => {
    e?.preventDefault();
    const q = (asked ?? text).trim(); if (!q || busy) return;
    if (keep) { memory.add(q, "note"); setSaved(q); setKeep(false); onRemember?.(); } else setSaved("");
    const history = msgs.map((m) => ({ role: m.role, content: m.text }));
    setMsgs((m) => [...m, { role: "user", text: q }]); setText(""); setBusy(true);
    try {
      // the coaches wait on the model, but never forever: agent.js gives the call up after 90 s, and it is then said as
      // unavailable below
      const r = await agentChat(coach.id, q, history, { side, matches: mine });
      setMsgs((m) => [...m, { role: "assistant", text: r.text, r }]);
    } catch (err) {
      setMsgs((m) => [...m, { role: "assistant", text: tr("Coaches unavailable"), err: true }]);
    }
    setBusy(false);
  };
  // 👍 / 👎 feeds the coaches' nightly reflection (see Lab)
  const rate = (k, value) => {
    const m = msgs[k], q = msgs.slice(0, k).reverse().find((x) => x.role === "user");
    setMsgs((all) => all.map((x, i) => (i === k ? { ...x, rated: value } : x)));
    agentFeedback({ coach: m.r.coach, question: q?.text, reply: m.text, value }).catch(() => {});
  };

  const down = status?.offline || !!status?.llm?.error;
  return (
    <section className="panel coach-chat" style={{ "--cc": coach.color }}>
      <header>
        <h2 className="panel-h">{tr("Talk to {name}", { name: coach.name })}</h2>
        {down && <span className="chat-down" role="alert">{tr("Coaches unavailable")}<button type="button" className="btn ghost sm" onClick={check}>{tr("Retry")}</button></span>}
      </header>
      <div className="chat-log" ref={box} aria-live="polite" aria-relevant="additions">
        {!msgs.length && (
          <div className="chat-suggest">
            {["Where did I lose?", "Plan for next match", SUGGEST[coach.id]].filter(Boolean).map((q) => (
              <button key={q} type="button" className="chip" disabled={busy} onClick={() => send(null, tr(q))}>{tr(q)}</button>
            ))}
          </div>
        )}
        {msgs.map((m, k) => (
          <div key={k} className={`chat-msg ${m.role}`}>
            {m.role === "assistant" && <Avatar coach={coach} size={30} />}
            <div>
              <p>{m.role === "assistant" && !m.err ? <Cited text={m.text} l={getLang()} sources={sourcesOf(m.r)} /> : m.text}</p>
              {m.r && (
                <span className="chat-meta">
                  <b className={m.r.verified.ok ? "ok" : "bad"}>{m.r.verified.ok ? tr(m.r.verified.numbers === 1 ? "✓ {n} figure verified" : "✓ {n} figures verified", { n: m.r.verified.numbers }) : tr("⚠ unverified")}</b>
                  {m.r.cites.length ? ` · ${tr("cites {ids}", { ids: m.r.cites.join(" ") })}` : ""}
                </span>
              )}
              {m.r?.evidence?.length > 0 && (
                <ul className="chat-sources">
                  {m.r.evidence.map((e) => <li key={e.id}>{e.id} · {e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.cite}</a> : e.cite}</li>)}
                </ul>
              )}
              {m.r && !m.r.verified.offline && (
                <span className="chat-rate">
                  <button type="button" className="chip" aria-pressed={m.rated === 1} disabled={!!m.rated} onClick={() => rate(k, 1)} aria-label={tr("Helpful")}>👍</button>
                  <button type="button" className="chip" aria-pressed={m.rated === -1} disabled={!!m.rated} onClick={() => rate(k, -1)} aria-label={tr("Not helpful")}>👎</button>
                  {m.rated ? <span className="chat-noted">{tr("Noted")}</span> : null}
                </span>
              )}
            </div>
          </div>
        ))}
        {busy && <div className="chat-msg assistant" aria-label={tr("{name} is writing", { name: coach.name })}><Avatar coach={coach} size={30} /><p className="dots"><i /><i /><i /></p></div>}
      </div>
      <form className="chat-form" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("Message {name}", { name: coach.name })} aria-label={tr("Message {name}", { name: coach.name })} />
        <label title={tr("Also save this message to player memory")}><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />{tr("Remember this")}</label>
        <button className="btn primary" disabled={!text.trim() || busy} aria-busy={busy}>{tr("Send")}</button>
      </form>
      {saved ? <span className="chat-saved" role="status" title={saved}>{tr("Saved to memory")}</span> : null}
    </section>
  );
}
