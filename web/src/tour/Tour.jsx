// The guided tour: opens each page, dims the rest and rings the real control, with a short card beside it.
// Never pops up by itself: when the player's home first shows (startTourOnce) the agent dock offers it as a small
// 「60 秒導覽」 chip with its own ×; a dismiss or a finished tour is remembered (sc.tour.seen) and the offer does not come
// back. It is started from the chip, the ? menu, How to use or the agent (startTour), can be skipped with × or Escape,
// and the page stays usable underneath: the dimming does not take clicks.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { STEPS } from "./steps.js";
import { useLang, pick } from "../i18n.js";
import { go } from "../App.jsx";
import { scrollBehavior } from "../hooks.js";
import Icon from "../components/Icon.jsx";

const SEEN = "sc.tour.seen";
const seen = () => { try { return !!localStorage.getItem(SEEN); } catch { return true; } };
const here = () => location.hash.replace(/^#\/?/, "");
// at: the step to open on (0, the welcome card; the dock's chip opens the first real step, the player already said yes)
export const startTour = (at = 0) => dispatchEvent(new CustomEvent("sc:tour", { detail: { at: Number.isInteger(at) ? at : 0 } }));
// the offer (the dock's 「60 秒導覽」 chip): shown from the first time the player's home shows until the player takes the
// tour or dismisses it; never in recorded sessions (an automated run sets sc.tour.seen first)
let offer = false;
const offerSubs = new Set();
const setOffer = (v) => { offer = v; offerSubs.forEach((f) => f()); };
const markSeen = () => { try { localStorage.setItem(SEEN, "1"); } catch { /* private mode: the offer still leaves for this visit */ } setOffer(false); };
export const useTourOffer = () => useSyncExternalStore((f) => (offerSubs.add(f), () => offerSubs.delete(f)), () => offer);
export function startTourOnce() { if (!offer && !seen()) setOffer(true); }
export const dismissTourOffer = markSeen;
const phone = () => innerWidth < 640;
const navH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")) || 60;
// a control in something fixed (the nav, the tab bar, the agent dock) is always on screen: scrolling never moves it
const pinned = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true; return false; };
// bring the control into view before it is ringed: on a phone low in the screen (the card then sits at the top) and clear
// of the tab bar and the dock; on a laptop a little above the middle. A tall control starts just under the nav.
function bringIntoView(el) {
  if (!el?.isConnected || pinned(el)) return;
  const r = el.getBoundingClientRect(), nav = navH(), low = phone() ? innerHeight - 150 : innerHeight - 16;
  if (r.top >= nav + 8 && r.bottom <= low) return;
  const tall = r.height > innerHeight * 0.45, at = phone() ? 0.62 : 0.42;
  const top = tall ? r.top + scrollY - nav - 8 : r.top + scrollY - (innerHeight * at - r.height / 2);
  scrollTo({ top: Math.max(0, top), behavior: scrollBehavior() });
}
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
    const on = (e) => { from.current = here(); back.current = document.activeElement; setOffer(false); setI(Math.max(0, Math.min(STEPS.length - 1, e.detail?.at ?? 0))); };
    addEventListener("sc:tour", on);
    return () => removeEventListener("sc:tour", on);
  }, []);

  const close = (to = from.current) => {
    markSeen(); setI(null); setRect(null);
    if (to != null && here() !== to) go(to);
    setTimeout(() => (document.querySelector("[data-tour='help']") || back.current)?.focus?.(), 50);
  };

  // open the step's page, wait for its control to render, bring it into view, then follow it as the page moves. The
  // ring is measured again only when something can have moved it (a scroll, a resize, the page's layout changing), not
  // on every frame; a control still off screen is not ringed.
  useEffect(() => {
    if (!step) return;
    if (step.route != null && here() !== step.route) go(step.route);
    let alive = true, el = null, timer, raf = 0, prev = "", ro = null;
    const later = [];
    const t0 = performance.now();
    const measure = () => {
      raf = 0;
      if (!alive) return;
      const r = el?.isConnected ? el.getBoundingClientRect() : null;
      const k = r ? `${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0}` : "";
      if (k === prev) return;
      prev = k;
      const seen = r && r.width && r.bottom > 0 && r.top < innerHeight;
      const x = Math.max(r?.left ?? 0, 4), y = Math.max(r?.top ?? 0, 2);
      setRect(seen ? { x, y, w: Math.min(r.right, innerWidth - 4) - x, h: Math.min(r.bottom, innerHeight - 2) - y } : null);
    };
    const soon = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const find = () => {
      if (!alive) return;
      el = step.target ? step.target.split(",").flatMap((q) => [...document.querySelectorAll(q)]).find((e) => e.getClientRects().length) : null; // first selector wins
      if (!el && step.target && performance.now() - t0 < 4000) { timer = setTimeout(find, 100); return; }
      bringIntoView(el);
      // a page still loading (charts, the coach's analysis) can push the control off screen again: look twice more
      later.push(setTimeout(() => bringIntoView(el), 700), setTimeout(() => bringIntoView(el), 1800));
      if (el && typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(soon); ro.observe(el); ro.observe(document.body); }
      soon();
    };
    addEventListener("scroll", soon, { passive: true, capture: true }); addEventListener("resize", soon);
    setRect(null); find();
    head.current?.focus({ preventScroll: true });
    return () => {
      alive = false; clearTimeout(timer); later.forEach(clearTimeout); cancelAnimationFrame(raf); ro?.disconnect();
      removeEventListener("scroll", soon, { capture: true }); removeEventListener("resize", soon);
    };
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
  // on a phone the card is a sheet at the bottom; when the control is in the lower half it moves to the top instead
  const atTop = phone() && rect && rect.y + rect.h / 2 > innerHeight / 2;
  const cardStyle = pos ? { left: pos.left, top: pos.top } : atTop ? { top: `calc(${navH()}px + 8px)`, bottom: "auto" } : undefined;
  return (
    <div className="tour" lang={l}>
      <div className={`tour-dim ${rect ? "ring" : ""}`} aria-hidden="true"
        style={rect ? { left: rect.x - pad, top: rect.y - pad, width: rect.w + 2 * pad, height: rect.h + 2 * pad } : undefined} />
      <section ref={card} className={`tour-card ${i === 0 ? "welcome" : ""}`} role="dialog" aria-modal="false" aria-labelledby="tour-h" aria-describedby="tour-b"
        style={cardStyle}>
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
