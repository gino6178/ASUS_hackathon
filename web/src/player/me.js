// Who the personal pages are about. Signed in: the account's own list of matches, its week's plan and its court
// bookings, from the station (GET /api/account/home). Not signed in: a guest who picked a sample player, kept in this
// browser (with any videos the guest uploaded from it). Neither: the welcome page asks.
import { useEffect, useSyncExternalStore } from "react";
import { useAccount, call, saveProfile, currentUser } from "../account.js";
import { samplePlayer, keyOf } from "./catalog.js";

const GUEST = "sc.guest", MINE = "sc.mine", WEEK = "sc.week";
const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: this visit only */ } };

let state = { guest: read(GUEST, null), mine: read(MINE, []), week: read(WEEK, null), home: null, homeFor: null, homeErr: null, ghome: null, ghomeFor: null };
const subs = new Set();
const set = (s) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
const useStore = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);

export function refreshHome(uid) {
  return call("/api/account/home").then((j) => set({ home: j, homeFor: uid ?? j.user?.id, homeErr: null }))
    .catch((e) => set({ homeErr: e.message, homeFor: uid ?? null }));
}

// a demo guest's home (agent/src: POST /api/agent/home, docs/agent_api.md "A demo guest's home"): seeded once per guest
// cookie from the system's own output (the rating over the sample matches, the round table's week, two 約球 games);
// the first call has to be after the guest has its cookie (primeThread)
export function refreshGuestHome(lang, seed = true) {
  const sp = samplePlayer(state.guest); if (!sp) return Promise.resolve(null);
  const who = sp.name;
  // with the week this browser saved, so the agent answers from the week the dashboard shows
  const req = seed ? call("/api/agent/home", { player: sp.name, matches: sp.matches.map(({ m, i, side }) => ({ m, i: i || 0, side })), lang, ...(state.week ? { week: state.week } : {}) })
    : call(`/api/agent/home?lang=${encodeURIComponent(lang)}`);
  return req.then((j) => { if (j && j.guest !== false && state.guest === who) set({ ghome: j, ghomeFor: who }); return j; }).catch(() => null);
}

// mode: "loading" | "none" | "guest" | "user"; matches: [{ m, i, side, title, added, source }]
export function useMe() {
  const { user, offline } = useAccount(), s = useStore();
  useEffect(() => { if (user && s.homeFor !== user.id) refreshHome(user.id); }, [user?.id]);
  if (user === undefined) return { mode: "loading" };
  if (user) {
    const home = s.homeFor === user.id ? s.home : null;
    return { mode: "user", user, name: user.name, loading: !home && !s.homeErr, error: s.homeErr, matches: home?.matches ?? [], plan: home?.plan ?? null, bookings: home?.bookings ?? [], skill: home?.skill ?? null };
  }
  const sp = samplePlayer(s.guest);
  if (sp) {
    const matches = [...sp.matches.map((r) => ({ ...r, source: "sample" })), ...s.mine];
    const gh = s.ghomeFor === sp.name ? s.ghome : null;
    // the guest's own saved week (round table on this device) wins over the seeded one
    return { mode: "guest", name: sp.name, sample: sp, matches, plan: s.week ?? gh?.plan ?? null, planPending: !s.week && !!gh?.planPending, skill: gh?.skill ?? null, seeded: !!gh, bookings: [], offline };
  }
  return { mode: "none", offline };
}

// the side a guest plays in the sample matches (sent with chat messages so the gateway reads results from it)
export const guestSide = () => (state.guest ? samplePlayer(state.guest)?.matches?.[0]?.side || "B" : null);
// a week saved for another sample player is not this one's
export function chooseGuest(name) { const other = state.guest && state.guest !== name; set({ guest: name, ...(other ? { week: null } : {}) }); write(GUEST, name); if (other) write(WEEK, null); }
export function leaveGuest() { set({ guest: null, ghome: null, ghomeFor: null }); write(GUEST, null); }

// add matches to the player's list (or set the side of one already there)
export async function claim(list, signedIn) {
  if (signedIn) { const j = await call("/api/account/matches", { matches: list }); set({ home: { ...state.home, matches: j.matches } }); return j.matches; }
  const mine = [...state.mine];
  for (const r of list) {
    const k = keyOf(r), x = mine.find((y) => keyOf(y) === k);
    if (x) { if (r.side) x.side = r.side; if (r.title) x.title = r.title; } else mine.push({ m: r.m, i: r.i || 0, side: r.side ?? null, title: r.title ?? null, source: r.source ?? "upload", added: Date.now() });
  }
  set({ mine }); write(MINE, mine); return mine;
}
export async function unclaim(r, signedIn) {
  if (signedIn) { const j = await call("/api/account/matches/remove", { m: r.m, i: r.i || 0 }); set({ home: { ...state.home, matches: j.matches } }); return; }
  const mine = state.mine.filter((y) => keyOf(y) !== keyOf(r)); set({ mine }); write(MINE, mine);
}

// start an account from a sample player: their matches become the account's, and the coaches use that athlete
export async function adoptSample(name) {
  const sp = samplePlayer(name); if (!sp) return;
  await claim(sp.matches, true);
  if (sp.athlete) await saveProfile({ athlete: sp.athlete }).catch(() => {});
}

// the week the round table agreed
export async function saveWeek(plan, signedIn) {
  if (signedIn) { const j = await call("/api/account/plan", { plan }); set({ home: { ...state.home, plan: j.plan } }); return j.plan; }
  const p = { ...plan, at: Date.now() }; set({ week: p }); write(WEEK, p);
  // the agent reads the guest's week on the station (POST /api/agent/week); the page keeps its own copy either way
  call("/api/agent/week", { plan: p }).catch(() => {});
  return p;
}

// a video just sent to the perception worker: one of the player's matches from now on, on the side they chose on the
// upload page (the worker names the near-side player A)
export const claimUpload = (id, video) => claim([{ m: id, i: 0, side: video?.player === "far" ? "B" : "A", title: video?.name || null, source: "upload" }], !!currentUser()).catch(() => {});
