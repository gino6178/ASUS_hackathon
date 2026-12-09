// The facts sheet: every number a coach agent is allowed to say, computed by the same analytics the web app uses.
// The language model only phrases these; the verifier rejects any figure that is not on this sheet.
import fs from "node:fs";
import path from "node:path";
import { pointStats, footwork, load, patterns, ownError, ownWinner, lossSpot } from "../../web/src/match/analytics.js";
import { zoneOf } from "../../web/src/coaches/analysis.js";

const DATA = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")), "../../web/public/data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const flip = (xy) => (xy[1] < 6.7 ? [6.1 - xy[0], 13.4 - xy[1]] : xy);

let cache = null;
export function factSheet(p = "A") {
  if (cache?.p === p) return cache;
  const m = read("matches.json").matches[0], pose = fs.existsSync(path.join(DATA, "pose.json")) ? read("pose.json") : null;
  const opp = p === "A" ? "B" : "A", name = m.names[p], oname = m.names[opp];
  const ps = pointStats(m, p), fw = footwork(m, p), ld = load(m, p), pt = patterns(m, p);
  const won = m.rallies.filter((r) => r.winner === p).length, lost = m.rallies.length - won;
  const errs = Object.fromEntries(ps.errorReasons), errAll = ps.errorReasons.reduce((a, [, n]) => a + n, 0);
  const beaten = m.rallies.filter((r) => ownWinner(r, opp)).map((r) => r.shots[r.shots.length - 1].land).filter(Boolean).map((l) => zoneOf(flip(l), "near"));
  const zones = Object.entries(beaten.reduce((a, z) => ({ ...a, [z]: (a[z] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const sets = [1, 2, 3].map((s) => m.rallies.filter((r) => r.set === s).pop()).filter(Boolean).map((r) => `${r.score[0]}-${r.score[1]}`);
  const g = (s) => m.rallies.filter((r) => r.set === s);
  const netBySet = [1, 2, 3].map((s) => g(s).filter((r) => ownError(r, p) && r.reason === "net").length);
  const hard = fw.byType[0];
  const knee = pose?.events.filter((e) => e.side === (p === "A" ? "near" : "far")) ?? [];
  const deep = knee.filter((e) => e.flex >= 90);

  // one number per fact where possible, each labelled by what it counts: a small model then cannot attach the
  // total of one fact to the label of another
  const zone = zones[0], right = knee.filter((e) => e.leg === "right").length;
  const F = [
    ["match", `${name} vs ${oname}, ${m.event}; game scores ${sets.join(", ")}`],
    ["points", `${name} won ${won} points and lost ${lost}, out of ${m.rallies.length}`],
    ["errors", `${name}'s own errors in total: ${errAll}`],
    ["errtypes", `${name}'s own errors by type: ${ps.errorReasons.map(([k, n]) => `${k} = ${n}`).join(", ")}`],
    ["net", `${name}'s net errors in the whole match: ${errs.net ?? 0}`],
    ["netgame", `${name}'s net errors by game: game 1 = ${netBySet[0]}, game 2 = ${netBySet[1]}, game 3 = ${netBySet[2]}`],
    ["beaten", `Winners ${oname} hit against ${name}, in total: ${beaten.length}`],
    ["zone", `Zone where most of ${oname}'s winners landed: ${name}'s ${zone?.[0]}, with ${zone?.[1]} winners`],
    ["read", `Hardest ${oname} shot for ${name} to reach: the ${hard.t.toLowerCase()}, needing ${hard.v.toFixed(2)} m/s`],
    ["readpct", `Share of ${oname}'s ${hard.t.toLowerCase()}s where ${name} was stretched (over 3.5 m/s): ${hard.stretched}%`],
    ["stretch", `Share of all shots ${name} needed more than 3.5 m/s to reach: ${fw.stretched}%`],
    ["load", ld.flags[0] ? ld.flags[0].t : `Load per rally stayed within 15% of the opening third`],
    ["lunges", `Front-court lunges per rally: game 1 = ${ld.bySet[0] ? (ld.bySet[0].lunges / ld.bySet[0].n).toFixed(1) : "-"}, game 3 = ${ld.bySet[2] ? (ld.bySet[2].lunges / ld.bySet[2].n).toFixed(1) : "-"}`],
    ["pattern", pt.worst[0] ? `${name} wins only ${pt.worst[0].w}% of rallies that contain ${pt.worst[0].k}` : "No losing pattern stands out"],
    ...(knee.length ? [
      ["kneedeep", `Knee bends past 90 degrees in the replayed rally: ${deep.length}, the deepest ${Math.max(...knee.map((e) => Math.round(e.flex)))} degrees (bends past 90 degrees load the knee most)`],
      ["kneeright", `Loading knee bends on the right leg in the replayed rally: ${right} of ${knee.length}`],
    ] : []),
  ].map(([id, text], i) => ({ id: `F${i + 1}`, key: id, text }));
  const numbers = new Set(F.flatMap((f) => (f.text.match(/\d+(?:\.\d+)?/g) || []).map(Number)));
  // the same numbers unphrased, for a line written in code in either language (the agent's week plan says why each
  // coach asked for their block, citing these facts by id: cards.js planWhy)
  const v = { errAll, net: errs.net ?? 0, beaten: beaten.length, zone: zone?.[0] ?? null, zoneN: zone?.[1] ?? 0, hard: hard?.t ?? null, hardV: hard ? +hard.v.toFixed(2) : null,
    hardPct: hard?.stretched ?? null, stretched: fw.stretched, lunges: [ld.bySet[0], ld.bySet[2]].map((s) => (s ? +(s.lunges / s.n).toFixed(1) : null)),
    // the dashboard's first finding for this match (every point lost, own errors included; lossSpot), so the week's
    // why can say how its own count (the opponent's winners only) differs from it
    loss: (() => { const l = lossSpot({ points: true, m, p }); return l ? { zone: l.zone, n: l.n, lost: l.lost } : null; })() };
  cache = { p, name, oname, event: m.event, facts: F, numbers, v };
  return cache;
}

export const factsText = (sheet) => sheet.facts.map((f) => `[${f.id}] ${f.text}`).join("\n");

// ---- where the points went: 「我輸在哪？」 / "where did I lose it?" ----------------------------------------------------
// The points one side lost (or, won: true, won) in a match, counted three ways, all in code:
//   zone:  where on the player's own half the point was lost: the spot an opponent's winner landed, or the spot the
//          player hit their losing shot from (an error). Named as zoneOf names it from the player's view ("rear backhand").
//          For points won: where the winner landed, or where the opponent hit their error from, on the opponent's half.
//   shot:  the player's own last stroke of the rally: the shot that went out or into the net, or the one the opponent
//          punished with a winner (a short lift smashed back). For points won: the stroke that won it or forced the error.
//   end:   how the rally ended: out, net, short of the net, misjudged, or the opponent's winner (end "winner").
// x: a match file ({ names, rallies }); p: the player's side. -> { side, won, total, of, zone, shot, end } with each a list
// of { key, n, rallies: [0-based indices] }, largest first (ties: the earlier rally first)
export function pointCauses(x, p, { won = false } = {}) {
  const o = p === "A" ? "B" : "A", rs = x?.rallies ?? [];
  const mine = (r) => [...(r.shots || [])].reverse().find((s) => s.p === p) ?? null;
  const theirs = (r) => [...(r.shots || [])].reverse().find((s) => s.p === o) ?? null;
  // a point onto the player's half (near, as factSheet's flip) or onto the opponent's (far)
  const toNear = (xy) => (xy[1] < 6.7 ? [6.1 - xy[0], 13.4 - xy[1]] : xy), toFar = (xy) => (xy[1] >= 6.7 ? [6.1 - xy[0], 13.4 - xy[1]] : xy);
  const picked = rs.map((r, i) => ({ r, i })).filter(({ r }) => (won ? r.winner === p : r.winner === o));
  const group = (key) => {
    const g = new Map();
    for (const { r, i } of picked) { const k = key(r); if (!k) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(i); }
    return [...g].map(([k, list]) => ({ key: k, n: list.length, rallies: list })).sort((a, b) => b.n - a.n || a.rallies[0] - b.rallies[0]);
  };
  const zone = group((r) => {
    const ended = r.reason === "winner";
    if (!won) { const xy = ended ? r.shots?.at(-1)?.land : mine(r)?.pos; return xy ? zoneOf(toNear(xy), "near") : null; }
    const xy = ended ? mine(r)?.land : theirs(r)?.pos; return xy ? zoneOf(toFar(xy), "far") : null;
  });
  const shot = group((r) => mine(r)?.type ?? null);
  const end = group((r) => r.reason || null);
  return { side: p, won, total: rs.length, of: picked.length, zone, shot, end };
}

// ---- players' names: one per player in each language ----------------------------------------------------------------
// The app shows a player's name as the match data writes it (WANG Po Wei) in both languages: the dashboard, the match
// cards and the round table's title. A coach's turn or reply says it the same way; the Chinese and spelling variants a
// model writes instead (王柏崴, Wang Po-Wei) are put back to that one name, so one conversation never mixes the two.
// The club's simulated members are different: each has a name per language (play/club.js nameOf).
const PLAYERS = [
  ["WANG Po Wei", ["王柏崴", "王柏葳", "王博維", "王柏維", "王柏偉", "王博崴", "王伯崴", "Wang Po[- ]?Wei"]],
  ["JEON Hyeok Jin", ["全赫進", "田赫進", "全赫珍", "全爀進", "全赫鎮", "Jeon Hyeok[- ]?Jin"]],
  ["CHOU Tien Chen", ["周天成", "Chou Tien[- ]?Chen"]],
  ["AN Se Young", ["安洗瑩", "An Se[- ]?Young"]],
  ["YAMAGUCHI Akane", ["山口茜", "Akane Yamaguchi"]],
  ["Viktor AXELSEN", ["安賽龍", "安塞龍"]],
  ["Anthony Sinisuka GINTING", ["金廷", "Anthony Ginting"]],
];
// the name a language uses for a player (lang kept for the day the app shows Chinese names: one place to change)
export const nameFor = (name, lang = null) => String(name ?? "");
// a text with every variant of the known players' names written as the canonical name (Latin variants in any case:
// "Wang Po-Wei", "WANG PO WEI"); a Latin name put in for a Chinese one gets a space from the Chinese around it
export function canonNames(text, lang = null) {
  let t = String(text ?? "");
  PLAYERS.forEach(([n, vars], k) => {
    const want = nameFor(n, lang), keep = `\u0002${k}\u0003`;
    t = t.split(want).join(keep);
    for (const v of vars) t = t.replace(/^[A-Za-z]/.test(v) ? new RegExp(`(?<![A-Za-z])${v}(?![A-Za-z])`, "gi") : new RegExp(v, "g"), keep);
    t = t.split(keep).join(want);
    if (/^[A-Za-z]/.test(want)) t = t.split(want).join(`\u0004${want}\u0004`).replace(/([一-鿿])\u0004|\u0004(?=[一-鿿])/g, (m, c) => (c ? `${c} ` : " ")).replace(/\u0004/g, "");
  });
  return t;
}
