// Skill ratings with uncertainty: each player has a (mu, sigma), TrueSkill / OpenSkill style (Weng and Lin 2011, the
// Bradley-Terry full-pairing update, plain JS, no package). A team's strength is the sum of its players' mu, its
// uncertainty the sum of their sigma squared, so doubles rate the same way as singles. A new player starts at mu 25,
// sigma 25/3; the ordinal (mu - 3 sigma) is the cautious number to show, and a rating with fewer than 5 games or
// sigma over 6 is provisional.
// The results a rating is computed from, oldest first, every time it is asked for (a few hundred games at most):
//   1. the sample matches the app ships (web/public/data: matches.json and data/m/*/matches.json): finished matches
//      with a winner rate the players in them (the pros), so an opponent from those matches has a real rating
//   2. the account's own matches (accounts.js, /api/account/matches): a claimed match with a side (A or B) and a
//      winner in its data counts for the player as that side. An upload the automatic analysis could not score
//      waits for the player to enter who won (POST /api/account/skill/result with its m and i)
//   3. results the player enters: an opponent (or two, and a partner, for doubles), who won, an optional score
//      and date. They are kept on the player in the store, so "delete my data" deletes them too.
// GET /api/account/skill -> { rating, history, results, waiting }, through accounts.useSkill (server.js).
// The update, its constants and the ordinal are ported from Serve (github.com/gino6178/serve-meta-hackathon,
// agent/src/club/skill.js, MIT, the same author).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.js";
import { MEMBERS } from "./play/club.js";

export const MU = 25, SIGMA = 25 / 3, BETA = 25 / 6, KAPPA = 1e-4, TAU = 25 / 300;
const fresh = () => ({ mu: MU, sigma: SIGMA, games: 0 });
export const ordinal = (r) => r.mu - 3 * r.sigma;
// the cautious number: the ordinal, never below 0 (ordinal; ordinalRaw is the value itself)
export const shown = (r) => Math.max(0, ordinal(r));
// the number a player sees everywhere (display): mu to one decimal, the strength pairing balances on; a rating with
// few games behind it is marked provisional and the app says 「暫定」
export const display = (r) => +r.mu.toFixed(1);

// teams: [[{ mu, sigma }, ...], ...]; ranks: lower is better, equal is a draw -> new [[{ mu, sigma }]]
export function update(teams, ranks, { beta = BETA, kappa = KAPPA, tau = TAU } = {}) {
  const ts = teams.map((t) => t.map((p) => ({ mu: p.mu, sigma: Math.sqrt(p.sigma ** 2 + tau ** 2) })));
  const sum = ts.map((t) => ({ mu: t.reduce((s, p) => s + p.mu, 0), s2: t.reduce((s, p) => s + p.sigma ** 2, 0) }));
  return ts.map((t, i) => {
    let omega = 0, delta = 0;
    for (let q = 0; q < ts.length; q++) {
      if (q === i) continue;
      const c = Math.sqrt(sum[i].s2 + sum[q].s2 + 2 * beta ** 2), p = 1 / (1 + Math.exp((sum[q].mu - sum[i].mu) / c));
      const s = ranks[q] > ranks[i] ? 1 : ranks[q] === ranks[i] ? 0.5 : 0, gamma = Math.sqrt(sum[i].s2) / c;
      omega += (sum[i].s2 / c) * (s - p);
      delta += ((gamma * sum[i].s2) / c ** 2) * p * (1 - p);
    }
    return t.map((p) => { const w = p.sigma ** 2 / sum[i].s2; return { mu: p.mu + w * omega, sigma: Math.sqrt(p.sigma ** 2 * Math.max(1 - w * delta, kappa)) }; });
  });
}
// the chance team a beats team b (lists of { mu, sigma })
export function winChance(a, b, beta = BETA) {
  const m = (t) => t.reduce((s, p) => s + p.mu, 0), v = (t) => t.reduce((s, p) => s + p.sigma ** 2, 0);
  return 1 / (1 + Math.exp((m(b) - m(a)) / Math.sqrt(v(a) + v(b) + 2 * beta ** 2)));
}

