import { Component, Suspense, lazy, useEffect, useId, useRef, useState } from "react";
import Home from "./pages/Home.jsx";
import Matches from "./pages/Matches.jsx";
import Play from "./pages/Play.jsx";
import You from "./pages/You.jsx";
import Entry from "./pages/Entry.jsx";
import Welcome from "./pages/Welcome.jsx";
import Chat from "./chat/Chat.jsx";
import Assistant from "./components/Assistant.jsx";
import Dock, { queueAsk } from "./components/Dock.jsx";
import { chooseGuest } from "./player/me.js";
import { SAMPLE_PLAYERS } from "./player/catalog.js";
import Tour, { startTour } from "./tour/Tour.jsx";
import { useAccount, refreshAccount } from "./account.js";
import { primeThread } from "./chat/api.js";
import { useLang, useT, pick, setLang } from "./i18n.js";
import { saveProfile } from "./account.js";
import { memory } from "./memory.js";
import { useMe } from "./player/me.js";
import { loadSample } from "./data.js";
import Icon from "./components/Icon.jsx";

// The pages a visitor does not see first load on demand, each in a chunk of its own, so the first visit downloads the
// dashboard, the chat and the dock only. three.js comes in with the 3D pages (the about page's court, Rally 3D and
// the coaches' body and court models). The dashboard, the chat, the matches list, games and Me stay in the first load.
const Landing = lazy(() => import("./pages/Landing.jsx"));
const Upload = lazy(() => import("./pages/Upload.jsx"));
const Processing = lazy(() => import("./pages/Processing.jsx"));
const Report = lazy(() => import("./pages/Report.jsx"));
const Coaches = lazy(() => import("./pages/Coaches.jsx"));
const Coach = lazy(() => import("./pages/Coach.jsx"));
const Memory = lazy(() => import("./pages/Memory.jsx"));
const Match = lazy(() => import("./pages/Match.jsx"));
const Scout = lazy(() => import("./pages/Scout.jsx"));
const Live = lazy(() => import("./pages/Live.jsx"));
const LiveCam = lazy(() => import("./pages/LiveCam.jsx"));
const RoundTable = lazy(() => import("./pages/RoundTable.jsx"));
const Messages = lazy(() => import("./pages/Messages.jsx"));
const Lab = lazy(() => import("./pages/Lab.jsx"));
const Agents = lazy(() => import("./pages/Agents.jsx"));
const Courts = lazy(() => import("./pages/Courts.jsx"));
const Account = lazy(() => import("./pages/Account.jsx"));
const Demo = lazy(() => import("./pages/Demo.jsx"));
const Help = lazy(() => import("./pages/Help.jsx"));
const Privacy = lazy(() => import("./pages/Privacy.jsx"));
const MyData = lazy(() => import("./pages/MyData.jsx"));
const NewAnalysis = lazy(() => import("./pages/NewAnalysis.jsx"));
const LoadError = lazy(() => import("./match/LoadError.jsx")); // it brings the tr() dictionaries, so not in the first load

