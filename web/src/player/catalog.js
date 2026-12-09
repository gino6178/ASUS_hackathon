// The matches a player can have on their personal pages: the analysed sample matches shipped with the app and the
// player's own uploads (perception job ids, u-YYYYMMDD-xxxxxx). A match is referenced as { m, i, side }: m is the id
// the app opens with ?m= ("sample" is data/matches.json), i the match's index in that file, side the player (A or B).
// Files are fetched here directly, so the personal pages can read several matches without switching the app's
// active match (matchdata.js).
const BASE = import.meta.env?.BASE_URL ?? "/";
// an upload's files come through the gateway with an ownership check (matchdata.js matchFileUrl); the samples stay static
import { matchFileUrl } from "../matchdata.js";

export const SAMPLE_MATCHES = [
  { m: "sample", i: 0, year: 2025, level: "full", thumb: "media/thumbs/match.jpg", sample: true,
    // the demo gallery's stills for single rallies (index into the match's rallies)
    stills: { 92: "media/thumbs/longest.jpg", 1: "media/thumbs/net.jpg", 80: "media/thumbs/smash.jpg" } },
  { m: "sample", i: 1, year: 2024, level: "labels", sample: true },
  { m: "bwf-axelsen-ginting-2021", i: 0, year: 2021, level: "auto", thumb: "media/thumbs/bwf-axelsen-ginting-2021.jpg", sample: true },
  { m: "bwf-yamaguchi-an-2022", i: 0, year: 2022, level: "auto", thumb: "media/thumbs/bwf-yamaguchi-an-2022.jpg", sample: true },
];

// The sample players a guest can try the app as (or an account can start from). WANG Po Wei has two full matches,
// so the trends have something to compare.
export const SAMPLE_PLAYERS = [
  { name: "WANG Po Wei", matches: [{ m: "sample", i: 0, side: "B" }, { m: "sample", i: 1, side: "B" }], athlete: "B",
    note: { en: "Men's singles · 2 matches · 212 rallies", zh: "男子單打 · 2 場比賽 · 212 個回合" }, best: true },
  { name: "JEON Hyeok Jin", matches: [{ m: "sample", i: 0, side: "A" }], athlete: "A",
    note: { en: "Men's singles · 1 match with 3D", zh: "男子單打 · 1 場比賽，含 3D" } },
  { name: "AN Se Young", matches: [{ m: "bwf-yamaguchi-an-2022", i: 0, side: "A" }],
    note: { en: "Women's singles · 1 rally, automatic analysis", zh: "女子單打 · 1 個回合，自動分析" } },
  { name: "Viktor AXELSEN", matches: [{ m: "bwf-axelsen-ginting-2021", i: 0, side: "B" }],
    note: { en: "Men's singles · 1 rally, automatic analysis", zh: "男子單打 · 1 個回合，自動分析" } },
];
export const samplePlayer = (name) => SAMPLE_PLAYERS.find((p) => p.name === name) || null;

export const keyOf = (r) => `${r.m}~${r.i || 0}`;
export const metaOf = (r) => SAMPLE_MATCHES.find((x) => x.m === r.m && x.i === (r.i || 0)) || null;
export const isUpload = (r) => /^u-\d{8}-/.test(r.m);
// an upload's date from its id; a sample match's year
export function dateOf(r) {
  const u = r.m.match(/^u-(\d{4})(\d{2})(\d{2})-/);
  if (u) return `${u[1]}-${u[2]}-${u[3]}`;
  return String(metaOf(r)?.year ?? "");
}

const files = new Map();
const getJson = (url) => {
  if (!files.has(url)) files.set(url, fetch(url).then((r) => { if (!r.ok) throw Object.assign(new Error(`${r.status}`), { status: r.status }); return r.json(); }));
  return files.get(url);
};
export const forget = (m) => { for (const k of [...files.keys()]) if (k.includes(`/m/${m}/`)) files.delete(k); };

// { m: match object, speed: shuttle speeds from the match's shot table (sample.json, first match of a file only) }
export async function loadRef(r) {
  const d = await getJson(matchFileUrl(r.m, "matches.json"));
  const m = d.matches?.[r.i || 0];
  if (!m) throw new Error("no such match");
  let shots = null;
  if (!(r.i || 0)) {
    try { const s = await getJson(matchFileUrl(r.m, "sample.json")); shots = s?.match?.strokes && s.players ? { strokes: s.match.strokes, players: s.players } : null; } catch { /* no shot table */ }
  }
  return { ref: r, m, shots };
}

// the route that opens this match in the analysis pages, on the player's side
export function openHref(r, extra = "") {
  const q = new URLSearchParams({ m: r.m });
  if (r.i) q.set("i", r.i);
  if (r.side) q.set("p", r.side);
  return `match?${q}${extra ? "&" + extra : ""}`;
}
export const rallyHref = (r, rally) => openHref(r, `tab=rallies&rally=${rally}`);
export const thumbOf = (r) => (metaOf(r)?.thumb ? BASE + metaOf(r).thumb : isUpload(r) ? BASE + `media/thumbs/${r.m}.jpg` : null);
export const stillOf = (r, rally) => (metaOf(r)?.stills?.[rally] ? BASE + metaOf(r).stills[rally] : null);
