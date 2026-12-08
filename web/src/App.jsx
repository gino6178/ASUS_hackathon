import { useEffect, useRef, useState } from "react";
import Landing from "./pages/Landing.jsx";
import Upload from "./pages/Upload.jsx";
import Processing from "./pages/Processing.jsx";
import Report from "./pages/Report.jsx";
import Coaches from "./pages/Coaches.jsx";
import Coach from "./pages/Coach.jsx";
import Memory from "./pages/Memory.jsx";
import Match from "./pages/Match.jsx";
import Scout from "./pages/Scout.jsx";
import Live from "./pages/Live.jsx";
import LiveCam from "./pages/LiveCam.jsx";
import RoundTable from "./pages/RoundTable.jsx";
import Messages from "./pages/Messages.jsx";
import Lab from "./pages/Lab.jsx";
import Agents from "./pages/Agents.jsx";
import Courts from "./pages/Courts.jsx";
import Account from "./pages/Account.jsx";
import Demo from "./pages/Demo.jsx";
import Help from "./pages/Help.jsx";
import Privacy from "./pages/Privacy.jsx";
import Home from "./pages/Home.jsx";
import Chat from "./chat/Chat.jsx";
import Assistant from "./components/Assistant.jsx";
import Dock, { queueAsk } from "./components/Dock.jsx";
import Entry from "./pages/Entry.jsx";
import Welcome from "./pages/Welcome.jsx";
import { chooseGuest } from "./player/me.js";
import { SAMPLE_PLAYERS } from "./player/catalog.js";
import Matches from "./pages/Matches.jsx";
import MyData from "./pages/MyData.jsx";
import NewAnalysis from "./pages/NewAnalysis.jsx";
import Play from "./pages/Play.jsx";
import You from "./pages/You.jsx";
import Tour, { startTour } from "./tour/Tour.jsx";
import { useAccount, refreshAccount } from "./account.js";
import { primeThread } from "./chat/api.js";
import { useLang, pick, setLang } from "./i18n.js";
import { saveProfile } from "./account.js";
import { memory } from "./memory.js";
import { useMe } from "./player/me.js";
import { loadSample } from "./data.js";
import Icon from "./components/Icon.jsx";

