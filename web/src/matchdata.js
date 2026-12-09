// Which analysed match the app shows: the sample (data/*.json) or a match the perception worker analysed
// (data/m/<id>/*.json, its rally clips in media/rallies/). Picked with ?m=<id> on any route (the demo gallery, the
// end of an upload) and remembered on this device; ?m=sample goes back to the sample. Switching reloads the page,
// so every cached load (sample, matches, poses) starts from the new match. Safe to import in Node (the gateway's
// facts.js imports analytics.js): there it is always the sample.
// The matches the site ships are files of the site. A player's own upload (u-YYYYMMDD-<hex>) is not: the gateway
// serves its files to its owner only (agent/src/perception.js, /api/perception/<id>/f/<path>), so siteUrl() turns
// a path in the web app into that address for an upload, and into the site's own for everything else.
const KEY = "shuttlecoach.match";
const browser = typeof window !== "undefined" && typeof location !== "undefined";
const BASE = import.meta.env?.BASE_URL ?? "/";
// the gateway, as agent.js has it (not imported from there: agent.js is for the browser only)
const GATEWAY = (import.meta.env?.VITE_AGENT_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
export const isUploadId = (m) => /^u-\d{8}-[0-9a-f]{6,32}$/.test(String(m ?? ""));
// a path in the web app ("data/m/<id>/matches.json", "media/rallies/<clip>.mp4", "data/highlights/<id>.json",
// "media/highlights/<id>/<file>") -> its URL: the gateway for an uploaded match's files, the site for the rest
export function siteUrl(rel) {
  const r = String(rel ?? "").replace(/^\//, "");
  const up = /^(?:data\/m\/|media\/rallies\/|data\/highlights\/|media\/highlights\/)(u-\d{8}-[0-9a-f]{6,32})(?=[/._])/.exec(r);
  return up ? `${GATEWAY}/api/perception/${up[1]}/f/${r}` : BASE + r;
}
// one of a match's files ("sample" or "" for the sample) and a rally clip by its file name (rally.clip in matches.json)
export const matchFileUrl = (m, f) => siteUrl(!m || m === "sample" ? `data/${f}` : `data/m/${m}/${f}`);
export const clipUrl = (clip) => siteUrl(`media/rallies/${clip}`);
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

export const dataUrl = (f) => matchFileUrl(shown, f);
// the 3D rally's video: the sample's own clip, or the analysed rally's clip
export const rallySrc = (rally) => (shown && rally?.clip ? clipUrl(`${rally.clip}.mp4`) : BASE + "media/sample_rally.mp4");