// The wordmark is set in the front page's face (Instrument Sans, from Google Fonts like the app's other faces), so the
// name looks the same in the app as on the front page. Only the letters of "ShuttleCoach" are asked for (text=), a
// file of a few kilobytes; until it arrives the name shows in Barlow (theme.css, --wordmark).
if (typeof document !== "undefined" && !document.getElementById("sc-wordmark")) {
  const link = Object.assign(document.createElement("link"), { id: "sc-wordmark", rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@500&text=ShuttleCoach&display=swap" });
  document.head.appendChild(link);
}

const route = () => (location.hash.replace(/^#\/?/, "").split("?")[0] || "home");
const base = (p) => p.split("/")[0];

// Navigate within the app. A redirect (start-demo, a signed-in visitor on the login page) passes { replace: true }, so
// it takes the place of the page it leaves instead of adding a history entry that Back would bounce off.
export function go(path, { replace = false } = {}) {
  if (replace) location.replace("#/" + path); else location.hash = "/" + path;
  window.scrollTo(0, 0);
}

// Every route the app knows (base names for the ones with an id after a slash); anything else is a not-found page.
// title: the tab's title on that route, in both languages.
const ROUTES = {
  home: { en: "Home", zh: "首頁" }, chat: { en: "Chat", zh: "聊天" }, login: { en: "Sign in", zh: "登入" },
  welcome: { en: "Welcome", zh: "歡迎" }, about: { en: "About", zh: "關於" }, matches: { en: "My matches", zh: "我的比賽" },
  me: { en: "My data", zh: "我的數據" }, new: { en: "Add a match", zh: "新增比賽" }, analyze: { en: "Upload a video", zh: "上傳影片" },
  processing: { en: "Analysing", zh: "分析中" }, report: { en: "Rally 3D", zh: "3D 回放" }, coaches: { en: "Coaches", zh: "教練" },
  coach: { en: "Coach", zh: "教練" }, memory: { en: "Player memory", zh: "球員記憶" }, match: { en: "Match analysis", zh: "比賽分析" },
  scout: { en: "Scouting report", zh: "球探報告" }, live: { en: "Live camera", zh: "即時鏡頭" }, "live/replay": { en: "Live replay", zh: "即時轉播" },
  roundtable: { en: "Round table", zh: "圓桌會議" }, messages: { en: "Messages", zh: "訊息" }, lab: { en: "Lab", zh: "實驗室" },
  agents: { en: "Agent trace", zh: "代理紀錄" }, courts: { en: "Find a court", zh: "找球場" }, account: { en: "Account", zh: "帳號" },
  demo: { en: "Example matches", zh: "範例比賽" }, help: { en: "How to use", zh: "使用說明" }, privacy: { en: "Privacy", zh: "隱私" },
  play: { en: "Games", zh: "約球" }, you: { en: "Me", zh: "我" }, "start-demo": { en: "Opening the demo", zh: "開啟示範" },
};
const WITH_ID = ["coach", "match"]; // coach/<id>, match/<…>
const known = (p) => p in ROUTES || WITH_ID.includes(base(p));
const NOT_FOUND = { en: "Page not found", zh: "找不到這一頁" };

// Five sections, the same on every device (a bottom tab bar on phones, links on a laptop). Home is the player's
// dashboard; the chat is a tool (問教練, bottom right, or #/chat). on: the routes that belong to the section. The
// coaches (each coach, the round table, their Telegram messages and what they remember) are a section of their own.
const MAIN = [
  { k: "home", label: { en: "Home", zh: "首頁" }, icon: "home", on: ["home", "about", "chat"] },
  { k: "matches", label: { en: "Matches", zh: "比賽" }, icon: "film", on: ["matches", "match", "report", "scout", "demo", "me", "new", "analyze", "processing", "live"] },
  { k: "play", label: { en: "Games", zh: "約球" }, icon: "calendar", on: ["play", "courts"] },
  { k: "coaches", label: { en: "Coaches", zh: "教練" }, icon: "coaches", on: ["coaches", "coach", "roundtable", "messages", "memory"] },
  { k: "you", label: { en: "Me", zh: "我" }, icon: "user", on: ["you", "account", "help"] },
];
const TABS = MAIN;
// The menu: what a visitor uses (the account is the menu's first row on a phone and a button in the top bar on a
// laptop; the coaches' Telegram messages are in the Coaches section's strip).
const MORE = [
  { k: "new", label: { en: "Add a match", zh: "新增比賽" }, note: { en: "Upload a video or use the live camera", zh: "上傳影片或使用即時鏡頭" }, icon: "plus", on: ["new", "analyze", "processing"] },
  { k: "live", label: { en: "Live camera", zh: "即時鏡頭" }, note: { en: "Analyse a match as you play", zh: "邊打邊分析" }, icon: "live", on: ["live"] },
  { k: "demo", label: { en: "Example matches", zh: "範例比賽" }, note: { en: "Analysed matches, one tap each", zh: "分析好的比賽，點一下就能看" }, icon: "film" },
  { k: "courts", label: { en: "Find a court", zh: "找球場" }, note: { en: "The booking agent's search on a map", zh: "預約代理在地圖上找球場" }, icon: "court" },
  { k: "help", label: { en: "How to use", zh: "使用說明" }, note: { en: "Every step, with pictures", zh: "每個步驟都附圖" }, icon: "help" },
  { k: "about", label: { en: "About ShuttleCoach", zh: "關於 ShuttleCoach" }, note: { en: "What it is and how it works", zh: "這是什麼、怎麼運作" }, icon: "info" },
];
// Behind the scenes: the pages that show how the AI works rather than what it says, in a group of their own, each
// with one line on what it shows.
const BEHIND = {
  label: { en: "Behind the scenes: how the AI works", zh: "幕後：AI 怎麼運作" },
  items: [
    { k: "agents", label: { en: "Agent trace", zh: "代理紀錄" }, note: { en: "Every step the agents took for your requests: model calls, tools, checks", zh: "代理處理你的要求時的每一步：模型呼叫、工具、檢查" }, icon: "chart" },
    { k: "lab", label: { en: "Lab", zh: "實驗室" }, note: { en: "How the coaches learn: papers read, playbook rules adopted", zh: "教練怎麼學習：讀過的論文、採用的戰術規則" }, icon: "lab" },
    { k: "memory", label: { en: "Player memory", zh: "球員記憶" }, note: { en: "What the coaches remember about you, and how they look it up", zh: "教練記得的關於你的事，以及他們怎麼查找" }, icon: "memory" },
  ],
};
const href = (k) => `#/${k === "home" ? "" : k}`;

// a menu that closes on Escape, on a click outside it and on navigation
function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const key = (e) => e.key === "Escape" && setOpen(false);
    const click = (e) => !box.current?.contains(e.target) && setOpen(false);
    const nav = () => setOpen(false);
    addEventListener("keydown", key); addEventListener("pointerdown", click); addEventListener("hashchange", nav);
    return () => { removeEventListener("keydown", key); removeEventListener("pointerdown", click); removeEventListener("hashchange", nav); };
  }, [open]);
  return [open, setOpen, box];
}

function Nav({ page, data }) {
  const cur = (it) => (it.on ?? [it.k]).includes(base(page)) ? "page" : undefined;
  const [more, setMore, moreBox] = useMenu();
  const [menu, setMenu, menuBox] = useMenu();
  const l = useLang(), t = (o) => pick(o, l);
  const extra = [...MORE, ...BEHIND.items]; // More is the current section only for a page no main section claims
  return (
    <>
      <header className="nav" lang={l}>
        <a className="brand" href="#/welcome" aria-label={t({ en: "ShuttleCoach home", zh: "ShuttleCoach 首頁" })}>
          <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M10 48 C 22 8, 42 8, 54 30" /><circle cx="54" cy="30" r="5" /></svg>
          <span>ShuttleCoach</span>
        </a>
        <nav className="nav-links" aria-label={t({ en: "Main", zh: "主選單" })}>
          {MAIN.map((it) => <a key={it.k} href={href(it.k)} aria-current={cur(it)}>{t(it.label)}</a>)}
          <div className="nav-more" ref={moreBox}>
            <button className="nav-more-btn" aria-expanded={more} aria-haspopup="true" aria-current={extra.some((it) => cur(it)) && !MAIN.some((it) => cur(it)) ? "page" : undefined}
              onClick={() => setMore(!more)}>{t({ en: "More", zh: "更多" })} <Icon name="down" size={14} /></button>
            {more && (
              <div className="menu-pop" role="menu">
                <MenuItems cur={cur} t={t} />
              </div>
            )}
          </div>
        </nav>
        <div className="nav-tools">
          <LangToggle />
          <HelpMenu />
          <AccountButton page={page} />
          <div className="nav-menu" ref={menuBox}>
            <button className="icon-btn" aria-label={t({ en: "Menu", zh: "選單" })} aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name={menu ? "close" : "menu"} /></button>
            {menu && (
              <div className="menu-sheet" role="menu">
                <div className="menu-main">
                  {MAIN.map((it) => <a key={it.k} role="menuitem" href={href(it.k)} aria-current={cur(it)}><Icon name={it.icon} />{t(it.label)}</a>)}
                </div>
                <MenuAccount t={t} />
                <MenuItems cur={cur} t={t} />
              </div>
            )}
          </div>
        </div>
      </header>
      <nav className="tabbar" aria-label={t({ en: "Main", zh: "主選單" })} lang={l}>
        {TABS.map((it) => (
          <a key={it.k} href={href(it.k)} aria-current={cur(it)}>
            <span className="tab-ico"><Icon name={it.icon} size={22} /></span><span>{t(it.label)}</span>
          </a>
        ))}
      </nav>
    </>
  );
}

// The menu's links (the laptop's More and the phone's menu): the visitor's pages, then the behind-the-scenes group
// under its own heading, each with its line on what it shows.
function MenuItems({ cur, t }) {
  const id = useId();
  return (
    <>
      {MORE.map((it) => (
        <a key={it.k} role="menuitem" href={href(it.k)} aria-current={cur(it)}><Icon name={it.icon} /><span><b>{t(it.label)}</b></span></a>
      ))}
      <div className="menu-group" role="group" aria-labelledby={id}>
        <p className="menu-group-h" id={id}>{t(BEHIND.label)}</p>
        {BEHIND.items.map((it) => (
          <a key={it.k} role="menuitem" href={href(it.k)} aria-current={cur(it)}><Icon name={it.icon} /><span><b>{t(it.label)}</b><em>{t(it.note)}</em></span></a>
        ))}
      </div>
    </>
  );
}

// the account row at the top of the phone menu: who is signed in, or the two ways in
function MenuAccount({ t }) {
  const { user } = useAccount();
  if (user === undefined) return null;
  return user
    ? <a className="menu-acct" role="menuitem" href="#/account"><i aria-hidden="true">{[...user.name][0]?.toUpperCase()}</i><span><b>{user.name}</b><em>@{user.username} · {t({ en: "Account and settings", zh: "帳號與設定" })}</em></span></a>
    : <div className="menu-acct out"><a className="btn primary sm" href="#/account?mode=up">{t({ en: "Create account", zh: "建立帳號" })}</a><a className="btn ghost sm" href="#/account">{t({ en: "Sign in", zh: "登入" })}</a></div>;
}

// The Coaches section's pages: the coaches, the round table, Telegram messages and memory, one strip of sub-pages
const COACH_PAGES = [["coaches", { en: "Coaches", zh: "教練" }, ["coaches", "coach"]], ["roundtable", { en: "Round table", zh: "圓桌會議" }, ["roundtable"]], ["messages", { en: "Messages", zh: "訊息" }, ["messages"]], ["memory", { en: "Memory", zh: "記憶" }, ["memory"]]];
function SectionNav({ page }) {
  const l = useLang();
  if (!COACH_PAGES.some(([, , on]) => on.includes(base(page)))) return null;
  return (
    <nav className="subnav secnav noprint" aria-label={pick({ en: "Coaches section", zh: "教練區" }, l)} lang={l}>
      {COACH_PAGES.map(([k, n, on]) => <a key={k} href={`#/${k}`} aria-current={on.includes(base(page)) ? "page" : undefined}>{pick(n, l)}</a>)}
    </nav>
  );
}

// 中 / EN: switches the whole interface; kept in this browser and, when signed in, on the account
function LangToggle() {
  const l = useLang(), { user } = useAccount(), zh = l === "zh-TW", to = zh ? "en" : "zh-TW";
  return (
    <button className="icon-btn lang-btn" lang={to} onClick={() => { setLang(to); if (user) saveProfile({ lang: to }).catch(() => {}); }}
      aria-label={zh ? "Switch to English" : "切換成中文"} title={zh ? "Switch to English" : "切換成中文"}>{zh ? "EN" : "中"}</button>
  );
}

// ? : the tour, the How to use page and the demo, from every page
function HelpMenu() {
  const [open, setOpen, box] = useMenu();
  const l = useLang(), t = (o) => pick(o, l), me = useMe();
  return (
    <div className="nav-help" ref={box}>
      <button className="icon-btn" data-tour="help" aria-label={t({ en: "Help", zh: "說明" })} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}><Icon name="help" /></button>
      {open && (
        <div className="menu-pop right" role="menu" lang={l}>
          <button role="menuitem" onClick={() => { setOpen(false); startTour(); }}><Icon name="play" /><span><b>{t({ en: "Take the tour", zh: "開始導覽" })}</b></span></button>
          <a role="menuitem" href="#/help"><Icon name="help" /><span><b>{t({ en: "How to use", zh: "使用說明" })}</b></span></a>
          {/* a demo guest is already in the demo */}
          {me.mode !== "guest" && <a role="menuitem" href="#/demo"><Icon name="film" /><span><b>{t({ en: "Try demo", zh: "試用範例" })}</b></span></a>}
        </div>
      )}
    </div>
  );
}