// ---- the match files the app ships, and the uploads the perception worker published ----
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = (process.env.SKILL_DATA || [path.resolve(HERE, "../../web/public/data"), path.resolve(HERE, "../../web/dist/data")].join(",")).split(",");
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const MID = /^[a-z0-9-]{1,48}$/;
// the matches of one match id ("sample" is matches.json; anything else data/m/<id>/matches.json)
export function matchFile(m) {
  if (!MID.test(String(m))) return null;
  for (const d of DATA) { const j = readJson(m === "sample" ? path.join(d, "matches.json") : path.join(d, "m", m, "matches.json")); if (j?.matches) return j.matches; }
  return null;
}
// A match's result from its rallies, one rule for the chat's cards, the skill rating and the account's match list:
//   1. a game's score is its last rally's score after the rally: the rally code ("3_21_19": game 3, 21-19) when there
//      is one, else its score. A game no side has legally ended (21 by two, or 30) whose last rally's winner is one
//      point from the end gets that point (inferred: true; annotations sometimes miss a game's final rally);
//      otherwise the game is unfinished (final: false)
//   2. the match: best of three finished games; when that does not settle it, no winner (won: null, final: false)
//   3. from the viewing player's side: games: [[me, opp], ...], won
// matchResult(match, side) -> { games, won, final, inferred? } or null when the match has no scored rally
const ended = (a, b) => ((a >= 21 || b >= 21) && Math.abs(a - b) >= 2) || a === 30 || b === 30;
export function gamesOf(match) {
  const last = {};
  for (const r of match?.rallies || []) {
    const c = /^\d+_(\d+)_(\d+)$/.exec(r.code || "");
    if (r.set && (c || Array.isArray(r.score))) last[r.set] = { s: c ? [+c[1], +c[2]] : [...r.score], winner: r.winner };
  }
  return Object.keys(last).sort((a, b) => a - b).map((k) => {
    let [a, b] = last[k].s, inferred = false;
    if (!ended(a, b)) {
      const w = last[k].winner;
      if (w === "A" && ended(a + 1, b)) { a++; inferred = true; } else if (w === "B" && ended(a, b + 1)) { b++; inferred = true; }
    }
    const final = ended(a, b);
    return { a, b, final, inferred, winner: final ? (a > b ? "A" : "B") : null };
  });
}
export function matchResult(match, side = "A") {
  const gs = gamesOf(match);
  if (!gs.length) return null;
  const nA = gs.filter((g) => g.winner === "A").length, nB = gs.filter((g) => g.winner === "B").length;
  const winner = nA >= 2 && nA > nB ? "A" : nB >= 2 && nB > nA ? "B" : null;
  const me = side === "B" ? "B" : "A";
  return { games: gs.map((g) => (me === "A" ? [g.a, g.b] : [g.b, g.a])), won: winner ? winner === me : null, final: !!winner,
    ...(gs.some((g) => g.inferred) ? { inferred: true } : {}), ...(gs.some((g) => !g.final) ? { unfinished: gs.map((g, i) => (g.final ? null : i + 1)).filter(Boolean) } : {}) };
}
export const scoreText = (games) => games.map(([x, y]) => `${x}-${y}`).join(", ");
// a finished match's result from side A's side: { winner: "A" | "B", score: "21-15, 9-21, 21-15" }, or null when the
// rule above does not settle it (a clip, or an automatic analysis that could not read the score)
export function resultOf(match) {
  const r = matchResult(match, "A");
  return r?.final ? { winner: r.won ? "A" : "B", score: scoreText(r.games) } : null;
}
// the account's matches with their result from the player's side (claimed side; A until they say)
export const withResults = (list = []) => list.map((c) => { const r = matchResult(matchFile(c.m)?.[c.i ?? 0], c.side || "A"); return r ? { ...c, result: r } : c; });
// a score from side B's side: "21-15, 9-21" -> "15-21, 21-9"
const flip = (s) => s.split(", ").map((g) => g.split("-").reverse().join("-")).join(", ");
// generic names from the automatic analysis are not people: each such side is its own unknown opponent
const anonymous = (name) => !name || /^(near|far) player$|^player [ab12]$/i.test(String(name).trim());
const yearOf = (s) => +(String(s).match(/\b(19|20)\d\d\b/)?.[0] ?? 0);

// the sample matches (and the demo clips that have a finished result): every match id found under the data folders
function sampleGames() {
  const out = [], ids = ["sample"];
  for (const d of DATA) { try { for (const m of fs.readdirSync(path.join(d, "m"))) if (MID.test(m) && !m.startsWith("u-") && !ids.includes(m)) ids.push(m); } catch { /* no demos */ } }
  for (const m of ids) (matchFile(m) || []).forEach((x, i) => {
    const r = resultOf(x);
    if (!r || anonymous(x.names?.A) || anonymous(x.names?.B)) return;
    out.push({ source: "sample", m, i, at: Date.UTC(yearOf(x.event) || 2020, 0, 1), event: x.event ?? null, teams: [[x.names.A], [x.names.B]], ranks: r.winner === "A" ? [0, 1] : [1, 0], score: r.score });
  });
  return out;
}
let samples = null; // read once; the files ship with the app
const sampleSet = () => (samples ??= sampleGames());

