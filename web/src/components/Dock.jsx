import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLang, pick, getLang } from "../i18n.js";
import { call } from "../account.js";
import { send, act, primeThread } from "../chat/api.js";
import { runDo } from "../chat/do.js";
import { JobGame, Cited, DemoPill } from "../chat/cards.jsx";
import Mic from "../chat/Mic.jsx";
import Icon from "./Icon.jsx";
import { useModalFocus } from "./Assistant.jsx";
import { coachById } from "../coaches/personas.js";
import { startTour, useTourOffer, dismissTourOffer } from "../tour/Tour.jsx";
import "../chat/chat.css";
import "./dock.css";

// The agent at the bottom of every page, the way Serve's agent works: say what you want and the app does it. A reply's
// `do` list runs in order (go to a page, open the upload or the live camera, switch the language, filter a list, start
// the tour), each with a toast; a request that takes several steps (約球, this week's plan, a score, a coach's answer)
// becomes a job card in the slide-up panel, its steps moving as GET /api/agent/jobs reports them. A job that needs the
// player waits on its buttons: nothing is booked without that tap. Swipe the bar up, or tap its handle, for the whole
// conversation (#/chat). Contract: docs/agent_api.md, "The agent operates the app".

// the jobs, shared by the dock and anything else that wants them (#/play, #/courts); polled every 2.5 s while one is
// running. loaded: the first answer came; error: the last poll failed (the panel says so, with Retry, instead of 「還沒有工作」)
let js = { jobs: [], running: 0, waiting: 0, seen: 0, loaded: false, error: false };
const subs = new Set();
const setJs = (s) => { js = { ...js, ...s }; subs.forEach((f) => f()); };
export const useJobs = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => js);
// A job that still works or waits but has gone stale no longer asks for the player: its hold ran out (game.holdUntil),
// or nothing moved for six hours (a court offered yesterday is long gone). It shows as 已過期, without its buttons, and
// is not counted on the badge, in 「N 件等你」 or for polling. The station keeps the job as it was; this is the app's view.
const STALE_MS = 6 * 3600 * 1000;
export const expired = (j, now = Date.now()) => (j?.state === "running" || j?.state === "waiting")
  && (now - Number(j.updated || j.at || 0) > STALE_MS || j.game?.status === "expired"
    || (j.game?.status === "held" && Number(j.game.holdUntil) > 0 && Number(j.game.holdUntil) < now));
const settle = (list) => list.map((j) => (expired(j) ? { ...j, state: "expired", needs: null } : j));
const count = (list, st) => list.filter((j) => j.state === st).length;
export const refreshJobs = () => call(`/api/agent/jobs?lang=${getLang()}`)
  .then((j) => { const jobs = settle(j.jobs || []); setJs({ jobs, running: count(jobs, "running"), waiting: count(jobs, "waiting"), loaded: true, error: false }); })
  .catch(() => setJs({ loaded: true, error: true }));
// a page opens the jobs panel (the court map's link to the job that held a court)
export const openJobs = () => dispatchEvent(new CustomEvent("sc:jobs"));

// the request a visitor typed on the front page (#/start-demo?ask=…): the dock sends it as its first action
const ASK = "sc.ask";
export const queueAsk = (q) => { try { sessionStorage.setItem(ASK, q); } catch { /* private mode */ } };
const takeAsk = () => { try { const q = sessionStorage.getItem(ASK); sessionStorage.removeItem(ASK); return q; } catch { return null; } };

