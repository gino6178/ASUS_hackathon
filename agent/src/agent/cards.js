// The cards the chat answers with (docs/agent_api.md): every card is { id, type, ... } and its buttons are
// actions: [{ id, label: { zh, en }, style: "primary" | "ghost" }]. A card here is built from data the app already
// has: the player's match file (skill.matchFile), the store player's plan, the venues, the skill rating and the
// highlights manifests. Nothing here calls a model.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as skill from "../skill.js";
import * as venue from "../venue.js";

export const cid = () => "c" + crypto.randomBytes(5).toString("hex");
export const L = (zh, en) => ({ zh, en });
export const act = (id, zh, en, style = "ghost") => ({ id, label: L(zh, en), style });

// ---- the player's match ------------------------------------------------------------------------------------------
// the account's latest match with data by the match's own date (skill.matchDateOf: its date, an upload's day, else the
// year in its event; among equal dates the one claimed later), or the sample match for a guest. skip: how many newer
// ones to pass over (1: 「上上一場」, the match before the last). The order a player claimed matches in is not the order
// they were played: WANG's sample matches are claimed 2025 then 2024, and the 2025 one is the last match.
// side: whose side a guest (or an account with no claimed side) watches from: the sample player they picked
export function lastMatch(matches = [], side = null, skip = 0) {
  const have = matches.map((c, k) => ({ c, k, x: skill.matchFile(c.m)?.[c.i ?? 0] })).filter((o) => o.x?.rallies?.length);
  have.sort((a, b) => String(skill.matchDateOf(b.c.m, b.x) ?? "").localeCompare(String(skill.matchDateOf(a.c.m, a.x) ?? "")) || b.k - a.k);
  const o = have[Math.max(0, skip)];
  if (o) return { m: o.c.m, mi: o.c.i ?? 0, side: o.c.side || side || "A", x: o.x, title: o.c.title, sample: false };
  if (have.length || skip > 0) return null;
  const x = skill.matchFile("sample")?.[0];
  return x ? { m: "sample", mi: 0, side: side || "B", x, title: null, sample: true } : null;
}
// The rally of a match that has a 3D reconstruction: only one rally per match has one (web/public/data/sample.json for
// the sample matches, data/m/<id>/sample.json for the others; its rally.clip names the rally's clip). -> index or null
const threeDCache = new Map();
export function threeD(mm) {
  if (!mm?.x?.rallies?.length) return null;
  const key = mm.m;
  if (!threeDCache.has(key)) {
    let clip = null;
    for (const d of WEB) {
      try { clip = JSON.parse(fs.readFileSync(path.join(d, "data", ...(mm.m === "sample" ? ["sample.json"] : ["m", mm.m, "sample.json"])), "utf8"))?.rally?.clip ?? null; } catch { /* not in this folder */ }
      if (clip) break;
    }
    threeDCache.set(key, clip);
  }
  const clip = threeDCache.get(key);
  if (!clip) return null;
  const k = mm.x.rallies.findIndex((r) => String(r.clip || "").replace(/\.mp4$/, "") === clip);
  return k >= 0 ? k : null;
}
export const has3d = (mm, k) => k != null && threeD(mm) === k;
// the numbers of one side in a match (as web/src/match/analytics.js counts them): per game and in all
export function numbers(x, p) {
  const sets = [...new Set(x.rallies.map((r) => r.set ?? 1))].sort((a, b) => a - b);
  const count = (rs) => {
    const won = rs.filter((r) => r.winner === p), lost = rs.filter((r) => r.winner && r.winner !== p);
    const shots = rs.map((r) => r.shots?.length ?? 0).filter((n) => n > 0);
    return { points: won.length, lost: lost.length, errors: lost.filter((r) => r.reason !== "winner").length, winners: won.filter((r) => r.reason === "winner").length,
      smashes: rs.reduce((s, r) => s + (r.shots || []).filter((h) => h.p === p && /smash/i.test(h.type || "")).length, 0),
      net: lost.filter((r) => r.reason === "net").length, rally: shots.length ? +(shots.reduce((a, b) => a + b, 0) / shots.length).toFixed(1) : 0 };
  };
  return { all: count(x.rallies), sets: sets.map((s) => count(x.rallies.filter((r) => (r.set ?? 1) === s))) };
}
const STAT = {
  points: [L("得分", "Points won"), L("分", "pts")], errors: [L("失誤", "Errors"), L("次", "")], winners: [L("致勝球", "Winners"), L("球", "")],
  smashes: [L("殺球", "Smashes"), L("次", "")], rally: [L("平均每回合", "Shots per rally"), L("拍", "shots")], net: [L("掛網失分", "Lost at the net"), L("分", "pts")],
};
const pick = (l, zh) => (zh ? l.zh : l.en);
const unit = (k, zh) => pick(STAT[k][1], zh);
export function matchCard(mm, zh) {
  const { x, side } = mm, other = side === "A" ? "B" : "A", n = numbers(x, side), result = skill.matchResult(x, side);
  // the score and who won from the player's side (skill.matchResult: the one rule the account's match list uses too)
  const won = result ? result.won : null;
  return { id: cid(), type: "match", m: mm.m, mi: mm.mi, title: mm.title || `${x.names?.[side] ?? side} vs ${x.names?.[other] ?? other}`, date: x.event ?? null,
    score: result ? skill.scoreText(result.games) : null, won, result, side,
    tiles: ["points", "errors", "winners", "rally"].map((k) => ({ label: STAT[k][0], value: n.all[k], unit: unit(k, zh) })),
    actions: [act("why", won ? "我贏在哪？" : "我輸在哪？", won ? "Where did I win it?" : "Where did I lose it?", "primary"), act("rally", "看最長的一球", "Longest rally"), act("stats", "更多數據", "More numbers")] };
}
export function statCard(mm, key, zh) {
  const n = numbers(mm.x, mm.side);
  return { id: cid(), type: "stat", label: STAT[key][0], value: n.all[key], unit: unit(key, zh), trend: n.sets.map((s) => s[key]), m: mm.m };
}
export const STAT_KEYS = Object.keys(STAT);
// a rally: "longest", a 0-based index, or null (the longest)
export function rallyCard(mm, n, zh) {
  const rs = mm.x.rallies;
  let i = typeof n === "number" ? Math.min(n, rs.length - 1) : rs.reduce((b, r, k) => ((r.shots?.length ?? 0) > (rs[b].shots?.length ?? 0) ? k : b), 0);
  const r = rs[i], who = r.winner === mm.side ? (zh ? "你得分" : "you won it") : (zh ? "對手得分" : "they won it");
  return { id: cid(), type: "rally", m: mm.m, mi: mm.mi, i, title: zh ? `第 ${r.set ?? 1} 局 ${r.score?.join?.("-") ?? ""}・${r.shots?.length ?? 0} 拍・${who}` : `Game ${r.set ?? 1} ${r.score?.join?.("-") ?? ""} · ${r.shots?.length ?? 0} shots · ${who}` };
}

