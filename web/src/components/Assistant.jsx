import { useEffect, useSyncExternalStore } from "react";
import { useLang, pick } from "../i18n.js";
import Chat from "../chat/Chat.jsx";
import Icon from "./Icon.jsx";

// The chat as a tool, not the front door: the agent dock (components/Dock.jsx) and any page can open the same chat
// (chat/Chat.jsx, one thread) as a full-screen sheet on a phone and a panel on the right on a laptop. Anything can
// open it with a question already typed (openAssistant(text)); the player still presses send.
let st = { open: false, draft: "", n: 0 };
const subs = new Set();
const set = (s) => { st = { ...st, ...s }; subs.forEach((f) => f()); };
const useStore = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => st);
export const openAssistant = (draft = "") => set({ open: true, draft, n: st.n + 1 });
export const closeAssistant = () => set({ open: false, draft: "" });

export default function Assistant() {
  const s = useStore(), l = useLang(), t = (o) => pick(o, l);
  // a card that opens a page closes the sheet; Escape closes it too
  useEffect(() => {
    if (!s.open) return;
    const nav = () => closeAssistant(), key = (e) => e.key === "Escape" && closeAssistant();
    addEventListener("hashchange", nav); addEventListener("keydown", key);
    document.documentElement.classList.add("as-open");
    return () => { removeEventListener("hashchange", nav); removeEventListener("keydown", key); document.documentElement.classList.remove("as-open"); };
  }, [s.open]);
  return (
    <>
      {s.open && (
        <div className="as-panel" role="dialog" aria-label={t({ en: "Chat with ShuttleCoach", zh: "和 ShuttleCoach 聊天" })} lang={l}>
          <header className="as-head">
            <b>{t({ en: "Ask a coach", zh: "問教練" })}</b>
            <a className="link" href="#/chat">{t({ en: "Full screen", zh: "全螢幕" })}</a>
            <button type="button" className="icon-btn" onClick={closeAssistant} aria-label={t({ en: "Close", zh: "關閉" })}><Icon name="close" /></button>
          </header>
          <Chat embedded draft={s.draft} key={s.n} />
        </div>
      )}
    </>
  );
}