// signed in: the initial and name, to the account page; signed out: Sign in
function AccountButton({ page }) {
  const { user } = useAccount(), l = useLang();
  if (user === undefined) return null;
  const cur = base(page) === "account" ? "page" : undefined;
  return user
    ? <a className="acct-btn" href="#/account" aria-current={cur} aria-label={`${pick({ en: "Account", zh: "帳號" }, l)}: ${user.name}`}><i aria-hidden="true">{[...user.name][0]?.toUpperCase()}</i><span>{user.name}</span></a>
    : <a className="btn ghost sm acct-btn-out" href="#/account" aria-current={cur}>{pick({ en: "Sign in", zh: "登入" }, l)}</a>;
}

// opened from a chat card (chat/cards.jsx): the back arrow returns to the chat
export const backToChat = () => { try { return sessionStorage.getItem("sc.back") === "chat"; } catch { return false; } };
export const leaveBack = () => { try { sessionStorage.removeItem("sc.back"); } catch { /* private mode */ } };

// Rally 3D and the scouting report belong to the match: one strip of sub-pages on all three, after a way back to the
// player's list of matches.
// The three keep the match, rally and player of the current link (m, i, p), so switching view stays on the same one.
export function MatchNav({ page }) {
  const l = useLang(), t = (o) => pick(o, l);
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const keep = new URLSearchParams([...q].filter(([k]) => ["m", "i", "p"].includes(k))).toString();
  return (
    <nav className="subnav noprint" aria-label={t({ en: "Match views", zh: "比賽檢視" })} lang={l}>
      {backToChat() ? <a className="sub-back" href="#/chat" onClick={leaveBack}><Icon name="back" size={16} />{t({ en: "Chat", zh: "聊天" })}</a>
        : <a className="sub-back" href="#/matches"><Icon name="back" size={16} />{t({ en: "My matches", zh: "我的比賽" })}</a>}
      {[["match", { en: "Analysis", zh: "分析" }], ["report", { en: "Rally 3D", zh: "3D 回放" }], ["scout", { en: "Scouting report", zh: "球探報告" }]].map(([k, n]) => (
        <a key={k} href={`#/${k}${keep ? "?" + keep : ""}`} aria-current={page === k ? "page" : undefined}>{t(n)}</a>
      ))}
    </nav>
  );
}

