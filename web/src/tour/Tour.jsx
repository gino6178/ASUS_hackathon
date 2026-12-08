// The guided tour: opens each page, dims the rest and rings the real control, with a short card beside it.
// Starts once when the player's home first shows (startTourOnce, never under automation), can be skipped with × or Escape, and is reopened from the
// ? menu (startTour). The page stays usable underneath: the dimming does not take clicks.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { STEPS } from "./steps.js";
import { useLang, pick } from "../i18n.js";
import { go } from "../App.jsx";
import { scrollBehavior } from "../hooks.js";
import Icon from "../components/Icon.jsx";

const SEEN = "sc.tour.seen";
const seen = () => { try { return !!localStorage.getItem(SEEN); } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(SEEN, "1"); } catch { /* private mode */ } };
const here = () => location.hash.replace(/^#\/?/, "");
export const startTour = () => dispatchEvent(new CustomEvent("sc:tour"));
// first visit: offered once, when the player's own home first shows (the welcome page explains itself); never in
// recorded sessions (an automated run sets sc.tour.seen first)
let offered = false;
export function startTourOnce() {
  if (offered || seen()) return;
  offered = true; setTimeout(() => { if (!here().startsWith("live")) startTour(); }, 900);
}
const phone = () => innerWidth < 640;
const CARD_H = 280; // about the card's height, kept free below the control
const T = {
  step: { en: (i, n) => `Step ${i} of ${n}`, zh: (i, n) => `第 ${i} 步，共 ${n} 步` },
  start: { en: "Start the tour", zh: "開始導覽" }, skip: { en: "Skip the tour", zh: "略過導覽" }, later: { en: "Not now", zh: "先不要" },
  next: { en: "Next", zh: "下一步" }, back: { en: "Back", zh: "上一步" }, done: { en: "Done", zh: "完成" },
  demo: { en: "Add a match", zh: "新增比賽" }, label: { en: "Guided tour", zh: "導覽" },
};

export default function Tour() {
  const [i, setI] = useState(null); // null: closed
  const [rect, setRect] = useState(null);
  const [pos, setPos] = useState(null);
  const l = useLang(), t = (o) => pick(o, l);
  const from = useRef(""), back = useRef(null), card = useRef(null), head = useRef(null);
  const step = i == null ? null : STEPS[i], last = i === STEPS.length - 1;

  useEffect(() => {
    const on = () => { from.current = here(); back.current = document.activeElement; setI(0); };
    addEventListener("sc:tour", on);
    return () => removeEventListener("sc:tour", on);
  }, []);

  const close = (to = from.current) => {
    markSeen(); setI(null); setRect(null);
    if (to != null && here() !== to) go(to);
    setTimeout(() => (document.querySelector("[data-tour='help']") || back.current)?.focus?.(), 50);
  };

  // open the step's page, wait for its control to render, bring it into view, then follow it as the page moves
  useEffect(() => {
    if (!step) return;
    if (step.route != null && here() !== step.route) go(step.route);
    let alive = true, el = null, timer, raf, prev = "";
    const t0 = performance.now();
    const follow = () => {
      if (!alive) return;
      const r = el?.isConnected ? el.getBoundingClientRect() : null;
      const k = r ? `${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0}` : "";
      if (k !== prev) {
        prev = k;
        const x = Math.max(r?.left ?? 0, 4), y = Math.max(r?.top ?? 0, 2);
        setRect(r && r.width ? { x, y, w: Math.min(r.right, innerWidth - 4) - x, h: Math.min(r.bottom, innerHeight - 2) - y } : null);
      }
      raf = requestAnimationFrame(follow);
    };
    const find = () => {
      if (!alive) return;
      el = step.target ? step.target.split(",").flatMap((q) => [...document.querySelectorAll(q)]).find((e) => e.getClientRects().length) : null; // first selector wins
      if (!el && step.target && performance.now() - t0 < 4000) { timer = setTimeout(find, 100); return; }
      // bring the control in view with room for the card below it (on phones the card is a sheet at the bottom);
      // controls in the fixed nav never need it
      if (el && !el.closest(".nav, .tabbar")) {
        const r = el.getBoundingClientRect(), nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")) || 60;
        if (r.top < nav + 8 || r.bottom + CARD_H > innerHeight) scrollTo({ top: Math.max(0, r.top + scrollY - nav - 16), behavior: scrollBehavior() });
      }
      follow();
    };
    setRect(null); find();
    head.current?.focus({ preventScroll: true });
    return () => { alive = false; clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [i]);

  // place the card beside the control: below, else above, else over the page's lower right; a sheet on phones
  useLayoutEffect(() => {
    if (!step || !card.current) return;
    if (phone()) { setPos(null); return; }
    const c = card.current.getBoundingClientRect(), m = 16, gap = 14;
    if (!rect) { setPos({ left: (innerWidth - c.width) / 2, top: Math.max(m, (innerHeight - c.height) / 2) }); return; }
    const clampX = (x) => Math.min(Math.max(m, x), innerWidth - c.width - m), clampY = (y) => Math.min(Math.max(m, y), innerHeight - c.height - m);
    if (rect.y + rect.h + gap + c.height <= innerHeight - m) setPos({ left: clampX(rect.x), top: rect.y + rect.h + gap });
    else if (rect.y - gap - c.height >= m) setPos({ left: clampX(rect.x), top: rect.y - gap - c.height });
    else if (rect.x + rect.w + gap + c.width <= innerWidth - m) setPos({ left: rect.x + rect.w + gap, top: clampY(rect.y) });
    else if (rect.x - gap - c.width >= m) setPos({ left: rect.x - gap - c.width, top: clampY(rect.y) });
    else setPos({ left: innerWidth - c.width - m - 8, top: innerHeight - c.height - m - 8 }); // over a large control: its lower right
  }, [rect, i, l]);

  useEffect(() => {
    if (!step) return;
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowRight" && card.current?.contains(document.activeElement) && !last) setI(i + 1);
      else if (e.key === "ArrowLeft" && card.current?.contains(document.activeElement) && i > 0) setI(i - 1);
    };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [i]);

  if (!step) return null;
  const n = STEPS.length - 1; // the welcome card is not counted as a step
  const pad = 6;
  return (
    <div className="tour" lang={l}>
      <div className={`tour-dim ${rect ? "ring" : ""}`} aria-hidden="true"
        style={rect ? { left: rect.x - pad, top: rect.y - pad, width: rect.w + 2 * pad, height: rect.h + 2 * pad } : undefined} />
      <section ref={card} className={`tour-card ${i === 0 ? "welcome" : ""}`} role="dialog" aria-modal="false" aria-labelledby="tour-h" aria-describedby="tour-b"
        style={pos ? { left: pos.left, top: pos.top } : undefined}>
        <header>
          <span className="tiny muted">{i === 0 ? t(T.label) : t(T.step)(i, n)}</span>
          <button className="icon-btn sm" onClick={() => close()} aria-label={t(T.skip)} title={t(T.skip)}><Icon name="close" size={16} /></button>
        </header>
        <h2 id="tour-h" ref={head} tabIndex={-1}>{t(step.title)}</h2>
        <p id="tour-b">{t(step.body)}</p>
        {i > 0 && <div className="tour-dots" aria-hidden="true">{STEPS.slice(1).map((s, k) => <i key={s.id} className={k + 1 === i ? "on" : k + 1 < i ? "past" : ""} />)}</div>}
        <footer>
          {i === 0 && <><button className="btn ghost sm" onClick={() => close()}>{t(T.later)}</button><button className="btn primary sm" onClick={() => setI(1)}>{t(T.start)}</button></>}
          {i > 0 && !last && <><button className="btn ghost sm" onClick={() => setI(i - 1)}>{t(T.back)}</button><button className="btn primary sm" onClick={() => setI(i + 1)}>{t(T.next)}</button></>}
          {last && <><button className="btn ghost sm" onClick={() => close()}>{t(T.done)}</button><button className="btn primary sm" onClick={() => close("new")}>{t(T.demo)}</button></>}
        </footer>
      </section>
    </div>
  );
}