// ---- one account's rating ----
const ME = "me";
const clean = (s, n = 60) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const nameKey = (s) => `p:${clean(s).toLowerCase()}`;
// the results the player entered, kept on their store player (results[])
export const entered = (playerId) => store.get(playerId)?.results ?? [];
// a guest of the chat (agent/agent.js) keeps its results on its thread: me.results, not on a store player
const resultsOf = (me) => (Array.isArray(me.results) ? me.results : entered(me.player));
// every game that counts for this account, oldest first: { source, at, teams: [[ids]], ranks, score, label... }
// a match's own date: its date field, an upload's day (u-YYYYMMDD-...), else the year in its event's name; or null
export function matchDateOf(m, x) {
  if (/^\d{4}-\d\d-\d\d$/.test(String(x?.date ?? ""))) return x.date;
  const u = /^u-(\d{4})(\d\d)(\d\d)-/.exec(String(m));
  if (u) return `${u[1]}-${u[2]}-${u[3]}`;
  const y = yearOf(x?.event ?? "");
  return y ? String(y) : null;
}
function gamesFor(me, matches = []) {
  const games = [], waiting = [];
  const mine = resultsOf(me);
  for (const c of matches) {
    const file = matchFile(c.m), x = file?.[c.i];
    const note = mine.find((r) => r.m === c.m && r.i === c.i);
    if (!x) continue;
    const side = c.side, other = side === "A" ? "B" : "A";
    if (!side) { waiting.push({ m: c.m, i: c.i, title: c.title ?? x.event ?? null, why: "say which side you played (A or B)" }); continue; }
    const r = resultOf(x), winner = r?.winner ?? (note ? (note.won ? side : other) : null);
    if (!winner) { waiting.push({ m: c.m, i: c.i, title: c.title ?? x.event ?? null, why: "the analysis could not read the score: enter who won" }); continue; }
    const opp = anonymous(x.names?.[other]) ? `anon:${c.m}:${c.i}` : nameKey(x.names[other]);
    // when the match was played: the date the player gave, else the match's own (its date, an upload's day, the
    // event's year); a match with none counts from when it was added
    const md = matchDateOf(c.m, x);
    games.push({ source: c.source === "upload" ? "upload" : "match", m: c.m, i: c.i, at: note?.date ? Date.parse(note.date) : md ? Date.parse(md.length === 4 ? `${md}-01-01` : md) : c.added ?? Date.now(), matchDate: note?.date ?? md, event: x.event ?? null, teams: [[ME], [opp]],
      ranks: winner === side ? [0, 1] : [1, 0], score: (r && side === "B" ? flip(r.score) : r?.score) ?? note?.score ?? null, opponents: [anonymous(x.names?.[other]) ? null : x.names[other]], title: c.title ?? x.event ?? null });
  }
  for (const r of mine.filter((x) => !x.m)) {
    const us = [ME, ...(r.partner ? [nameKey(r.partner)] : [])], them = r.opponents.map(nameKey);
    games.push({ source: "entered", id: r.id, at: r.date ? Date.parse(r.date) : r.at, matchDate: r.date ?? new Date(r.at).toISOString().slice(0, 10), event: null, teams: [us, them], ranks: r.won ? [0, 1] : [1, 0], score: r.score ?? null, opponents: r.opponents, partner: r.partner ?? null });
  }
  return { games: games.sort((a, b) => a.at - b.at), waiting };
}

// { rating: { display (mu to 1 decimal: the number shown), mu, sigma, ordinal (never below 0), ordinalRaw, games, wins, losses, provisional }, history: [...], results, waiting }
export function forAccount(me, matches = []) {
  const table = new Map(), get = (id) => table.get(id) ?? fresh();
  const rate = (g) => {
    const next = update(g.teams.map((t) => t.map(get)), g.ranks);
    g.teams.forEach((t, i) => t.forEach((id, j) => table.set(id, { mu: next[i][j].mu, sigma: next[i][j].sigma, games: get(id).games + 1 })));
  };
  // the pros first: their matches are older than any account's, and give their names a rating to play against
  // (a sample match the player claims a side of is theirs: it is rated once, with the player in it)
  // the demo club's members (play/club.js) have the ratings their profiles give, as opponents and partners
  for (const m of MEMBERS) table.set(nameKey(m.name), { mu: m.mu, sigma: m.sigma, games: 10 });
  for (const g of sampleSet()) if (!matches.some((c) => c.side && c.m === g.m && c.i === g.i)) rate({ ...g, teams: g.teams.map((t) => t.map(nameKey)) });
  const { games, waiting } = gamesFor(me, matches), history = [];
  let wins = 0;
  for (const g of games) {
    const before = get(ME), opp = g.teams[1].map(get);
    const chance = winChance(g.teams[0].map(get), opp);
    rate(g);
    const r = get(ME), won = g.ranks[0] === 0; wins += won;
    history.push({ at: g.at, matchDate: g.matchDate ?? null, event: g.event ?? null, source: g.source, ...(g.m ? { m: g.m, i: g.i } : {}), ...(g.id ? { id: g.id } : {}), title: g.title ?? null, opponents: g.opponents.map((o) => o ?? "unknown opponent"),
      partner: g.partner ?? null, won, score: g.score, chance: +chance.toFixed(2), mu: +r.mu.toFixed(2), sigma: +r.sigma.toFixed(2), display: display(r), displayChange: +(display(r) - display(before)).toFixed(1), ordinal: +shown(r).toFixed(2), ordinalRaw: +ordinal(r).toFixed(2), change: +(shown(r) - shown(before)).toFixed(2) });
  }
  const r = get(ME);
  return { rating: { display: display(r), mu: +r.mu.toFixed(2), sigma: +r.sigma.toFixed(2), ordinal: +shown(r).toFixed(2), ordinalRaw: +ordinal(r).toFixed(2), games: r.games, wins, losses: r.games - wins, provisional: r.games < 5 || r.sigma > 6 },
    history: history.reverse(), results: resultsOf(me), waiting,
    // the pros the sample matches rate, to compare against (highest first)
    reference: [...new Set(sampleSet().flatMap((g) => g.teams.flat()))].map((n) => { const x = get(nameKey(n)); return { name: n, display: display(x), mu: +x.mu.toFixed(2), sigma: +x.sigma.toFixed(2), ordinal: +shown(x).toFixed(2), games: x.games }; }).sort((a, b) => b.ordinal - a.ordinal) };
}