// A page that throws while it renders: a friendly note with a way home and a way back, instead of a blank screen.
// A chunk that fails to load (an old tab after a redeploy, a dropped connection) lands here too, and a reload is what
// fixes that. resetKey: the route; moving to another page clears the error.
class PageBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error("page error:", error, info?.componentStack); }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    const t = (o) => pick(o, this.props.l);
    const chunk = /dynamically imported module|module script|Failed to fetch|Loading chunk/i.test(String(this.state.error?.message));
    return (
      <section className="page page-msg" role="alert">
        <Icon name="warn" size={28} />
        <h1>{t({ en: "Something went wrong on this page", zh: "這一頁出錯了" })}</h1>
        <p>{chunk ? t({ en: "Part of the app could not be loaded. Reloading usually fixes it.", zh: "有一部分程式沒有載入成功，重新載入通常就能解決。" })
          : t({ en: "The rest of ShuttleCoach still works. Try again, or go somewhere else for now.", zh: "ShuttleCoach 其他地方都還能用。可以再試一次，或先去別的地方看看。" })}</p>
        <div className="page-msg-acts">
          <a className="btn primary" href="#/">{t({ en: "Go home", zh: "回首頁" })}</a>
          <button className="btn ghost" onClick={goBack}>{t({ en: "Go back", zh: "回上一頁" })}</button>
          <button className="btn ghost" onClick={() => location.reload()}>{t({ en: "Reload", zh: "重新載入" })}</button>
        </div>
      </section>
    );
  }
}

