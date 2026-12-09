// Whose side the match pages are written from. In order: ?p=A|B in the link (the player's matches, My data and the
// agent's links carry it); the side the player has in their own list of matches (a signed-in player's, or the demo
// guest's sample player's); a demo guest's own side (guestSide) for any other match; A when nobody is known.
// `you` says whether that side is the viewer's own, so the pages can say "you" instead of a name.
import { useMe, guestSide } from "../player/me.js";
import { currentMatch } from "../matchdata.js";

const hashParam = (k) => new URLSearchParams(location.hash.split("?")[1] || "").get(k);

export function sideFrom(me, i = 0) {
  const p = hashParam("p");
  if (p === "A" || p === "B") return { side: p, you: true };
  const id = currentMatch() || "sample";
  const own = me?.matches?.find((r) => r.m === id && (r.i || 0) === i && (r.side === "A" || r.side === "B"));
  if (own) return { side: own.side, you: true };
  const g = guestSide();
  return g ? { side: g, you: false } : { side: "A", you: false };
}

// the match index from the link (?i=), 0 when it is missing; out of range is the page's to report
export const matchIndex = () => Math.max(0, Math.floor(+hashParam("i") || 0));
export const useSide = (i = matchIndex()) => sideFrom(useMe(), i);
export const other = (p) => (p === "A" ? "B" : "A");
// the link to a rally's 3D view (pages/Report.jsx reads m, i, r and p); r is the rally's index in the match
export const reportLink = (i, r, side) => "#/report?" + new URLSearchParams({ m: currentMatch() || "sample", i: String(i), r: String(r), ...(side ? { p: side } : {}) });