// a result the player enters: { won: true|false, opponent | opponents: [1-2 names], partner?, score?, date?, m?, i? }
// (with m and i: who won a match of theirs the analysis could not score)
const SCORE = /^\s*\d{1,2}\s*[-–:]\s*\d{1,2}(\s*[,;]\s*\d{1,2}\s*[-–:]\s*\d{1,2}){0,2}\s*$/;
export function addResult(me, b, matches = []) {
  if (typeof b?.won !== "boolean") return [400, { error: "Say whether you won (won: true or false)." }];
  const score = b.score == null || b.score === "" ? null : String(b.score);
  if (score && !SCORE.test(score)) return [400, { error: "A score looks like 21-15, 18-21, 21-19." }];
  const date = b.date ? String(b.date).slice(0, 10) : null;
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || Date.parse(date) > Date.now() + 864e5)) return [400, { error: "A date looks like 2026-12-01, and not in the future." }];
  const r = { id: "r" + crypto.randomBytes(5).toString("hex"), won: b.won, score: score?.replace(/\s+/g, "") ?? null, date, at: Date.now() };
  if (b.m != null) {
    const m = String(b.m), i = Number.isInteger(b.i) ? b.i : 0;
    if (!matches.some((c) => c.m === m && c.i === i)) return [404, { error: "That match is not one of yours: add it to your matches first." }];
    Object.assign(r, { m, i });
  } else {
    const opponents = (Array.isArray(b.opponents) ? b.opponents : [b.opponent]).map((x) => clean(x)).filter(Boolean).slice(0, 2);
    if (!opponents.length) return [400, { error: "Name your opponent (or both, for doubles)." }];
    const partner = b.partner ? clean(b.partner) : null;
    if (opponents.length === 2 && !partner) return [400, { error: "For doubles, name your partner too." }];
    Object.assign(r, { opponents, partner, format: partner ? "doubles" : "singles" });
  }
  const keep = (list) => [...list.filter((x) => !(r.m && x.m === r.m && x.i === r.i)), r].slice(-300);
  if (Array.isArray(me.results)) me.results.splice(0, me.results.length, ...keep(me.results)); else store.update(me.player, (p) => { p.results = keep(p.results ?? []); });
  return [201, { result: r }];
}
export function removeResult(me, id) {
  const before = entered(me.player).length;
  store.update(me.player, (p) => { p.results = (p.results ?? []).filter((x) => x.id !== String(id)); });
  return entered(me.player).length < before;
}

// the hook accounts.js calls for /api/account/skill*: [status, body]. matches: the account's claimed matches.
export async function api(me, { method, path: p, body, matches = [] }) {
  if (p === "/api/account/skill" && method === "GET") return [200, forAccount(me, matches)];
  if (p === "/api/account/skill/result" && method === "POST") { const [code, out] = addResult(me, body, matches); return code === 201 ? [201, { ...out, ...forAccount(me, matches) }] : [code, out]; }
  if (p === "/api/account/skill/result/remove" && method === "POST") return removeResult(me, body?.id) ? [200, forAccount(me, matches)] : [404, { error: "No such result." }];
  return [404, { error: "not found" }];
}
// the summary on the home page: the rating and the last five games
export function summary(me, matches = []) { const s = forAccount(me, matches); return { rating: s.rating, recent: s.history.slice(0, 5), waiting: s.waiting.length }; }