// Back, or home when there is nothing to go back to (an address opened in a new tab)
const goBack = () => (history.length > 1 ? history.back() : go(""));

// an address the app does not know
function NotFound() {
  const t = useT();
  return (
    <section className="page page-msg">
      <h1>{t(NOT_FOUND)}</h1>
      <p>{t({ en: "This address is not part of ShuttleCoach, or it has moved.", zh: "這個網址不在 ShuttleCoach 裡，或已經換了位置。" })}</p>
      <div className="page-msg-acts">
        <a className="btn primary" href="#/">{t({ en: "Go home", zh: "回首頁" })}</a>
        <button className="btn ghost" onClick={goBack}>{t({ en: "Go back", zh: "回上一頁" })}</button>
      </div>
    </section>
  );
}

// While a page's chunk loads: nothing for the first quarter second (most loads are faster), then a quiet line.
function Pending() {
  const t = useT(), [show, setShow] = useState(false);
  useEffect(() => { const id = setTimeout(() => setShow(true), 250); return () => clearTimeout(id); }, []);
  return <div className="route-wait" role="status">{show && <><i aria-hidden="true" /><span>{t({ en: "Loading…", zh: "載入中…" })}</span></>}</div>;
}

// The gateway did not answer (account.js sets offline): say so on every page, with a retry, and retry by itself when
// the browser comes back online.
function OfflineBar() {
  const { offline } = useAccount(), t = useT(), [busy, setBusy] = useState(false);
  const retry = () => { setBusy(true); refreshAccount().finally(() => setBusy(false)); };
  useEffect(() => {
    if (!offline) return;
    addEventListener("online", retry);
    return () => removeEventListener("online", retry);
  }, [offline]);
  if (!offline) return null;
  return (
    <div className="offline-bar noprint" role="status">
      <Icon name="warn" size={18} />
      <span>{t({ en: "Can't reach ShuttleCoach's server. Some things won't work until it's back.", zh: "連不上 ShuttleCoach 的伺服器，恢復之前有些功能暫時不能用。" })}</span>
      <button className="btn ghost sm" onClick={retry} disabled={busy} aria-busy={busy}>{busy ? t({ en: "Retrying…", zh: "重試中…" }) : t({ en: "Retry", zh: "重試" })}</button>
    </div>
  );
}

