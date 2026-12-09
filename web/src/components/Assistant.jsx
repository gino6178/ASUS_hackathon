import { useEffect, useRef, useSyncExternalStore } from "react";
import { useLang, pick } from "../i18n.js";
import Chat from "../chat/Chat.jsx";
import Icon from "./Icon.jsx";

// The chat as a tool, not the front door: the agent dock (components/Dock.jsx) and any page can open the same chat
// (chat/Chat.jsx, one thread) as a full-screen sheet on a phone and a panel on the right on a laptop. Anything can
// open it with a question to suggest (openAssistant(text)): it shows as a chip to tap and as the box's placeholder,
// never typed into the box, so the player's own words never get spliced into it.
let st = { open: false, draft: "", n: 0 };
const subs = new Set();
const set = (s) => { st = { ...st, ...s }; subs.forEach((f) => f()); };
const useStore = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => st);
// what had focus when the sheet was asked for: the chat focuses its box before the sheet's own effects run, so the
// opener is noted here, where focus is still on it
let opener = null;
export const openAssistant = (draft = "") => { if (!st.open) opener = document.activeElement; set({ open: true, draft, n: st.n + 1 }); };
export const closeAssistant = () => set({ open: false, draft: "" });

// A modal panel's focus (the chat sheet here, the dock's jobs panel): while open, focus moves inside (unless something
// inside already has it), Tab and Shift+Tab stay inside, and on close focus goes back to whatever opened it (or to
// back(), when that is gone or is not the right place to land).
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';
export function useModalFocus(open, ref, back = null) {
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
    const items = () => [...(ref.current?.querySelectorAll(FOCUSABLE) || [])].filter((e) => e.getClientRects().length);
    const key = (e) => {
      if (e.key !== "Tab" || !ref.current) return;
      const xs = items(), a = xs[0], z = xs[xs.length - 1], at = document.activeElement;
      if (!xs.length) { e.preventDefault(); ref.current.focus(); return; }
      if (!ref.current.contains(at)) { e.preventDefault(); (e.shiftKey ? z : a).focus(); }
      else if (e.shiftKey && (at === a || at === ref.current)) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && at === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      // after the panel has gone: the opener if it is still on the page, else the fallback
      setTimeout(() => {
        const to = back?.(opener) ?? (opener?.isConnected && opener !== document.body ? opener : null);
        to?.focus?.({ preventScroll: true });
      }, 0);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

export default function Assistant() {
  const s = useStore(), l = useLang(), t = (o) => pick(o, l);
  const panel = useRef(null);
  // a card that opens a page closes the sheet; Escape closes it too
  useEffect(() => {
    if (!s.open) return;
    const nav = () => closeAssistant(), key = (e) => e.key === "Escape" && closeAssistant();
    addEventListener("hashchange", nav); addEventListener("keydown", key);
    document.documentElement.classList.add("as-open");
    return () => { removeEventListener("hashchange", nav); removeEventListener("keydown", key); document.documentElement.classList.remove("as-open"); };
  }, [s.open]);
  useModalFocus(s.open, panel, () => (opener?.isConnected && opener !== document.body ? opener : null));
  return (
    <>
      {s.open && (
        <div className="as-panel" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="as-h" lang={l}>
          <header className="as-head">
            <b id="as-h">{t({ en: "Ask a coach", zh: "問教練" })}</b>
            <a className="link" href="#/chat">{t({ en: "Full screen", zh: "全螢幕" })}</a>
            <button type="button" className="icon-btn" onClick={closeAssistant} aria-label={t({ en: "Close", zh: "關閉" })}><Icon name="close" /></button>
          </header>
          <Chat embedded draft={s.draft} key={s.n} />
        </div>
      )}
    </>
  );
}
