import { useEffect, useMemo, useRef, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { useMe } from "../player/me.js";
import { usePlayerData } from "../player/ui.jsx";
import { openHref } from "../player/catalog.js";
import { useThread, loadThread, send, retryNow } from "./api.js";
import Card, { fromChat, MatchMedia, Cited, DemoPill } from "./cards.jsx";
import { scoreLine } from "../player/result.js";
import Mic from "./Mic.jsx";
import { runDo } from "./do.js";
import Icon from "../components/Icon.jsx";
import { Num } from "../components/Stat.jsx";
import "./chat.css";

// The chat with your agent, a tool beside the dashboard: a short greeting, your latest match as a card, a few quick
// replies, and the box pinned at the bottom. Every answer is a short line plus cards with buttons (chat/cards.jsx).
// Full page at #/chat, or embedded in the 問教練 sheet (components/Assistant.jsx), where draft is a question the page
// suggests: the first chip and the box's placeholder, sent only when the player taps it; the box itself starts empty.
export const CHIPS = [
  { en: "How did I play last match?", zh: "我上一場打得怎樣" },
  { en: "Find me a game", zh: "幫我約球" },
  { en: "Upload a match", zh: "上傳比賽" },
  { en: "What should I train this week?", zh: "這週練什麼" },
];

export default function Chat({ embedded = false, draft = "" }) {
  const l = useLang(), t = (o) => pick(o, l), me = useMe();
  const { thread, busy, error, retry } = useThread();
  const [, tick] = useState(0);
  useEffect(() => { if (!retry) return; const ms = retry.at - Date.now(); if (ms <= 0) return; const id = setTimeout(() => tick((n) => n + 1), ms); return () => clearTimeout(id); }, [retry]);
  const lastMsg = (thread?.messages || []).length - 1;
  const [text, setText] = useState("");
  const [hint, setHint] = useState(String(draft || "").trim()); // gone once it has been asked
  const end = useRef(null), box = useRef(null);
  const uid = me.mode === "user" ? me.user.id : me.mode === "guest" ? `g:${me.name}` : null;
  useEffect(() => { loadThread(); }, [uid]);
  // a laptop focuses the box at once; a phone waits for a tap, so the keyboard does not cover the suggestion
  useEffect(() => { if (embedded && innerWidth > 640) box.current?.focus({ preventScroll: true }); }, []);
  const msgs = thread?.messages || [];
  const lastAgent = msgs.map((m) => m.role).lastIndexOf("agent");
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length, busy]);
  // the agent's answer can also do something (open a match, a rally in 3D, a coach): carry it out, as the dock does
  const go = (s) => { const x = (s ?? text).trim(); if (!x) return; setText(""); if (x === hint) setHint(""); send(x).then((j) => runDo(j?.reply?.do)).catch(() => null); };
  return (
    <div className={`chathome${embedded ? " embedded" : ""}`} lang={l}>
      <ol className="ch-log" aria-live="polite">
        <li className="msg agent">
          <span className="msg-av" aria-hidden="true">SC</span>
          <div className="msg-body">
            <p className="msg-text">{t({ en: `Hi ${me.name}. What's next?`, zh: `嗨，${me.name}。今天想做什麼？` })}</p>
            {!msgs.length && <Latest me={me} />}
          </div>
        </li>
        {msgs.map((m, k) => (
          <li key={m.id} className={`msg ${m.role === "user" ? "user" : "agent"}${m.busy || m.error ? " muted" : ""}`}>
            {m.role !== "user" && <span className="msg-av" aria-hidden="true">SC</span>}
            <div className="msg-body">
              {m.text && <p className="msg-text">{m.role === "user" ? m.text : <Cited text={m.text} l={l} sources={(m.cards || []).find((c) => c.type === "coach")?.sources} />}</p>}
              {m.role !== "user" && m.demo && !(m.cards || []).some((c) => c.demo) && <DemoPill l={l} />}
              {(m.busy || m.error) && k === lastMsg && retry?.run && (
                <button type="button" className="chip ch-retry" disabled={busy || Date.now() < retry.at} onClick={retryNow}>{t({ en: "Try again", zh: "再試一次" })}</button>
              )}
              {(m.cards || []).map((c) => <Card key={c.id} c={c} stale={k < lastAgent} />)}
            </div>
          </li>
        ))}
        {busy && <li className="msg agent"><span className="msg-av" aria-hidden="true">SC</span><div className="msg-body"><p className="msg-text typing" aria-label={t({ en: "Typing", zh: "輸入中" })}><i /><i /><i /></p></div></li>}
        {error && (
          <li className="msg agent"><div className="msg-body"><p className="msg-err" role="alert">{error === "busy" ? t({ en: "Too many messages, wait a moment", zh: "訊息太多，請稍等" }) : t({ en: "Agent unavailable", zh: "暫時無法連線" })} <button type="button" className="link" onClick={loadThread}>{t({ en: "Retry", zh: "重試" })}</button></p></div></li>
        )}
        <li ref={end} className="ch-end" aria-hidden="true" />
      </ol>
      <div className="ch-dock">
        <div className="ch-chips" role="group" aria-label={t({ en: "Quick replies", zh: "快速回覆" })}>
          {hint && <button type="button" className="chip ch-hint" disabled={busy} onClick={() => go(hint)}>{hint}</button>}
          {CHIPS.filter((c) => t(c) !== hint).map((c) => <button key={c.en} type="button" className="chip" disabled={busy} onClick={() => go(t(c))}>{t(c)}</button>)}
        </div>
        <form className="ch-box" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <label htmlFor="chat-in" className="sr-only">{t({ en: "Message", zh: "訊息" })}</label>
          <input id="chat-in" ref={box} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder={hint || t({ en: "Message", zh: "訊息" })} enterKeyHint="send" />
          <Mic onText={(w) => { setText((x) => (x.trim() ? `${x.trim()} ${w}` : w)); box.current?.focus(); }} />
          <button className="send-btn" disabled={!text.trim() || busy} aria-label={t({ en: "Send", zh: "傳送" })}><Icon name="next" size={20} /></button>
        </form>
      </div>
    </div>
  );
}