// On a route change, move focus to the new page's heading (or to <main> while the page is still loading), so a
// screen reader announces where the visitor landed. Not on the first load, and not when focus is somewhere the
// visitor is working outside the page (the agent dock's box, the tour's card): only from the page itself, the
// navigation or nowhere.
function useRouteFocus(page, main) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const m = main.current; if (!m) return;
    const a = document.activeElement;
    if (a && a !== document.body && !m.contains(a) && !a.closest(".nav, .tabbar")) return;
    let tries = 0, timer;
    const place = () => {
      // the visitor moved focus themselves meanwhile: leave it there
      const cur = document.activeElement;
      if (tries && cur && cur !== m && cur !== document.body) return;
      // a shown heading only: while the next page loads, Suspense keeps the old one in the DOM, hidden
      const h = [...m.querySelectorAll("h1")].find((e) => e.getClientRects().length);
      if (h) { if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); return; }
      m.focus({ preventScroll: true });
      // a page that loads on demand gets its heading a moment later: look again for a second and a half
      if (++tries < 15) timer = setTimeout(place, 100);
    };
    const raf = requestAnimationFrame(place);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [page]);
}

export default function App() {
  const [page, setPage] = useState(route());
  const lang = useLang(); // the page is keyed on it, so every tr() string re-renders in the new language
  const [video, setVideo] = useState(null); // { url, name, size, duration, width, height }
  const [data, setData] = useState(null);
  const [dataErr, setDataErr] = useState(null); // the match data did not load (a missing ?m=, the network)
  const mainRef = useRef(null);

  useEffect(() => {
    const on = () => setPage(route());
    addEventListener("hashchange", on);
    loadSample().then(setData).catch(setDataErr);
    refreshAccount();
    primeThread();
    // the match page is where most visits go next: fetch its code once the browser is idle
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 2000));
    idle(() => import("./pages/Match.jsx").catch(() => {}));
    return () => removeEventListener("hashchange", on);
  }, []);

  // the tab's title names the page, and <html lang> follows the interface language (screen readers pick their voice by it)
  useEffect(() => {
    const t = !known(page) ? NOT_FOUND : ROUTES[page] || ROUTES[base(page)];
    document.title = `${pick(t, lang)} · ShuttleCoach`;
  }, [page, lang]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useRouteFocus(page, mainRef);

  // the live replay is a broadcast view of its own: no app chrome, its own exit; so is the way in (nobody signed in
  // and no demo chosen yet: Home shows Entry, and nothing else is on the page)
  const me = useMe();
  const entry = (page === "home" || page === "login") && (me.mode === "none" || me.mode === "loading");
  // redirects replace the history entry, so Back goes to where the visitor came from, not to the redirect again
  useEffect(() => { if (page === "login" && (me.mode === "guest" || me.mode === "user")) go("", { replace: true }); }, [page, me.mode]);
  // the front page's "Open app" shows for a guest or a signed-in player (it reads this flag, having no account call)
  useEffect(() => { try { if (me.mode === "guest" || me.mode === "user") localStorage.setItem("sc.in", "1"); else if (me.mode === "none") localStorage.removeItem("sc.in"); } catch { /* private mode */ } }, [me.mode]);
  // #/start-demo[?to=route]: the front page's Try the demo; a new visitor becomes the demo player, anyone then lands on the route
  useEffect(() => {
    if (page !== "start-demo" || me.mode === "loading") return;
    if (me.mode === "none") chooseGuest((SAMPLE_PLAYERS.find((p) => p.best) || SAMPLE_PLAYERS[0]).name);
    // ?ask=…: a request typed on the front page, which the agent dock runs as its first action
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    if (q.get("ask")) queueAsk(q.get("ask").slice(0, 300));
    go(q.get("to") || "", { replace: true });
  }, [page, me.mode]);
  const bare = page === "live/replay" || page === "welcome" || page === "start-demo" || entry;
  return (
    <>
      {!bare && <Nav page={page} data={data} />}
      <main key={lang} ref={mainRef} tabIndex={-1} className={bare ? "bare" : ""} lang={lang}>
        {page !== "welcome" && page !== "live/replay" && <OfflineBar />}
        <SectionNav page={page} />
        <PageBoundary resetKey={page} l={lang}>
          <Suspense fallback={<Pending />}>
            {page === "home" && <Home data={data} />}
            {page === "chat" && (me.mode === "guest" || me.mode === "user") && <Chat />}
            {page === "login" && me.mode === "none" && <Entry />}
            {page === "welcome" && <Welcome />}
            {/* the pages that only read App's match data say so when it did not load (Report and Match ask again themselves) */}
            {dataErr && !data && ["about", "coaches", "coach"].includes(base(page)) && <LoadError err={dataErr} to={page} />}
            {page === "about" && !(dataErr && !data) && <Landing data={data} />}
            {page === "matches" && <Matches />}
            {page === "me" && <MyData />}
            {page === "new" && <NewAnalysis />}
            {page === "analyze" && <Upload onVideo={(v) => { setVideo(v); go("processing"); }} />}
            {page === "processing" && <Processing video={video} onDone={() => {
              // remember this analysis so later sessions can refer back to it
              const ins = data?.insights, oc = data?.outcomes?.A;
              if (ins && oc) memory.saveSession(data.event, `Match analysed (${data.event}): most-targeted zone ${ins.topZone.key.replace("-", " ")}, ${oc.winners.length} winners vs ${oc.beaten.length} conceded, ${oc.errors.length} own errors.`);
              go("coaches");
            }} />}
            {page === "report" && <Report data={data} video={video} />}
            {page === "coaches" && !(dataErr && !data) && <Coaches data={data} video={video} />}
            {base(page) === "coach" && !(dataErr && !data) && <Coach id={page.split("/")[1]} data={data} />}
            {page === "memory" && <Memory />}
            {base(page) === "match" && <Match />}
            {page === "scout" && <Scout />}
            {page === "live" && <LiveCam />}
            {page === "live/replay" && <Live data={data} />}
            {page === "roundtable" && <RoundTable data={data} />}
            {page === "messages" && <Messages />}
            {page === "lab" && <Lab />}
            {page === "agents" && <Agents />}
            {page === "courts" && <Courts />}
            {page === "account" && <Account />}
            {page === "demo" && <Demo />}
            {page === "help" && <Help />}
            {page === "privacy" && <Privacy />}
            {page === "play" && <Play />}
            {page === "you" && <You />}
            {!known(page) && <NotFound />}
          </Suspense>
        </PageBoundary>
      </main>
      {/* the agent dock on every page but the chat (which is the agent itself) and the bare pages (front page, full-screen replay) */}
      {!bare && page !== "chat" && (me.mode === "guest" || me.mode === "user") && <><Assistant /><Dock /></>}
      <Tour />
    </>
  );
}