const route = () => (location.hash.replace(/^#\/?/, "").split("?")[0] || "home");
// where the player is, sent with every request so 「這一球」, 「下一個回合」 and 「這場」 mean what is on screen
function context() {
  const q = new URLSearchParams(location.hash.split("?")[1] || ""), c = { route: location.hash.replace(/^#\/?/, "").split("?")[0] || "" };
  const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
  if (q.get("m")) c.m = q.get("m");
  if (num(q.get("i")) != null) c.i = num(q.get("i"));
  const r = num(q.get("r")) ?? num(q.get("rally")); if (r != null) c.r = r;
  if (q.get("p")) c.p = q.get("p");
  return c;
}
const KIND = { play: { en: "Find a game", zh: "約球" }, booking: { en: "Find a court", zh: "找球場" }, plan: { en: "This week's plan", zh: "排課表" }, result: { en: "Record a score", zh: "輸入比分" }, coach: { en: "Ask a coach", zh: "問教練" } };
const STATE = { running: { en: "Working", zh: "進行中" }, waiting: { en: "Needs you", zh: "需要你" }, done: { en: "Done", zh: "完成" }, failed: { en: "Couldn't finish", zh: "沒完成" }, expired: { en: "Expired", zh: "已過期" } };
// things to ask, for the page you are on: the first three show above the bar while it is idle at the top of the page,
// all of them while the box has focus; each is sent the same way as typing it. The 3D one asks for a rally that has a
// 3D reconstruction (one per match), not the longest rally, which usually has none (agent: rally with no number + 3D).
const R3D = { en: "Show a rally in 3D", zh: "看 3D 回放範例" };
const SUGGEST = {
  home: [R3D, { en: "Ask the coach how to defend smashes", zh: "問教練怎麼防守殺球" }, { en: "Doubles Saturday evening, need 3", zh: "約週六晚上雙打缺3" }, { en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Plan my week", zh: "排這週課表" }],
  match: [R3D, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Open the score flow", zh: "打開比分走勢" }, { en: "Show my highlights", zh: "看精華" }],
  me: [{ en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Show the opponent's winners", zh: "看對手的致勝球" }, R3D],
  play: [{ en: "Doubles Saturday evening, need 3", zh: "約週六晚上雙打缺3" }, { en: "We won 21-18 21-15", zh: "輸入上週比分 21-18 21-15 贏" }, { en: "What's my rating", zh: "我的評分" }],
  you: [{ en: "What's my rating", zh: "我的評分" }, { en: "Plan my week", zh: "排這週課表" }, { en: "Start the tour", zh: "開導覽" }, { en: "Switch to Chinese", zh: "切英文" }],
  coaches: [{ en: "Ask the coach how to defend smashes", zh: "問教練怎麼防守殺球" }, { en: "Plan my week", zh: "排這週課表" }, { en: "How did I play last match?", zh: "我上一場打得怎樣" }],
};
const SUGGEST_FOR = { home: "home", matches: "match", match: "match", report: "match", me: "me", play: "play", you: "you", roundtable: "you", courts: "play", coaches: "coaches", coach: "coaches" };

export default function Dock() {
  const l = useLang(), t = (o) => pick(o, l);
  const { jobs, running, waiting, loaded, error } = useJobs();
  const [text, setText] = useState(""), [focus, setFocus] = useState(false), [busy, setBusy] = useState(false);
  // the latest exchange: { q (what you asked), text (its answer), at, job (it made one), demo (simulated players or courts),
  // wait (sent, no answer yet), coach (a coach job whose answer is still being written: its id), answer (the coach's
  // answer, job.answer: { text, coachName, sources }, shown whole above the bar until dismissed) }
  const [say, setSay] = useState(null);
  const [toast, setToast] = useState(null);
  const [open, setOpen] = useState(false); // the jobs panel
  const [page, setPage] = useState(route());
  const box = useRef(null), bar = useRef(null), drag = useRef(null), panel = useRef(null), jobsBtn = useRef(null);
  const offer = useTourOffer(); // the tour, offered as a chip until taken or dismissed (tour/Tour.jsx)
  // at the top of the page: the idle suggestions show only there (and while the box has focus), so a scrolled page
  // keeps just the bar. Shown again under 24 px, hidden past 96 px: the gap is wider than the row, so the page's
  // bottom room changing with it can never make it flicker on a short page
  const [top, setTop] = useState(true);
  useEffect(() => {
    const on = () => setTop((was) => (was ? scrollY < 96 : scrollY < 24));
    on(); addEventListener("scroll", on, { passive: true }); return () => removeEventListener("scroll", on);
  }, []);
  const went = useRef(0); // when a reply last opened a page itself: that page change keeps its answer showing
  // the answer line belongs to the page it was asked on: the player going elsewhere dismisses it
  useEffect(() => {
    const on = () => { setPage(route()); if (Date.now() - went.current > 1500) setSay((o) => (o && !o.wait && !o.coach ? null : o)); };
    addEventListener("hashchange", on); return () => removeEventListener("hashchange", on);
  }, []);
  // room for the dock under every page: --dock-space is what the dock (and the tab bar under it on a phone) takes from
  // the bottom of the screen, measured whenever its height changes; dock.css gives <main> that much padding, so the
  // end of every page scrolls clear of it
  useEffect(() => {
    const root = document.documentElement, el = bar.current;
    root.classList.add("has-dock");
    const put = () => { const r = el?.getBoundingClientRect(); if (r?.height) root.style.setProperty("--dock-space", `${Math.ceil(innerHeight - r.top)}px`); };
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(put) : null;
    ro?.observe(el); addEventListener("resize", put); put();
    return () => { ro?.disconnect(); removeEventListener("resize", put); root.classList.remove("has-dock"); root.style.removeProperty("--dock-space"); };
  }, []);
  useEffect(() => { refreshJobs(); }, [l]);
  useEffect(() => { if (!running) return; const id = setInterval(refreshJobs, 2500); return () => clearInterval(id); }, [running]);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 3600); return () => clearTimeout(id); }, [toast]);
  // a coach's answer that was still being written when the reply came: asked for every 1.5 s (for two minutes at most),
  // it lands here as soon as the job has it
  useEffect(() => {
    if (!say?.coach) return;
    const t0 = Date.now(), id = setInterval(() => (Date.now() - t0 > 120000 ? clearInterval(id) : refreshJobs()), 1500);
    return () => clearInterval(id);
  }, [say?.coach]);
  useEffect(() => {
    if (!say?.coach) return;
    const j = jobs.find((x) => x.id === say.coach);
    if (j?.answer?.text) setSay((o) => (o?.coach === j.id ? { ...o, coach: null, answer: j.answer, text: j.answer.text, at: Date.now() } : o));
    else if (j?.state === "failed") setSay((o) => (o?.coach === j.id ? { ...o, coach: null, muted: true } : o));
  }, [jobs, say?.coach]);
  useEffect(() => { if (!open) return; refreshJobs(); const k = (e) => e.key === "Escape" && setOpen(false); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [open]);
  useEffect(() => { const on = () => setOpen(true); addEventListener("sc:jobs", on); return () => removeEventListener("sc:jobs", on); }, []);
  // the panel is modal: focus inside while open, back to what opened it (the jobs button when that was the box)
  useModalFocus(open, panel, (o) => (o && o !== document.body && o.id !== "dock-in" && o.isConnected ? o : jobsBtn.current));
  // the front page's request runs first, once the guest has its cookie
  useEffect(() => { const q = takeAsk(); if (q) primeThread().then(() => ask(q)); }, []);
  // a page's own button that asks the agent for the player (chat/do.js askAgent)
  useEffect(() => { const on = (e) => ask(e.detail); addEventListener("sc:ask", on); return () => removeEventListener("sc:ask", on); });

  function run(list = []) {
    if ((list || []).some((d) => d.type === "go" || d.type === "filter" || d.type === "open")) went.current = Date.now();
    const done = runDo(list);
    if (done.length) setToast(done.join(" · "));
  }
  function reply(j) {
    const r = j?.reply; if (!r) { setSay(null); return; }
    // a coach's answer is shown here, whole; one still being written is waited for (the job panel stays shut)
    // (a station without job.answer: a finished coach job's reply text is the answer, its coach card names the coach)
    const job = r.job, coach = job?.kind === "coach", card = (r.cards || []).find((c) => c.type === "coach");
    const ans = !coach ? null : job.answer?.text ? job.answer
      : job.state === "done" && card ? { text: r.text, coachName: coachById(card.coachId)?.name ?? null, sources: card.sources || [] } : null;
    const demo = !!(r.demo || job?.demo || job?.game?.demo);
    // a reply that only introduces its card (「這週的計畫：」) says what the card holds instead of ending at the colon
    const words = ans ? ans.text : withCards(r.text, r.cards, getLang());
    setSay((o) => (words ? { q: o?.q, text: words, at: Date.now(), muted: !!(j.busy || j.error), job: !!job && !coach, demo,
      coach: coach && !ans && job.state !== "failed" && job.state !== "done" ? job.id : null, answer: ans } : null));
    run(r.do);
    if (job) { setJs({ jobs: [job, ...js.jobs.filter((x) => x.id !== job.id)] }); if (!coach) setOpen(true); refreshJobs(); }
  }
  function ask(q) {
    const s = String(q ?? text).trim(); if (!s || busy) return;
    setText(""); setFocus(false); box.current?.blur(); setBusy(true); setToast(null); setSay({ q: s, text: "", at: Date.now(), wait: true });
    // a failure or a timeout (account.js gives up after 90 s) always ends the busy state, with a line that says so
    send(s, { context: context() }).then(reply).catch((e) => setSay({ q: s, text: e?.timeout ? pick({ en: "That took too long. Try again.", zh: "等太久了，請再試一次。" }, getLang()) : pick({ en: "Agent unavailable. Try again in a moment.", zh: "暫時無法連線，請稍後再試。" }, getLang()), at: Date.now(), muted: true, retry: s }))
      .finally(() => setBusy(false));
  }
  function answer(job, a) {
    setBusy(true);
    act(job.id, a.id).then((j) => { reply(j); refreshJobs(); }).catch(() => { setJs({ error: true }); }).finally(() => setBusy(false));
  }
  // swipe the bar up (or tap the handle) for the whole conversation
  const down = (e) => { if (e.target.closest("input, button, a")) return; drag.current = { y: e.clientY }; };
  const move = (e) => { if (drag.current && drag.current.y - e.clientY > 40) { drag.current = null; location.hash = "#/chat"; } };
  const up = () => { drag.current = null; };

  const tips = (SUGGEST[SUGGEST_FOR[page] || "home"] || SUGGEST.home).map(t);
  const live = jobs.filter((x) => x.state === "running" || x.state === "waiting").length;
  return (
    <>
      {toast && <div className="dk-toast" role="status"><Icon name="check" size={16} />{toast}</div>}
      {open && <div className="dk-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
      {open && (
        <section className="dk-jobs" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="dk-jobs-h" lang={l}>
          <header>
            <b id="dk-jobs-h">{t({ en: "Your agent's jobs", zh: "代理的工作" })}</b>
            {(running > 0 || waiting > 0) && <span className="muted">{[running && t({ en: `${running} working`, zh: `${running} 件進行中` }), waiting && t({ en: `${waiting} need you`, zh: `${waiting} 件等你` })].filter(Boolean).join(" · ")}</span>}
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t({ en: "Close", zh: "關閉" })}><Icon name="close" /></button>
          </header>
          {error && (
            <p className="dk-err" role="alert">{t({ en: "Can't reach your agent right now.", zh: "暫時連不上代理。" })} <button type="button" className="link" onClick={() => { setJs({ error: false }); refreshJobs(); }}>{t({ en: "Retry", zh: "重試" })}</button></p>
          )}
          {jobs.length ? <ol className="dk-list">{jobs.slice(0, 8).map((j) => <li key={j.id}><Job j={j} t={t} l={l} busy={busy} onAnswer={answer} /></li>)}</ol>
            : !loaded ? <p className="dk-empty muted" aria-busy="true">{t({ en: "Loading…", zh: "載入中…" })}</p>
            : !error && <p className="dk-empty muted">{t({ en: "Nothing yet. Ask for a game, a plan for the week or a score, and it shows up here with its steps.", zh: "還沒有工作。請代理約球、排這週課表或輸入比分，就會在這裡看到每一步。" })}</p>}
          <a className="link dk-all" href="#/chat" onClick={() => setOpen(false)}>{t({ en: "The whole conversation", zh: "完整對話" })} ›</a>
        </section>
      )}
      <div className={`dock${focus ? " is-focus" : ""}`} ref={bar} lang={l} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {/* a coach's answer, whole, above the bar until dismissed */}
        {say?.answer && !busy && !focus && !open && (
          <section className="dk-say dk-ans" aria-live="polite" aria-label={t({ en: "The coach's answer", zh: "教練的回答" })}>
            <header>
              <b>{say.answer.coachName || t({ en: "Coach", zh: "教練" })}</b>
              {say.q && <span className="dk-q">{say.q}</span>}
              <button type="button" className="icon-btn sm" onClick={() => setSay(null)} aria-label={t({ en: "Dismiss", zh: "關閉" })}><Icon name="close" size={16} /></button>
            </header>
            <p className="dk-ans-t"><Cited text={say.answer.text} l={l} sources={say.answer.sources} /></p>
            <a className="link" href="#/chat">{t({ en: "The whole conversation", zh: "完整對話" })} ›</a>
          </section>
        )}
        {/* the agent's reply stays until the player closes it or opens it (看結果). A short one is one line; a long one
            opens whole above the bar, as a coach's answer does, never cut mid-word, with 看結果 as its button */}
        {(say || busy) && !say?.answer && !focus && !open && (busy || say.coach || !long(say.text, l) ? (
          <div className={`dk-say${say?.muted ? " muted" : ""}`} aria-live="polite">
            {busy ? <p className="dk-line dk-wait"><span className="typing" aria-hidden="true"><i /><i /><i /></span><span className="dk-q">{say?.q || t({ en: "Working", zh: "處理中" })}</span><span className="sr-only">{t({ en: "Working", zh: "處理中" })}</span></p>
              : say.coach ? <p className="dk-line dk-wait" title={say.text}><span className="typing" aria-hidden="true"><i /><i /><i /></span><span className="dk-q">{say.text}</span></p>
              : <p className="dk-line">{say.text}</p>}
            {!busy && say.demo && <DemoPill l={l} />}
            {!busy && <Next say={say} t={t} onRetry={() => ask(say.retry)} onJobs={() => { setSay(null); setOpen(true); }} />}
            {!busy && <button type="button" className="icon-btn sm" onClick={() => setSay(null)} aria-label={t({ en: "Dismiss", zh: "關閉" })}><Icon name="close" size={16} /></button>}
          </div>
        ) : (
          <section className={`dk-say dk-ans dk-reply${say.muted ? " muted" : ""}`} aria-live="polite" aria-label={t({ en: "Your agent's answer", zh: "代理的回答" })}>
            <header>
              <b>{t({ en: "Your agent", zh: "代理" })}</b>
              {say.q && <span className="dk-q">{say.q}</span>}
              <button type="button" className="icon-btn sm" onClick={() => setSay(null)} aria-label={t({ en: "Dismiss", zh: "關閉" })}><Icon name="close" size={16} /></button>
            </header>
            <p className="dk-ans-t">{say.text}</p>
            <footer>
              {say.demo && <DemoPill l={l} />}
              <Next say={say} t={t} big onRetry={() => ask(say.retry)} onJobs={() => { setSay(null); setOpen(true); }} />
            </footer>
          </section>
        ))}
        {(focus || (top && !say && !busy && !open)) && (
          <Tips label={t({ en: "Things to ask", zh: "可以這樣說" })} idle={!focus}>
            {offer && (
              <span className="dk-tour">
                <button type="button" className="chip" onPointerDown={(e) => e.preventDefault()} onClick={() => startTour(1)}><Icon name="play" size={14} />{t({ en: "60-second tour", zh: "60 秒導覽" })}</button>
                <button type="button" className="dk-tour-x" onPointerDown={(e) => e.preventDefault()} onClick={dismissTourOffer} aria-label={t({ en: "No tour, thanks", zh: "不用導覽" })} title={t({ en: "No tour, thanks", zh: "不用導覽" })}><Icon name="close" size={14} /></button>
              </span>
            )}
            {(focus ? tips : tips.slice(0, 3)).map((s) => <button key={s} type="button" className="chip" onPointerDown={(e) => e.preventDefault()} onClick={() => ask(s)}>{s}</button>)}
          </Tips>
        )}
        <button type="button" className="dk-handle" onClick={() => (location.hash = "#/chat")} aria-label={t({ en: "Open the whole conversation", zh: "打開完整對話" })}><i /></button>
        <form className="dk-bar" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <button type="button" ref={jobsBtn} className={`dk-jobs-btn${live ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}
            aria-label={t({ en: `Jobs${live ? `, ${live} open` : ""}`, zh: `工作${live ? `，${live} 件進行中` : ""}` })}>
            <Icon name="chat" size={20} />{live > 0 && <span className="dk-badge" aria-hidden="true">{live}</span>}
          </button>
          <label htmlFor="dock-in" className="sr-only">{t({ en: "Tell your agent what to do", zh: "跟代理說你要做什麼" })}</label>
          <input id="dock-in" ref={box} value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 120)}
            autoComplete="off" enterKeyHint="send" placeholder={t({ en: "Tell your agent what to do…", zh: "跟代理說你要做什麼…" })} />
          <Mic onText={(w) => { setText((x) => (x.trim() ? `${x.trim()} ${w}` : w)); box.current?.focus(); }} />
          <button className="send-btn" disabled={!text.trim() || busy} aria-label={t({ en: "Send", zh: "傳送" })}>{busy ? <i className="dk-spin" aria-hidden="true" /> : <Icon name="next" size={20} />}</button>
        </form>
      </div>
    </>
  );
}

// what to do next with a reply: open its job, read it in the chat, or try again. 看結果 is the obvious step: a button
// on a long reply, a bold link on a one-line one; opening it dismisses the reply
function Next({ say, t, big = false, onRetry, onJobs }) {
  // (a primary button draws its own 「›」, skin.css)
  const cls = big ? "btn sm primary" : "link dk-go", see = big ? t({ en: "See result", zh: "看結果" }) : <>{t({ en: "See result", zh: "看結果" })} ›</>;
  if (say.retry) return <button type="button" className={cls} onClick={onRetry}>{t({ en: "Retry", zh: "重試" })}</button>;
  if (say.job) return <button type="button" className={cls} onClick={onJobs}>{see}</button>;
  return <a className={cls} href="#/chat">{see}</a>;
}
// more than fits a line or two above the bar: shown whole, in the answer box
const long = (s, l) => /\n/.test(s || "") || String(s || "").length > (l === "en" ? 80 : 40);
// the words of a reply, never only an introduction: a reply that ends at its colon (「這週的計畫：」) or says nothing gets
// what its first card holds (the week, a number, a rally or a match), so the line above the bar is never empty
const word = (o, l) => (o && typeof o === "object" ? pick(o, l) : o == null ? "" : String(o));
function cardLine(c, l) {
  const zh = l !== "en", sep = zh ? "、" : ", ";
  if (!c) return "";
  if (c.type === "plan") return (c.days || []).filter((d) => d.items?.length).map((d) => `${word(d.day, l)} ${d.items.map((x) => word(x, l)).join(sep)}`).join("\n");
  if (c.type === "stat") return `${word(c.label, l)} ${c.value ?? ""}${c.unit ? ` ${c.unit}` : ""}`.trim();
  if (c.type === "booking") return word(c.venue, l);
  if (c.type === "skill") return c.rating != null ? `${zh ? "評分" : "Rating"} ${c.rating}` : "";
  return word(c.title || c.text || c.summary || "", l);
}
export function withCards(text, cards, l) {
  const s = String(text || "").trim();
  if (s && !/[：:]$/.test(s)) return s;
  const more = (cards || []).map((c) => cardLine(c, l)).find(Boolean) || "";
  if (!more) return s.replace(/[：:]$/, "");
  return s ? `${s}\n${more}` : more;
}
// the suggestions: one row that scrolls sideways, never two, with a fade on the side that has more
function Tips({ label, idle, children }) {
  const ref = useRef(null), [more, setMore] = useState("");
  const measure = () => {
    const el = ref.current; if (!el) return;
    const l = el.scrollLeft > 2, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore(`${l ? "l" : ""}${r ? "r" : ""}`);
  };
  useEffect(measure); // the chips change with focus and the page
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    el.addEventListener("scroll", measure, { passive: true }); ro?.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro?.disconnect(); };
  }, []);
  return <div ref={ref} className={`dk-tips${idle ? " idle" : ""}`} data-more={more || undefined} role="group" aria-label={label}>{children}</div>;
}

// One job: what was asked, where it stands, its steps (done, going, waiting on you, still to come), its game when it has
// one, and, when it waits on you, the question with its buttons. A new job's steps appear one after another (about 0.4 s apart) rather than all ticked at once, so the work reads as
// done in order; its game and question come after the last step. A job seen before, or reduced motion, shows at once.
const revealed = new Map(); // job id -> how many of its steps have been shown
const still = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
function useReveal(j) {
  // the steps with something to show (done, going, failed, waiting on you); the ones still to come need no turn
  const n = (j.steps || []).filter((s) => !s.pending).length, fresh = Date.now() - Number(j.at || 0) < 30000;
  const [k, setK] = useState(() => revealed.get(j.id) ?? (fresh && !still() ? 0 : n));
  useEffect(() => {
    if (k >= n) { revealed.set(j.id, n); return; }
    const id = setTimeout(() => { revealed.set(j.id, k + 1); setK(k + 1); }, k === 0 ? 300 : 450);
    return () => clearTimeout(id);
  }, [k, n, j.id]);
  return [Math.min(k, n), k >= n];
}

function Job({ j, t, l, busy, onAnswer }) {
  const [shown, all] = useReveal(j);
  const st = !all ? "running" : j.state === "waiting" && !j.needs ? "running" : j.state;
  return (
    <article className={`dk-job ${st}`} aria-label={`${t(KIND[j.kind] || { en: "Job", zh: "工作" })}: ${j.title}`}>
      <header>
        <b>{t(KIND[j.kind] || { en: "Your agent", zh: "代理" })}</b>
        <span className={`dk-state ${st}`}>{t(STATE[st] || STATE.running)}</span>
        {j.updated || j.at ? <time className="muted">{ago(j.updated || j.at, l)}</time> : null}
      </header>
      {j.title && j.title !== t(KIND[j.kind] || {}) && <p className="dk-title">{j.title}</p>}
      <ol className="dk-steps">
        {(j.steps || []).map((s, k) => {
          // an expired job waits on nobody: its open step is shown as not done, not as 「等你」
          const real = s.state === "done" ? "done" : s.state === "failed" ? "failed" : j.state === "expired" ? "next" : s.state === "running" ? "running" : s.pending ? "next" : "you";
          // not shown yet: the step being worked on spins, the ones after it wait their turn
          const c = k < shown ? real : k === shown ? (real === "next" ? "next" : "running") : "next";
          return (
            <li key={k} data-s={c}>
              <span className="dk-dot" aria-hidden="true">{c === "done" ? <Icon name="check" size={14} /> : c === "failed" ? <Icon name="warn" size={14} /> : c === "running" ? <i className="dk-spin" /> : null}</span>
              <span>{s.label}</span>
              <span className="sr-only">{t({ done: { en: "done", zh: "完成" }, running: { en: "in progress", zh: "進行中" }, failed: { en: "failed", zh: "失敗" }, next: { en: "to come", zh: "還沒開始" }, you: { en: "waiting for you", zh: "等你" } }[c])}</span>
            </li>
          );
        })}
      </ol>
      {all && j.game && j.state !== "expired" && <JobGame g={j.game} l={l} />}
      {j.state === "expired" && <p className="dk-exp">{t({ en: "This offer has run out. Ask again for a fresh one.", zh: "這個時段已經過期，再跟代理說一次就會重新找。" })}</p>}
      {all && j.state === "waiting" && j.needs && (
        <div className="dk-needs">
          {j.needs.question && <p>{j.needs.question}</p>}
          <div className="dk-acts">
            {(j.needs.actions || []).map((a) => (
              <button key={a.id} type="button" className={`btn sm ${a.style === "primary" ? "primary" : "ghost"}`} disabled={busy} onClick={() => onAnswer(j, a)}>{pick(a.label, l)}</button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

function ago(at, l) {
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 60) return l === "en" ? "just now" : "剛剛";
  const m = Math.round(s / 60); if (m < 60) return l === "en" ? `${m} min ago` : `${m} 分鐘前`;
  const h = Math.round(m / 60); return h < 24 ? (l === "en" ? `${h} h ago` : `${h} 小時前`) : (l === "en" ? `${Math.round(h / 24)} d ago` : `${Math.round(h / 24)} 天前`);
}