// ---- the week's plan ---------------------------------------------------------------------------------------------
const DAYS_ZH = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"], DAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// a plain week for a player with no plan yet (the coaches' round table makes a real one)
export const DEFAULT_PLAN = {
  zh: [["網前步法 20 分", "網前推撲 15 分"], ["休息或伸展 20 分"], ["多球殺球 20 分", "防守接殺 15 分"], ["核心與下肢肌力 30 分"], ["休息"], ["打比賽 90 分"], ["慢跑 30 分", "伸展 15 分"]],
  en: [["Net footwork 20 min", "Net kills 15 min"], ["Rest or stretch 20 min"], ["Smash feeding 20 min", "Smash defence 15 min"], ["Core and leg strength 30 min"], ["Rest"], ["Match play 90 min"], ["Easy run 30 min", "Stretch 15 min"]],
};
// plan: the store player's plan ({ days: [{ d, kind, min, blocks: [[label, min, text]] }] }) or null
export function planCard(plan, zh) {
  if (plan?.days?.length) return { id: cid(), type: "plan", days: plan.days.slice(0, 7).map((d, k) => ({ day: d.d || (zh ? DAYS_ZH : DAYS_EN)[k % 7], items: (d.blocks || []).map((b) => `${b[0]}${b[1] ? ` ${b[1]}${zh ? " 分" : " min"}` : ""}`).filter(Boolean).slice(0, 6) })), saved: true };
  const w = zh ? DEFAULT_PLAN.zh : DEFAULT_PLAN.en;
  return { id: cid(), type: "plan", days: w.map((items, k) => ({ day: (zh ? DAYS_ZH : DAYS_EN)[k], items })), saved: false, actions: [act("save", "存成我的計畫", "Save as my plan", "primary")] };
}
// the default plan as the store keeps one (store.setPlan), so the account page and reminders read it
export const defaultPlan = (zh) => ({ event: "", goals: [], days: (zh ? DEFAULT_PLAN.zh : DEFAULT_PLAN.en).map((items, k) => ({ d: (zh ? DAYS_ZH : DAYS_EN)[k], kind: "", min: 0, blocks: items.map((t) => [t, 0, ""]) })) });

