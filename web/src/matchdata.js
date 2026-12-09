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
// the match this page load shows ("" for the sample)
export const currentMatch = () => shown;

// A match whose files are not there (a mistyped or expired ?m= link): forget it on this device, so the next visit
// opens the sample instead of waiting for files that never come. The page that found out shows the error.
export function forgetMatch() {
  if (!browser || !shown) return;
  try { if (localStorage.getItem(KEY) === shown) localStorage.setItem(KEY, ""); } catch { /* storage unavailable */ }
}
// fetch one of the match's JSON files: a failed request (404 for a match that does not exist) is an error with its
// status, never a half-read file; a 404 also forgets the saved match
export function fetchJson(f) {
  return fetch(dataUrl(f)).then((r) => {
    if (!r.ok) { if (r.status === 404) forgetMatch(); throw Object.assign(new Error(`${f}: ${r.status}`), { status: r.status, match: shown }); }
    return r.json().catch(() => { forgetMatch(); throw Object.assign(new Error(`${f}: not JSON`), { status: 404, match: shown }); });
  });
}

export const dataUrl = (f) => BASE + (shown ? `data/m/${shown}/${f}` : `data/${f}`);
// the 3D rally's video: the sample's own clip, or the analysed rally's clip
export const rallySrc = (rally) => BASE + (shown && rally?.clip ? `media/rallies/${rally.clip}.mp4` : "media/sample_rally.mp4");
