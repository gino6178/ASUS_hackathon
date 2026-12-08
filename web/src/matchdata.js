// Which analysed match the app shows: the sample (data/*.json) or a match the perception worker analysed
// (data/m/<id>/*.json, its rally clips in media/rallies/). Picked with ?m=<id> on any route (the demo gallery, the
// end of an upload) and remembered on this device; ?m=sample goes back to the sample. Switching reloads the page,
// so every cached load (sample, matches, poses) starts from the new match. Safe to import in Node (the gateway's
// facts.js imports analytics.js): there it is always the sample.
const KEY = "shuttlecoach.match";
const browser = typeof window !== "undefined" && typeof location !== "undefined";
const BASE = import.meta.env?.BASE_URL ?? "/";
const param = () => new URLSearchParams(location.hash.split("?")[1] || "").get("m");
const stored = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

export function activeMatch() {
  if (!browser) return "";
  const p = param();
  if (p == null) return stored();
  const id = p === "sample" || !/^[a-z0-9-]{1,48}$/.test(p) ? "" : p;
  try { localStorage.setItem(KEY, id); } catch { /* storage unavailable: the link still works */ }
  return id;
}

const shown = activeMatch();
if (browser) addEventListener("hashchange", () => { if (activeMatch() !== shown) location.reload(); });

export const dataUrl = (f) => BASE + (shown ? `data/m/${shown}/${f}` : `data/${f}`);
// the 3D rally's video: the sample's own clip, or the analysed rally's clip
export const rallySrc = (rally) => BASE + (shown && rally?.clip ? `media/rallies/${rally.clip}.mp4` : "media/sample_rally.mp4");
