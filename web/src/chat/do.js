// A reply's `do` list, carried out in order (docs/agent_api.md, "The agent operates the app"): go to a page, open the
// upload or the live camera, switch the language, filter a list, start the tour, switch the sample player, remember a
// note, export the shots, turn the camera on or off. Shared by the agent dock and the chat page, so a request typed in
// either does the same thing. Returns one short line per action, for a toast.
import { pick, setLang, getLang } from "../i18n.js";
import { currentUser, saveProfile } from "../account.js";
import { openAssistant } from "../components/Assistant.jsx";
import { startTour } from "../tour/Tour.jsx";
import { chooseGuest } from "../player/me.js";
import { memory } from "../memory.js";

// once the page an action opened has drawn an element, act on it (gives up after a while)
export function whenEl(sel, fn, ms = 9000) {
  const t0 = Date.now();
  const tick = () => { const el = document.querySelector(sel); if (el) return fn(el); if (Date.now() - t0 < ms) setTimeout(tick, 150); };
  setTimeout(tick, 60);
}
// where a go / filter lands, for its toast
const PLACE = {
  home: { en: "your dashboard", zh: "主頁" }, report: { en: "the rally in 3D", zh: "3D 回放" }, match: { en: "the match analysis", zh: "比賽分析" },
  me: { en: "your rally list", zh: "我的數據" }, matches: { en: "your matches", zh: "比賽" }, play: { en: "your games", zh: "約球" }, you: { en: "your rating", zh: "你的頁面" },
  roundtable: { en: "the round table", zh: "圓桌會議" }, chat: { en: "the chat", zh: "聊天" }, analyze: { en: "the upload", zh: "上傳影片" }, live: { en: "the live camera", zh: "即時鏡頭" },
  courts: { en: "the court finder", zh: "找球場" }, coaches: { en: "the coaches", zh: "教練" }, coach: { en: "the coach", zh: "教練" },
};
const opened = (p) => ({ en: `Opened ${p.en}`, zh: `已打開${/^[A-Za-z0-9]/.test(p.zh) ? " " : ""}${p.zh}` });

export function runDo(list = []) {
  const done = [];
  for (const d of list || []) {
    if (d.type === "go" || d.type === "filter") {
      const to = String(d.to || "#/").replace(/^#?\/?/, "#/");
      if (location.hash !== to) location.hash = to;
      if (d.focus) whenEl(`#${CSS.escape(d.focus)}`, (el) => el.scrollIntoView({ block: "start", behavior: "smooth" }));
      const key = to.replace(/^#\/?/, "").split("?")[0] || "home";
      done.push(opened(PLACE[key] || PLACE[key.split("/")[0]] || { en: "the page", zh: "頁面" }));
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
    } else if (d.type === "tour") {
      // the player asked for it: straight to the first step, without the welcome card's 「先不要 / 開始導覽」
      startTour(1); done.push({ en: "Started the tour", zh: "已開始導覽" });
    } else if (d.type === "player" && d.name) { chooseGuest(d.name); done.push({ en: `Now playing as ${d.name}`, zh: `已換成 ${d.name}` }); }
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
  return done.map((p) => pick(p, getLang()));
}

// a page asks the agent something for the player (a button such as 「請代理找空場」): the dock sends it as if typed
export const askAgent = (q) => dispatchEvent(new CustomEvent("sc:ask", { detail: String(q || "") }));
