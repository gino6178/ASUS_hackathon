import { useEffect, useState } from "react";
import { agentStatus, agentPlayers, agentRemind, agentVenue } from "../agent.js";
import { Stats, Stat } from "../components/Stat.jsx";
import Icon from "../components/Icon.jsx";
import { COACHES } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import { tr } from "../lang.js";
import { getLang } from "../i18n.js";
import { useAccount } from "../account.js";
import { DemoPill } from "../chat/cards.jsx";
import "./lab.css";

// Messages: the coaching staff outside the app. The Telegram bot, the linked players,
// what the coaches learned from each conversation, and the conversation itself. Sending reminders needs a coach's account
// (admin on GET /api/status or the account); a guest has no linked players of its own (GET /api/players answers 403).
const coachOf = (id) => COACHES.find((c) => c.id === id);
const when = (t) => new Date(t).toLocaleString(getLang() === "zh-TW" ? "zh-TW" : "en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const KINDS = { training: "training", match: "match", exam: "exam", other: "other" };
const COACH_IDS = { head: "Head Coach", tactics: "Coach Lin", technique: "Coach Kai", fitness: "Coach Ren", analyst: "Coach Ada", nutrition: "Coach Mei" };

export default function Messages() {
  const [st, setSt] = useState(null), [ps, setPs] = useState([]), [err, setErr] = useState(null), [msg, setMsg] = useState("");
  const { user } = useAccount(), admin = st?.admin === true || user?.admin === true;
  // a guest has no players of its own: the list is asked for only when signed in (a guest's call would only be a 403)
  const refresh = () => Promise.all([agentStatus(), user ? agentPlayers().catch(() => []) : []]).then(([a, b]) => { setSt(a); setPs(b); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { refresh(); const id = setInterval(refresh, 5000); return () => clearInterval(id); }, []);
  const tg = st?.telegram;

  return (
    <div className="page messages">
      <header className="report-head">
        <div>
          <h1 className="h1">{tr("Telegram coach")}</h1>
        </div>
        <div className="cta-row">
          <button className="btn ghost" disabled={!admin || !ps.some((p) => p.plan)} title={!admin ? tr("Sending reminders needs a coach account.") : ps.some((p) => p.plan) ? undefined : tr("Send a plan from the round table first")}
            onClick={() => agentRemind().then((r) => setMsg(tr("Reminder sent to {n} player(s).", { n: r.sent.length }))).catch((e) => setMsg(e.message))}>{tr("Send reminder")}</button>
        </div>
      </header>
      {err && <div className="notice" role="alert"><b>{tr("Coaches unavailable")}</b> <button className="link" onClick={() => location.reload()}>{tr("Retry")}</button></div>}
      {!admin && <p className="status-line" role="note">{tr("Sending reminders needs a coach account.")}</p>}
      {msg && <p className="status-line" role="status">{msg}</p>}

      <Stats label={tr("Status")}>
        <Stat v={tg?.bot ? `@${tg.bot}` : tg?.enabled ? "…" : "–"} l={tr("Telegram bot")} tone={tg?.bot ? "good" : "bad"} />
        <Stat v={st?.players ?? "–"} l={tr("Players linked")} />
      </Stats>
      <Courts />
      {ps.map((p) => (
        <section key={p.id} className="panel msg-player">
          <header><h3>{p.name}</h3><span className="row-sub">{tr(COACH_IDS[p.prefs.coach] ?? p.prefs.coach)} · {p.prefs.reminderHour}:00</span></header>
          <div className="msg-grid">
            <div>
              <h4>{tr("Learned from conversations")}</h4>
              {p.memories.length ? <ul className="msg-mem">{p.memories.map((m, k) => <li key={k}>{m.text}<span className="row-sub"> · {when(m.at)}</span></li>)}</ul> : <p className="empty-line">–</p>}
              <h4>{tr("Plan on file")}</h4>
              {p.plan ? <ul className="msg-mem">{(p.plan.goals || []).map((g, k) => <li key={k}>{typeof g === "string" ? g : g.text}</li>)}</ul> : <p className="empty-line">–</p>}
              <h4>{tr("Calendar")}</h4>
              {p.events?.length ? <ul className="msg-mem">{p.events.slice(-8).map((e) => <li key={e.id}>{e.date} {e.start}{e.end ? `–${e.end}` : ""} · {e.title}<span className="row-sub"> · {tr(KINDS[e.kind] ?? e.kind)}</span></li>)}</ul> : <p className="empty-line">–</p>}
              <h4>{tr("Training log")}</h4>
              {p.logs?.length ? <ul className="msg-mem">{p.logs.slice(-6).reverse().map((l, k) => <li key={k}>{l.date} · {l.what}{l.minutes ? tr(", {n} min", { n: l.minutes }) : ""}{l.pain ? <span className="bad"> · {tr("pain:")} {l.pain}</span> : null}</li>)}</ul> : <p className="empty-line">–</p>}
              <h4>{tr("Food at home")}</h4>
              {p.pantry?.length ? <p className="small">{p.pantry.map((x) => x.item).join(getLang() === "zh-TW" ? "、" : ", ")}</p> : <p className="empty-line">–</p>}
            </div>
            <div className="msg-log">
              {p.history.map((h, k) => {
                const c = coachOf(h.coach);
                return (
                  <div key={k} className={`chat-msg ${h.role}`} style={{ "--cc": c?.color ?? "#C3CACD" }}>
                    {h.role === "assistant" && (c ? <Avatar coach={c} size={28} /> : <span />)}
                    <div><p>{h.content}</p>{h.role === "assistant" && <span className="tiny chat-meta">{h.verified ? tr("✓ verified") : tr("⚠ unverified")}{h.cites?.length ? ` · ${h.cites.join(" ")}` : ""} · {when(h.at)}</span>}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

// games the booking agent is organising; the map view is on the Find a court page
const STATE = { choosing: "choosing a slot", inviting: "waiting for friends", confirming: "waiting for the host to confirm", booked: "booked", cancelled: "cancelled", expired: "hold expired" };
const FORMAT = { singles: "singles", doubles: "doubles" };
function Courts() {
  const [v, setV] = useState(null);
  useEffect(() => { const f = () => agentVenue().then(setV).catch(() => {}); f(); const id = setInterval(f, 8000); return () => clearInterval(id); }, []);
  if (!v) return null;
  return (
    <section className="panel courts">
      <h2 className="panel-h">{tr("Games")}<DemoPill l={getLang()} /></h2>
      <a className="btn ghost sm" href="#/courts"><Icon name="court" size={16} />{tr("Find a court")}</a>
      {v.parties.length ? <ul className="msg-mem">{v.parties.slice(0, 8).map((p) => {
        const s = p.booking ? v.upcoming.find((b) => b.id === p.booking) : null, venue = s ? v.venues.find((x) => x.id === s.venue) : null;
        return <li key={p.id}><b>{p.hostName}</b> · {tr(FORMAT[p.format] ?? p.format)}{s ? ` · ${venue?.name ?? ""} ${s.date.slice(5)} ${s.start}-${s.end} ${tr("court {n}", { n: s.court })}` : ""} · {p.invitees.map((x) => `${x.name} ${x.answer === true ? "✓" : x.answer === false ? "✗" : "…"}`).join(", ") || tr("no invitees")} · <span className={p.status === "booked" ? "ok" : "muted"}>{tr(STATE[p.status] ?? p.status)}</span></li>;
      })}</ul> : <p className="empty-line">–</p>}
    </section>
  );
}
