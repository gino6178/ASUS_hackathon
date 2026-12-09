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
export const refreshJobs = () => call(`/api/agent/jobs?lang=${getLang()}`)
  .then((j) => setJs({ jobs: j.jobs || [], running: j.running || 0, waiting: j.waiting || 0, loaded: true, error: false }))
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
const STATE = { running: { en: "Working", zh: "進行中" }, waiting: { en: "Needs you", zh: "需要你" }, done: { en: "Done", zh: "完成" }, failed: { en: "Couldn't finish", zh: "沒完成" } };
// things to ask, for the page you are on: the first three show above the bar while it is idle, all of them while the box
// has focus; each is sent the same way as typing it
const SUGGEST = {
  home: [{ en: "Game 2 point 5 in 3D", zh: "第2局第5分 3D" }, { en: "Ask the coach how to defend smashes", zh: "問教練怎麼防守殺球" }, { en: "Doubles Saturday evening, need 3", zh: "約週六晚上雙打缺3" }, { en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Plan my week", zh: "排這週課表" }],
  match: [{ en: "Open the longest rally in 3D", zh: "打開最長的回合 3D" }, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Open the score flow", zh: "打開比分走勢" }, { en: "Show my highlights", zh: "看精華" }],
  me: [{ en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Show the opponent's winners", zh: "看對手的致勝球" }, { en: "Open the longest rally in 3D", zh: "打開最長的回合 3D" }],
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
  const went = useRef(0); // when a reply last opened a page itself: that page change keeps its answer showing
  // the answer line belongs to the page it was asked on: the player going elsewhere dismisses it
  useEffect(() => {
    const on = () => { setPage(route()); if (Date.now() - went.current > 1500) setSay((o) => (o && !o.wait && !o.coach ? null : o)); };
    addEventListener("hashchange", on); return () => removeEventListener("hashchange", on);
  }, []);
  // room for the dock under every page
  useEffect(() => { document.documentElement.classList.add("has-dock"); return () => document.documentElement.classList.remove("has-dock"); }, []);
  useEffect(() => { refreshJobs(); }, [l]);
  useEffect(() => { if (!running) return; const id = setInterval(refreshJobs, 2500); return () => clearInterval(id); }, [running]);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 3600); return () => clearTimeout(id); }, [toast]);
  useEffect(() => { if (!say || busy || say.coach || say.answer) return; const id = setTimeout(() => setSay(null), 8000); return () => clearTimeout(id); }, [say, busy]);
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
    setSay((o) => (r.text ? { q: o?.q, text: ans ? ans.text : r.text, at: Date.now(), muted: !!(j.busy || j.error), job: !!job && !coach, demo,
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
        {/* the agent's answer, one slim line above the bar: the whole of it is one tap away (the job, or the chat) */}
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
        {(say || busy) && !say?.answer && !focus && !open && (
          <div className={`dk-say${say?.muted ? " muted" : ""}`} aria-live="polite">
            {busy ? <p className="dk-line dk-wait"><span className="typing" aria-hidden="true"><i /><i /><i /></span><span className="dk-q">{say?.q || t({ en: "Working", zh: "處理中" })}</span><span className="sr-only">{t({ en: "Working", zh: "處理中" })}</span></p>
              : say.coach ? <p className="dk-line dk-wait" title={say.text}><span className="typing" aria-hidden="true"><i /><i /><i /></span><span className="dk-q">{say.text}</span></p>
              : <p className="dk-line" title={say.text}>{say.text}</p>}
            {!busy && say.demo && <DemoPill l={l} />}
            {!busy && (say.retry ? <button type="button" className="link" onClick={() => ask(say.retry)}>{t({ en: "Retry", zh: "重試" })}</button>
              : say.job ? <button type="button" className="link" onClick={() => setOpen(true)}>{t({ en: "See result", zh: "看結果" })} ›</button>
              : <a className="link" href="#/chat">{t({ en: "See result", zh: "看結果" })} ›</a>)}
            {!busy && <button type="button" className="icon-btn sm" onClick={() => setSay(null)} aria-label={t({ en: "Dismiss", zh: "關閉" })}><Icon name="close" size={16} /></button>}
          </div>
        )}
        {(focus || (!say && !busy && !open)) && (
          <div className={`dk-tips${focus ? "" : " idle"}`} role="group" aria-label={t({ en: "Things to ask", zh: "可以這樣說" })}>
            {(focus ? tips : tips.slice(0, 3)).map((s) => <button key={s} type="button" className="chip" onPointerDown={(e) => e.preventDefault()} onClick={() => ask(s)}>{s}</button>)}
          </div>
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
          const real = s.state === "done" ? "done" : s.state === "running" ? "running" : s.state === "failed" ? "failed" : s.pending ? "next" : "you";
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
      {all && j.game && <JobGame g={j.game} l={l} />}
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