const route = () => (location.hash.replace(/^#\/?/, "").split("?")[0] || "home");
const base = (p) => p.split("/")[0];

export function go(path) { location.hash = "/" + path; window.scrollTo(0, 0); }

// Four sections, the same on every device (a bottom tab bar on phones, links on a laptop). Home is the player's
// dashboard; the chat is a tool (問教練, bottom right, or #/chat). on: the routes that belong to the section.
const MAIN = [
  { k: "home", label: { en: "Home", zh: "首頁" }, icon: "home", on: ["home", "about", "chat"] },
  { k: "matches", label: { en: "Matches", zh: "比賽" }, icon: "film", on: ["matches", "match", "report", "scout", "demo", "me", "new", "analyze", "processing", "live"] },
  { k: "play", label: { en: "Games", zh: "約球" }, icon: "calendar", on: ["play", "courts"] },
  { k: "you", label: { en: "Me", zh: "我" }, icon: "user", on: ["you", "account", "coaches", "coach", "roundtable", "messages", "memory", "help", "lab", "agents"] },
];
const TABS = MAIN;
const MORE = [
  { k: "new", label: { en: "Add a match", zh: "新增比賽" }, note: { en: "Upload a video or use the live camera", zh: "上傳影片或使用即時鏡頭" }, icon: "plus", on: ["new", "analyze", "processing"] },
  { k: "live", label: { en: "Live camera", zh: "即時鏡頭" }, note: { en: "Analyse a match as you play", zh: "邊打邊分析" }, icon: "live", on: ["live"] },
  { k: "demo", label: { en: "Example matches", zh: "範例比賽" }, note: { en: "Analysed matches, one tap each", zh: "分析好的比賽，點一下就能看" }, icon: "film" },
  { k: "courts", label: { en: "Find a court", zh: "找球場" }, note: { en: "The booking agent's search on a map", zh: "預約代理在地圖上找球場" }, icon: "court" },
  { k: "messages", label: { en: "Messages", zh: "訊息" }, note: { en: "Your coaches on Telegram", zh: "Telegram 上的教練" }, icon: "chat" },
  { k: "memory", label: { en: "Player memory", zh: "球員記憶" }, note: { en: "What the coaches remember about you", zh: "教練記得的關於你的事" }, icon: "memory" },
  { k: "lab", label: { en: "Lab", zh: "實驗室" }, note: { en: "Research and self-improvement", zh: "研究與自我改進" }, icon: "memory" },
  { k: "agents", label: { en: "Agent trace", zh: "代理紀錄" }, note: { en: "What the AI agents did, step by step", zh: "AI 代理的每一步" }, icon: "coaches" },
  { k: "account", label: { en: "Account", zh: "帳號" }, note: { en: "Profile, language, Telegram, your data", zh: "個人資料、語言、Telegram、你的資料" }, icon: "user", on: ["account"] },
  { k: "help", label: { en: "How to use", zh: "使用說明" }, note: { en: "Every step, with pictures", zh: "每個步驟都附圖" }, icon: "help" },
  { k: "about", label: { en: "About ShuttleCoach", zh: "關於 ShuttleCoach" }, note: { en: "What it is and how it works", zh: "這是什麼、怎麼運作" }, icon: "info" },
];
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
  const extra = MORE;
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
            <button className="nav-more-btn" aria-expanded={more} aria-haspopup="true" aria-current={extra.some((it) => cur(it)) ? "page" : undefined}
              onClick={() => setMore(!more)}>{t({ en: "More", zh: "更多" })} <Icon name="down" size={14} /></button>
            {more && (
              <div className="menu-pop" role="menu">
                {extra.map((it) => (
                  <a key={it.k} role="menuitem" href={href(it.k)} aria-current={cur(it)}><Icon name={it.icon} /><span><b>{t(it.label)}</b></span></a>
                ))}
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
                {MORE.map((it) => (
                  <a key={it.k} role="menuitem" href={href(it.k)} aria-current={cur(it)}><Icon name={it.icon} /><span><b>{t(it.label)}</b></span></a>
                ))}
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
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <div className="nav-help" ref={box}>
      <button className="icon-btn" data-tour="help" aria-label={t({ en: "Help", zh: "說明" })} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}><Icon name="help" /></button>
      {open && (
        <div className="menu-pop right" role="menu" lang={l}>
          <button role="menuitem" onClick={() => { setOpen(false); startTour(); }}><Icon name="play" /><span><b>{t({ en: "Take the tour", zh: "開始導覽" })}</b></span></button>
          <a role="menuitem" href="#/help"><Icon name="help" /><span><b>{t({ en: "How to use", zh: "使用說明" })}</b></span></a>
          <a role="menuitem" href="#/demo"><Icon name="film" /><span><b>{t({ en: "Try demo", zh: "試用範例" })}</b></span></a>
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
export function MatchNav({ page }) {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <nav className="subnav noprint" aria-label={t({ en: "Match views", zh: "比賽檢視" })} lang={l}>
      {backToChat() ? <a className="sub-back" href="#/chat" onClick={leaveBack}><Icon name="back" size={16} />{t({ en: "Chat", zh: "聊天" })}</a>
        : <a className="sub-back" href="#/matches"><Icon name="back" size={16} />{t({ en: "My matches", zh: "我的比賽" })}</a>}
      {[["match", { en: "Analysis", zh: "分析" }], ["report", { en: "Rally 3D", zh: "3D 回放" }], ["scout", { en: "Scouting report", zh: "球探報告" }]].map(([k, n]) => (
        <a key={k} href={`#/${k}`} aria-current={page === k ? "page" : undefined}>{t(n)}</a>
      ))}
    </nav>
  );
}

export default function App() {
  const [page, setPage] = useState(route());
  const lang = useLang(); // the page is keyed on it, so every tr() string re-renders in the new language
  const [video, setVideo] = useState(null); // { url, name, size, duration, width, height }
  const [data, setData] = useState(null);

  useEffect(() => {
    const on = () => setPage(route());
    addEventListener("hashchange", on);
    loadSample().then(setData);
    refreshAccount();
    primeThread();
    return () => removeEventListener("hashchange", on);
  }, []);

  // the live replay is a broadcast view of its own: no app chrome, its own exit; so is the way in (nobody signed in
  // and no demo chosen yet: Home shows Entry, and nothing else is on the page)
  const me = useMe();
  const entry = (page === "home" || page === "login") && (me.mode === "none" || me.mode === "loading");
  useEffect(() => { if (page === "login" && (me.mode === "guest" || me.mode === "user")) go(""); }, [page, me.mode]);
  // the front page's "Open app" shows for a guest or a signed-in player (it reads this flag, having no account call)
  useEffect(() => { try { if (me.mode === "guest" || me.mode === "user") localStorage.setItem("sc.in", "1"); else if (me.mode === "none") localStorage.removeItem("sc.in"); } catch { /* private mode */ } }, [me.mode]);
  // #/start-demo[?to=route]: the front page's Try the demo; a new visitor becomes the demo player, anyone then lands on the route
  useEffect(() => {
    if (page !== "start-demo" || me.mode === "loading") return;
    if (me.mode === "none") chooseGuest((SAMPLE_PLAYERS.find((p) => p.best) || SAMPLE_PLAYERS[0]).name);
    // ?ask=…: a request typed on the front page, which the agent dock runs as its first action
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    if (q.get("ask")) queueAsk(q.get("ask").slice(0, 300));
    go(q.get("to") || "");
  }, [page, me.mode]);
  const bare = page === "live/replay" || page === "welcome" || page === "start-demo" || entry;
  return (
    <>
      {!bare && <Nav page={page} data={data} />}
      <main key={lang} className={bare ? "bare" : ""} lang={lang}>
        <SectionNav page={page} />
        {page === "home" && <Home data={data} />}
        {page === "chat" && (me.mode === "guest" || me.mode === "user") && <Chat />}
        {page === "login" && me.mode === "none" && <Entry />}
        {page === "welcome" && <Welcome />}
        {page === "about" && <Landing data={data} />}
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
        {page === "coaches" && <Coaches data={data} video={video} />}
        {base(page) === "coach" && <Coach id={page.split("/")[1]} data={data} />}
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
      </main>
      {/* the agent dock on every page but the chat (which is the agent itself) and the bare pages (front page, full-screen replay) */}
      {!bare && page !== "chat" && (me.mode === "guest" || me.mode === "user") && <><Assistant /><Dock /></>}
      <Tour />
    </>
  );
}