// the latest analysed match, as a card, before the thread has anything (from the player's own match list)
export function Latest({ me }) {
  const l = useLang(), t = (o) => pick(o, l);
  const { rows } = usePlayerData(me.loading ? null : me.matches);
  const s = useMemo(() => rows.map((r) => r.sum).filter(Boolean).sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0], [rows]);
  if (!s) return null;
  const score = s.points ? scoreLine(s.games.map((g) => [g.me, g.them])) : null;
  const tiles = [
    s.points ? [s.winPct, "%", { en: "Points won", zh: "得分率" }] : [s.rallies, "", { en: "Rallies", zh: "回合" }],
    s.points ? [s.nWinners, "", { en: "Winners", zh: "致勝球" }] : null,
    s.points ? [s.nErrors, "", { en: "Errors", zh: "失誤" }] : null,
    s.reqSpeed != null ? [s.reqSpeed.toFixed(1), "m/s", { en: "Speed needed", zh: "追球速度" }] : [s.rallies, "", { en: "Rallies", zh: "回合" }],
  ].filter(Boolean).slice(0, 4);
  return (
    <article className="cc cc-match">
      <MatchMedia m={s.ref.m} mi={s.ref.i} date={s.date} score={score} won={s.result ? s.result === "won" : null} open={s.points && !s.result} href={`#/${openHref(s.ref)}`} />
      <a className="cc-head" href={`#/${openHref(s.ref)}`} onClick={fromChat}>
        <span className="cc-title"><b>{t({ en: `vs ${s.opp}`, zh: `對 ${s.opp}` })}</b><em>{s.event}</em></span>
        <Icon name="next" size={18} />
      </a>
      <div className="cc-tiles">{tiles.map(([v, u, lab], k) => <div key={k}><b><Num v={v} u={u} /></b><span>{t(lab)}</span></div>)}</div>
    </article>
  );
}
