import { useEffect, useRef } from "react";
import { createCourt } from "../court3d.js";
import { useReducedMotion } from "../hooks.js";
import { tr } from "../lang.js";

// frame: controlled frame index; when `loop` is set the component plays the rally by itself
// range: [f0, f1] loops a single shot with its whole flight drawn as the trail
export default function Court3D({ rally, frame = 0, loop = false, range = null, interactive = false, autoRotate = false, variant = "report", className = "" }) {
  const ref = useRef(null);
  const api = useRef(null);
  const still = useReducedMotion();
  autoRotate = autoRotate && !still; // no idle camera spin when the viewer asked for less motion
  // the latest rally and frame, so a court made again (the motion setting changed) shows them straight away
  const now = useRef({ rally, frame }); now.current = { rally, frame };

  useEffect(() => {
    const court = api.current = createCourt(ref.current, { interactive, autoRotate, frame: variant });
    if (now.current.rally) { court.setRally(now.current.rally); court.setFrame(now.current.frame); }
    return () => { court.dispose(); if (api.current === court) api.current = null; };
  }, [interactive, autoRotate, variant]);

  useEffect(() => { if (rally) { api.current.setRally(rally); api.current.setFrame(frame); } }, [rally]);
  useEffect(() => { if (!loop) api.current?.setFrame(frame); }, [frame, loop]);

  // Playing by itself: one step per animation frame, but only while the court is drawn (on screen, tab visible).
  useEffect(() => {
    const court = api.current;
    if (!loop || !rally || !court) return;
    let raf = 0, start = performance.now();
    const [a, b] = range || [0, rally.n - 1];
    const span = b - a + 1;
    const tick = (t) => {
      raf = 0;
      const total = span + (range ? 30 : 45); // short hold at the end
      const i = Math.floor(((t - start) / 1000) * rally.fps * (range ? 0.6 : 1)) % total;
      court.setFrame(a + Math.min(i, span - 1), range ? span : 70);
      run();
    };
    const run = () => { if (!raf && court.active()) raf = requestAnimationFrame(tick); };
    const off = court.onActive((on) => { if (on) run(); else { cancelAnimationFrame(raf); raf = 0; } });
    run();
    return () => { off(); cancelAnimationFrame(raf); };
  }, [loop, rally, range?.[0], range?.[1], interactive, autoRotate, variant]);

  return <canvas ref={ref} role="img" className={`court3d ${className}`} aria-label={tr("3D court with the reconstructed shuttle flight")} />;
}
