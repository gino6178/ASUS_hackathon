import { useEffect, useRef, useState } from "react";

// A muted looping clip. eager: starts at once (a hero, over its poster); otherwise it loads only when scrolled near.
// portrait: { src, poster } cut for tall screens (picked once on load), so a phone never upscales a landscape crop.
// Reduced motion: the poster only. Autoplay refused (iOS Low Power Mode): the poster stays. Leaving the page pauses it.
const BASE = import.meta.env?.BASE_URL ?? "/";
const still = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const tall = () => typeof matchMedia !== "undefined" && matchMedia("(max-aspect-ratio: 3/4)").matches;

export default function Loop({ src: wide, poster: widePoster, portrait, eager = false, className = "" }) {
  const ref = useRef(null), [on, setOn] = useState(eager), [calm] = useState(still), [narrow] = useState(() => !!portrait && tall());
  const src = narrow ? portrait.src : wide, poster = narrow ? portrait.poster : widePoster;
  useEffect(() => {
    const v = ref.current; if (!v || calm) return;
    v.muted = true;
    if (eager) { v.play().catch(() => {}); return () => v.pause(); }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setOn(true); requestAnimationFrame(() => v.play().catch(() => {})); } else v.pause();
    }, { rootMargin: "200px 0px" });
    io.observe(v);
    return () => { io.disconnect(); v.pause(); };
  }, [calm, eager]);
  useEffect(() => { if (on && ref.current) ref.current.play().catch(() => {}); }, [on]);
  if (calm) return <img className={`loop ${className}`} src={BASE + poster} alt="" aria-hidden="true" />;
  return (
    <video ref={ref} className={`loop ${className}`} src={on ? BASE + src : undefined} poster={BASE + poster} muted loop playsInline autoPlay={eager}
      preload={eager ? "auto" : "none"} aria-hidden="true" tabIndex={-1} />
  );
}
