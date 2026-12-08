import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLang, pick, setLang, getLang } from "../i18n.js";
import { call, currentUser, saveProfile } from "../account.js";
import { send, act, primeThread } from "../chat/api.js";
import { openAssistant } from "./Assistant.jsx";
import { startTour } from "../tour/Tour.jsx";
import { chooseGuest } from "../player/me.js";
import { memory } from "../memory.js";
import Mic from "../chat/Mic.jsx";
import Icon from "./Icon.jsx";
import "./dock.css";

// The agent at the bottom of every page, the way Serve's agent works: say what you want and the app does it. A reply's
// `do` list runs in order (go to a page, open the upload or the live camera, switch the language, filter a list, start
// the tour), each with a toast; a request that takes several steps (約球, this week's plan, a score, a coach's answer)
// becomes a job card in the slide-up panel, its steps moving as GET /api/agent/jobs reports them. A job that needs the
// player waits on its buttons: nothing is booked without that tap. Swipe the bar up, or tap its handle, for the whole
// conversation (#/chat). Contract: docs/agent_api.md, "The agent operates the app".

// the jobs, shared by the dock and anything else that wants them; polled every 2.5 s while one is running
let js = { jobs: [], running: 0, waiting: 0, seen: 0 };
const subs = new Set();
const setJs = (s) => { js = { ...js, ...s }; subs.forEach((f) => f()); };
const useJobs = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => js);
export const refreshJobs = () => call(`/api/agent/jobs?lang=${getLang()}`).then((j) => setJs({ jobs: j.jobs || [], running: j.running || 0, waiting: j.waiting || 0 })).catch(() => null);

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
// once the page an action opened has drawn an element, act on it (gives up after a while)
function whenEl(sel, fn, ms = 9000) {
  const t0 = Date.now();
  const tick = () => { const el = document.querySelector(sel); if (el) return fn(el); if (Date.now() - t0 < ms) setTimeout(tick, 150); };
  setTimeout(tick, 60);
}
const KIND = { play: { en: "Find a game", zh: "約球" }, booking: { en: "Find a court", zh: "找球場" }, plan: { en: "This week's plan", zh: "排課表" }, result: { en: "Record a score", zh: "輸入比分" }, coach: { en: "Ask a coach", zh: "問教練" } };
const STATE = { running: { en: "Working", zh: "進行中" }, waiting: { en: "Needs you", zh: "需要你" }, done: { en: "Done", zh: "完成" }, failed: { en: "Couldn't finish", zh: "沒完成" } };
// where a go / filter lands, for its toast
const PLACE = {
  home: { en: "your dashboard", zh: "主頁" }, report: { en: "the rally in 3D", zh: "3D 回放" }, match: { en: "the match analysis", zh: "比賽分析" },
  me: { en: "your rally list", zh: "我的數據" }, matches: { en: "your matches", zh: "比賽" }, play: { en: "your games", zh: "約球" }, you: { en: "your rating", zh: "你的頁面" },
  roundtable: { en: "the round table", zh: "圓桌會議" }, chat: { en: "the chat", zh: "聊天" }, analyze: { en: "the upload", zh: "上傳影片" }, live: { en: "the live camera", zh: "即時鏡頭" },
};
// three or four things to ask, for the page you are on
const SUGGEST = {
  home: [{ en: "Game 2 point 5 in 3D", zh: "第2局第5分 3D" }, { en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Doubles Saturday evening, need 3", zh: "約週六晚上雙打缺3" }, { en: "Plan my week", zh: "排這週課表" }],
  match: [{ en: "Open the longest rally in 3D", zh: "打開最長的回合 3D" }, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Open the score flow", zh: "打開比分走勢" }, { en: "Show my highlights", zh: "看精華" }],
  me: [{ en: "Show my errors that went out", zh: "看我出界的失分" }, { en: "Show my smash winners", zh: "看殺球致勝的球" }, { en: "Show the opponent's winners", zh: "看對手的致勝球" }, { en: "Open the longest rally in 3D", zh: "打開最長的回合 3D" }],
  play: [{ en: "Doubles Saturday evening, need 3", zh: "約週六晚上雙打缺3" }, { en: "We won 21-18 21-15", zh: "輸入上週比分 21-18 21-15 贏" }, { en: "What's my rating", zh: "我的評分" }],
  you: [{ en: "What's my rating", zh: "我的評分" }, { en: "Switch to Chinese", zh: "切英文" }, { en: "Start the tour", zh: "開導覽" }, { en: "Plan my week", zh: "排這週課表" }],
};
const opened = (p) => ({ en: `Opened ${p.en}`, zh: `已打開${/^[A-Za-z0-9]/.test(p.zh) ? " " : ""}${p.zh}` });
const SUGGEST_FOR = { home: "home", matches: "match", match: "match", report: "match", me: "me", play: "play", you: "you", roundtable: "you", courts: "play" };

export default function Dock() {
  const l = useLang(), t = (o) => pick(o, l);
  const { jobs, running, waiting } = useJobs();
  const [text, setText] = useState(""), [focus, setFocus] = useState(false), [busy, setBusy] = useState(false);
  const [say, setSay] = useState(null); // the latest exchange: { q (what you asked), text (its answer), at }
  const [toast, setToast] = useState(null);
  const [open, setOpen] = useState(false); // the jobs panel
  const [page, setPage] = useState(route());
  const box = useRef(null), bar = useRef(null), drag = useRef(null);
  useEffect(() => { const on = () => setPage(route()); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  // room for the dock under every page
  useEffect(() => { document.documentElement.classList.add("has-dock"); return () => document.documentElement.classList.remove("has-dock"); }, []);
  useEffect(() => { refreshJobs(); }, [l]);
  useEffect(() => { if (!running) return; const id = setInterval(refreshJobs, 2500); return () => clearInterval(id); }, [running]);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 3600); return () => clearTimeout(id); }, [toast]);
  useEffect(() => { if (!say || busy) return; const id = setTimeout(() => setSay(null), 20000); return () => clearTimeout(id); }, [say, busy]);
  useEffect(() => { if (!open) return; refreshJobs(); const k = (e) => e.key === "Escape" && setOpen(false); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [open]);
  // the front page's request runs first, once the guest has its cookie
  useEffect(() => { const q = takeAsk(); if (q) primeThread().then(() => ask(q)); }, []);

  function run(list = []) {
    const done = [];
    for (const d of list) {
      if (d.type === "go" || d.type === "filter") {
        const to = String(d.to || "#/").replace(/^#?\/?/, "#/");
        if (location.hash !== to) location.hash = to;
        if (d.focus) whenEl(`#${CSS.escape(d.focus)}`, (el) => el.scrollIntoView({ block: "start", behavior: "smooth" }));
        done.push(opened(PLACE[to.replace(/^#\/?/, "").split("?")[0] || "home"] || { en: "the page", zh: "頁面" }));
      } else if (d.type === "open") {
        if (d.what === "assistant") { openAssistant(); continue; }
        if (d.what === "live") { location.hash = "#/live"; done.push(opened(PLACE.live)); continue; }
        // the file picker opens only while the tap still counts; otherwise the page's own button is right there
        location.hash = "#/analyze"; done.push(opened(PLACE.analyze));
        setTimeout(() => document.querySelector('main input[type="file"]')?.click(), 120);
      } else if (d.type === "lang") {
        const to = d.to === "en" ? "en" : "zh-TW"; setLang(to);
        if (currentUser()) saveProfile({ lang: to }).catch(() => {});
        done.push(to === "en" ? { en: "Switched to English", zh: "Switched to English" } : { en: "已切換成中文", zh: "已切換成中文" });
      } else if (d.type === "tour") { startTour(); done.push({ en: "Started the tour", zh: "已開始導覽" }); }
      else if (d.type === "player" && d.name) { chooseGuest(d.name); done.push({ en: `Now playing as ${d.name}`, zh: `已換成 ${d.name}` }); }
      else if (d.type === "memory" && d.text) { memory.add(d.text, d.kind || "note"); done.push({ en: "Remembered", zh: "已記住" }); }
      else if (d.type === "export") {
        // the match page's own export menu (CSV first, JSON second), once the match after the preceding go has drawn
        const k = d.format === "json" ? 2 : 1;
        whenEl(`.export-menu .menu-pop button:nth-of-type(${k})`, (b) => b.click(), 12000);
        done.push({ en: `Exported the shots as ${d.format === "json" ? "JSON" : "CSV"}`, zh: `已匯出擊球 ${d.format === "json" ? "JSON" : "CSV"}` });
      } else if (d.type === "camera") {
        // the live camera page's own buttons: on presses 開啟鏡頭 (the browser then asks the player), off presses 停止
        if (d.on) whenEl(".lc-cta button.btn.primary.lg", (b) => !b.disabled && b.click());
        else whenEl("main .lc-ctl button.btn.ghost", (b) => b.click(), 3000);
        done.push(d.on ? { en: "Turning the camera on: allow it when asked", zh: "正在開鏡頭：瀏覽器詢問時請允許" } : { en: "Stopped the camera", zh: "已停止鏡頭" });
      }
    }
    if (done.length) setToast(done.map((p) => pick(p, getLang())).join(" · "));
  }
  function reply(j) {
    const r = j?.reply; if (!r) return;
    if (r.text) setSay((o) => ({ q: o?.q, text: r.text, at: Date.now(), muted: !!(j.busy || j.error) }));
    run(r.do);
    if (r.job) { setJs({ jobs: [r.job, ...js.jobs.filter((x) => x.id !== r.job.id)] }); setOpen(true); refreshJobs(); }
  }
  function ask(q) {
    const s = String(q ?? text).trim(); if (!s || busy) return;
    setText(""); setFocus(false); box.current?.blur(); setBusy(true); setToast(null); setSay({ q: s, text: "", at: Date.now() });
    send(s, { context: context() }).then(reply).catch(() => setSay({ text: pick({ en: "Agent unavailable. Try again in a moment.", zh: "暫時無法連線，請稍後再試。" }, getLang()), at: Date.now(), muted: true }))
      .finally(() => setBusy(false));
  }
  function answer(job, a) {
    setBusy(true);
    act(job.id, a.id).then((j) => { reply(j); refreshJobs(); }).catch(() => null).finally(() => setBusy(false));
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
        <section className="dk-jobs" role="dialog" aria-label={t({ en: "Your agent's jobs", zh: "代理的工作" })} lang={l}>
          <header>
            <b>{t({ en: "Your agent's jobs", zh: "代理的工作" })}</b>
            {(running > 0 || waiting > 0) && <span className="muted">{[running && t({ en: `${running} working`, zh: `${running} 件進行中` }), waiting && t({ en: `${waiting} need you`, zh: `${waiting} 件等你` })].filter(Boolean).join(" · ")}</span>}
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t({ en: "Close", zh: "關閉" })}><Icon name="close" /></button>
          </header>
          {jobs.length ? <ol className="dk-list">{jobs.slice(0, 8).map((j) => <li key={j.id}><Job j={j} t={t} l={l} busy={busy} onAnswer={answer} /></li>)}</ol>
            : <p className="dk-empty muted">{t({ en: "Nothing yet. Ask for a game, a plan for the week or a score, and it shows up here with its steps.", zh: "還沒有工作。請代理約球、排這週課表或輸入比分，就會在這裡看到每一步。" })}</p>}
          <a className="link dk-all" href="#/chat" onClick={() => setOpen(false)}>{t({ en: "The whole conversation", zh: "完整對話" })} ›</a>
        </section>
      )}
      <div className={`dock${focus ? " is-focus" : ""}`} ref={bar} lang={l} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {(say || busy) && !focus && !open && (
          <div className={`dk-say${say?.muted ? " muted" : ""}`} aria-live="polite">
            {say?.q && <q className="dk-q">{say.q}</q>}
            {busy ? <p className="typing" aria-label={t({ en: "Working", zh: "處理中" })}><i /><i /><i /></p> : <p>{say.text}</p>}
            {!busy && <a className="link" href="#/chat">{t({ en: "Open the chat", zh: "看對話" })} ›</a>}
            {!busy && <button type="button" className="icon-btn sm" onClick={() => setSay(null)} aria-label={t({ en: "Dismiss", zh: "關閉" })}><Icon name="close" size={16} /></button>}
          </div>
        )}
        {focus && (
          <div className="dk-tips" role="group" aria-label={t({ en: "Things to ask", zh: "可以這樣說" })}>
            {tips.map((s) => <button key={s} type="button" className="chip" onPointerDown={(e) => e.preventDefault()} onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        <button type="button" className="dk-handle" onClick={() => (location.hash = "#/chat")} aria-label={t({ en: "Open the whole conversation", zh: "打開完整對話" })}><i /></button>
        <form className="dk-bar" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <button type="button" className={`dk-jobs-btn${live ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}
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

// one job: what was asked, where it stands, its steps (done, going, waiting on you, still to come) and, when it waits on
// you, the question with its buttons
function Job({ j, t, l, busy, onAnswer }) {
  const st = j.state === "waiting" && !j.needs ? "running" : j.state;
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
          const c = s.state === "done" ? "done" : s.state === "running" ? "running" : s.state === "failed" ? "failed" : s.pending ? "next" : "you";
          return (
            <li key={k} data-s={c}>
              <span className="dk-dot" aria-hidden="true">{c === "done" ? <Icon name="check" size={14} /> : c === "failed" ? <Icon name="warn" size={14} /> : c === "running" ? <i className="dk-spin" /> : null}</span>
              <span>{s.label}</span>
              <span className="sr-only">{t({ done: { en: "done", zh: "完成" }, running: { en: "in progress", zh: "進行中" }, failed: { en: "failed", zh: "失敗" }, next: { en: "to come", zh: "還沒開始" }, you: { en: "waiting for you", zh: "等你" } }[c])}</span>
            </li>
          );
        })}
      </ol>
      {j.state === "waiting" && j.needs && (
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