// ---- a court (the booking agent's venues: a hold in our own store, never a booking on a venue's site) --------------
export function bookingCard(req, zh) {
  const { slots } = venue.search({ days: req.days, from: req.from, to: req.to, hours: req.hours || 1, limit: 3 });
  if (!slots.length) return null;
  const best = slots[0];
  const more = venue.nearby({ venue: best.venue, date: best.date, start: best.start, hours: req.hours || 1, limit: 2 });
  const list = [best, ...more].slice(0, 3);
  const dn = (d) => new Date(d + "T12:00").toLocaleDateString(zh ? "zh-TW" : "en", { weekday: "short", month: "numeric", day: "numeric" });
  return { id: cid(), type: "booking", venue: zh ? best.local || best.name : best.name, venueId: best.venue,
    slots: list.map((s) => ({ date: s.date, start: s.start, end: s.end, price: s.cost, court: s.court })),
    actions: list.map((s, k) => act(`hold:${k}`, `保留 ${dn(s.date)} ${s.start}`, `Hold ${dn(s.date)} ${s.start}`, k ? "ghost" : "primary")) };
}

// ---- the rating ---------------------------------------------------------------------------------------------------
export function skillCard(me, matches = []) {
  const s = skill.forAccount(me, matches);
  // the number shown everywhere (skill.display: mu to one decimal), and its trend
  return { id: cid(), type: "skill", rating: s.rating.display, trend: [...s.history].reverse().map((h) => h.display), wins: s.rating.wins, losses: s.rating.losses, provisional: s.rating.provisional };
}

// ---- highlights: only when the match has a manifest ------------------------------------------------------------------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const WEB = (process.env.HIGHLIGHTS_WEB || "web/dist,web/public").split(",").map((d) => path.resolve(ROOT, d.trim()));
export function highlightCard(m) {
  for (const d of WEB) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(d, "data", "highlights", `${m}.json`), "utf8")), h = j.highlights?.[0];
      if (h) return { id: cid(), type: "highlight", m, url: h.effect?.video || h.video || null, poster: h.poster || null };
    } catch { /* no manifest in this folder */ }
  }
  return null;
}
// the first match that has highlights: the player's own first, then the gallery's
export function anyHighlight(ms = []) {
  for (const m of ms) { const c = highlightCard(m); if (c) return c; }
  for (const d of WEB) { try { for (const f of fs.readdirSync(path.join(d, "data", "highlights"))) { const c = f.endsWith(".json") && highlightCard(f.slice(0, -5)); if (c) return c; } } catch { /* none */ } }
  return null;
}
export const uploadCard = () => ({ id: cid(), type: "upload" });
export const coachCard = (coachId) => ({ id: cid(), type: "coach", coachId });
export const choicesCard = (options) => ({ id: cid(), type: "choices", options });
// what the agent can do, as quick replies
export const MENU = [L("我上一場打得怎樣？", "How did my last match go?"), L("週六晚上雙打 缺3個", "Doubles Saturday night, need 3"), L("幫我訂場", "Book me a court"), L("這週的訓練計畫", "My plan this week")];
