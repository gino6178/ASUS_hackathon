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
import * as O from "./ops.js";
import { pointCauses, factSheet } from "../facts.js";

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
    // an upload's files live outside the web folders, private to its uploader (perception.js, PERCEPTION_PRIVATE)
    const dirs = /^u-/.test(mm.m) ? [path.resolve(process.env.PERCEPTION_PRIVATE || path.resolve(ROOT, "perception/private")), ...WEB] : WEB;
    for (const d of dirs) {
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
// a rally: "longest", a 0-based index, or null (the longest). in3d: the card opens the rally's 3D replay (#/report);
// video: the card says it opens the rally's video (a rally with no 3D reconstruction, offered next to the one that has)
export function rallyCard(mm, n, zh, { in3d = false, video = false } = {}) {
  const rs = mm.x.rallies;
  let i = typeof n === "number" ? Math.min(n, rs.length - 1) : rs.reduce((b, r, k) => ((r.shots?.length ?? 0) > (rs[b].shots?.length ?? 0) ? k : b), 0);
  const r = rs[i], who = r.winner === mm.side ? (zh ? "你得分" : "you won it") : (zh ? "對手得分" : "they won it");
  return { id: cid(), type: "rally", m: mm.m, mi: mm.mi, i, title: zh ? `第 ${r.set ?? 1} 局 ${r.score?.join?.("-") ?? ""}・${r.shots?.length ?? 0} 拍・${who}` : `Game ${r.set ?? 1} ${r.score?.join?.("-") ?? ""} · ${r.shots?.length ?? 0} shots · ${who}`,
    ...(in3d ? { in3d: true, to: O.reportHref(mm, i) } : {}), ...(video ? { video: true } : {}) };
}

// ---- 「我輸在哪？」 / "where did I lose it?" (and 「我贏在哪？」): the three biggest causes, counted in code ----------------
// facts.pointCauses counts the points three ways: the court zone, the player's own last stroke, and how the rally ended.
// The answer names the top cause of each, largest first; each has its rallies and a `do` that opens them: how a rally
// ended opens that list on 我的數據 (this match only); a zone or a stroke opens the match's one 3D rally when it is one
// of them, else the match's rally list at the first of them (queue: every one, in order, for the page to play through).
// won: the points won instead (the match card's 「我贏在哪？」 on a match the player won).
const END_LOST = { out: ["自己出界", "out"], net: ["自己掛網", "into the net"], "short of the net": ["沒過網", "short of the net"], misjudged: ["判斷失誤（以為出界卻在界內）", "misjudged (left it and it landed in)"], winner: ["對手的致勝球", "the opponent's winners"] };
const END_WON = { out: ["對手出界", "their shots out"], net: ["對手掛網", "their shots into the net"], "short of the net": ["對手沒過網", "their shots short of the net"], misjudged: ["對手判斷失誤", "their misjudgements"], winner: ["你的致勝球", "your winners"] };
export function whyCard(mm, zh, { won = false } = {}) {
  const c = pointCauses(mm.x, mm.side, { won });
  if (!c.of) return null;
  const k3d = threeD(mm), only = `${mm.m}~${mm.mi ?? 0}`;
  const open = (rallies) => (k3d != null && rallies.includes(k3d) ? { type: "go", to: O.reportHref(mm, k3d) }
    : { type: "go", to: O.matchHref(mm, { tab: "rallies", rally: String(rallies[0]), queue: rallies.join(".") }) });
  const shotName = (k) => O.K_NAMES[k] ?? [k, k.toLowerCase()];
  const label = {
    end: (x) => { const e = (won ? END_WON : END_LOST)[x.key] ?? [x.key, x.key]; return won || x.key === "winner" ? L(`${e[0]} ${x.n} 分`, `${x.n} points: ${e[1]}`) : L(`${e[0]} ${x.n} 分`, `${x.n} points ${e[1]}`); },
    shot: (x) => { const s = shotName(x.key); return won ? L(`你的${s[0]} ${x.n} 分`, `${x.n} points from your ${s[1]}`) : L(`最後一拍是你的${s[0]} ${x.n} 分`, `${x.n} points ended on or right after your ${s[1]}`); },
    zone: (x) => { const z = O.zoneName(x.key); return won ? L(`落在對手的${z[0]} ${x.n} 分`, `${x.n} points in their ${z[1]}`) : L(`丟在你的${z[0]} ${x.n} 分`, `${x.n} points lost in your ${z[1]}`); },
  };
  const doOf = {
    end: (x) => { const list = won ? (x.key === "winner" ? "won" : "gift") : (x.key === "winner" ? "beaten" : "error"), k = x.key === "winner" ? null : x.key;
      return { type: "filter", page: "me", list, k, to: `${O.listHref(list, k)}&only=${encodeURIComponent(only)}` }; },
    shot: (x) => open(x.rallies), zone: (x) => open(x.rallies),
  };
  // the top cause of each kind, largest first (ties: how it ended, then the stroke, then the zone)
  const causes = ["end", "shot", "zone"].filter((d) => c[d].length).map((d) => {
    const x = c[d][0], l = label[d](x);
    return { dim: d, key: x.key, n: x.n, label: zh ? l.zh : l.en, rallies: x.rallies, in3d: k3d != null && x.rallies.includes(k3d), do: doOf[d](x) };
  }).sort((a, b) => b.n - a.n);
  // the next two of each kind, for the card to show under the top ones (counts only)
  const more = Object.fromEntries(["end", "shot", "zone"].map((d) => [d, c[d].slice(1, 3).map((x) => { const l = label[d](x); return { key: x.key, n: x.n, label: zh ? l.zh : l.en }; })]));
  return { id: cid(), type: "why", m: mm.m, mi: mm.mi ?? 0, side: mm.side, won, of: c.of, total: c.total, causes, more };
}
// the reply: one line in the player's language, and the card. null when there are no such points (none lost)
export function whyAnswer(mm, zh, { won = false } = {}) {
  const card = whyCard(mm, zh, { won });
  if (!card) return null;
  const list = card.causes.map((x) => x.label).join(zh ? "、" : "; ");
  const text = won ? (zh ? `這場贏了 ${card.of} 分，最多來自：${list}。點一項就打開那些回合。` : `You won ${card.of} points. Most came from: ${list}. Tap one to open those rallies.`)
    : (zh ? `這場丟了 ${card.of} 分，最多的三個原因：${list}。點一項就打開那些回合。` : `You lost ${card.of} points. The three biggest causes: ${list}. Tap one to open those rallies.`);
  return { text, cards: [card] };
}

// ---- the week's plan ---------------------------------------------------------------------------------------------
const DAYS_ZH = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"], DAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// a plain week for a player with no plan yet (the coaches' round table makes a real one)
export const DEFAULT_PLAN = {
  zh: [["網前步法 20 分", "網前推撲 15 分"], ["休息或伸展 20 分"], ["多球殺球 20 分", "防守接殺 15 分"], ["核心與下肢肌力 30 分"], ["休息"], ["打比賽 90 分"], ["慢跑 30 分", "伸展 15 分"]],
  en: [["Net footwork 20 min", "Net kills 15 min"], ["Rest or stretch 20 min"], ["Smash feeding 20 min", "Smash defence 15 min"], ["Core and leg strength 30 min"], ["Rest"], ["Match play 90 min"], ["Easy run 30 min", "Stretch 15 min"]],
};
const DAYS_EN_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
// a day's kind as the dashboard's 本週課表 names it (web/src/pages/Dash.jsx KIND), and the rule it uses when a day has
// none: blocks make it a court day, else a rest day
const KIND = { court: L("球場", "Court"), gym: L("重訓", "Gym"), rest: L("休息", "Rest"), match: L("比賽", "Match") };
const kindOf = (d) => (KIND[d?.kind] ? d.kind : d?.blocks?.length ? "court" : "rest");
// the four coaches as the app names them (web/src/coaches/personas.js: the name stays Coach Lin in both languages, the
// role is said in the player's language)
const COACH = { tactics: ["戰術", "tactics", "Coach Lin"], technique: ["技術", "technique", "Coach Kai"], fitness: ["體能", "fitness", "Coach Ren"], analyst: ["數據", "data", "Coach Ada"] };
export const coachWho = (id, zh) => { const c = COACH[id]; return c ? (zh ? `${c[0]} ${c[2]}` : `${c[2]} (${c[1]})`) : null; };
const minText = (n, zh) => (n > 0 ? (zh ? `${n} 分` : `${n} min`) : "");
// a plan's day name: its own d ("Mon") read as a weekday, else its place in the week; in the player's language
const dayAt = (d, k) => { const i = DAYS_EN.indexOf(String(d?.d ?? "").slice(0, 3)); return i >= 0 ? i : k % 7; };

// Why the coaches asked for what they asked: one line per goal of the week (its owner's), from the match facts the
// coach agents argue from (facts.js factSheet, cited by id as [F8]), when the plan is about that match (the round
// table's week for a sample player). Another plan gets its goals alone, with no number made up.
// -> [{ coach, who, text, goal, facts: [{ id, text }] }]
// the dashboard's first finding counts every point lost (own errors too: lossSpot); when its zone is not the one the
// opponent's winners went to, the tactics line says both counts are right and what each one counts
const lossNote = (v, zone, zh) => {
  const l = v.loss; if (!l || l.zone === v.zone) return "";
  const lz = O.zoneName(l.zone);
  return zh ? `（首頁說「失分 ${l.lost} 分中，${l.n} 分丟在${lz[0]}區」，那是全部失分、含你自己的失誤；這裡只算對手的致勝球。）`
    : ` (The dashboard's "${l.n} of your ${l.lost} lost points were in the ${l.zone.replace(/ center$/, " middle")}" counts every point lost, your own errors included; this counts only their winners.)`;
};
const normEvent = (e) => String(e ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export function planWhy(plan, zh, side) {
  const goals = (plan?.goals || []).filter((g) => COACH[g?.owner]);
  let s = null;
  try { s = side && plan?.event ? factSheet(side) : null; } catch { /* no sample match on this station */ }
  if (s && normEvent(s.event) !== normEvent(plan.event)) s = null;
  const id = (key) => s?.facts.find((f) => f.key === key);
  const cite = (...keys) => keys.map(id).filter(Boolean).map((f) => ({ id: f.id, text: f.text }));
  const ref = (key) => (id(key) ? ` [${id(key).id}]` : "");
  const v = s?.v;
  const zone = v?.zone ? O.zoneName(v.zone) : null, hard = v?.hard ? O.K_NAMES[v.hard] ?? [v.hard, v.hard.toLowerCase()] : null;
  const LINES = v ? {
    tactics: zone && [cite("zone", "beaten"), (zh ? `${s.oname} 打進你半場的 ${v.beaten} 個致勝球${ref("beaten")}，最多落在你的${zone[0]}區（${v.zoneN} 個${ref("zone")}），所以加強這一區的防守。`
      : `Of the ${v.beaten} winners ${s.oname} hit past you${ref("beaten")}, the most (${v.zoneN}${ref("zone")}) landed in your ${zone[1]}, so we drill defence there.`) + lossNote(v, zone, zh)],
    technique: [cite("net", "errors"), zh ? `你全場 ${v.errAll} 次失誤${ref("errors")}裡有 ${v.net} 次掛網${ref("net")}，所以練過網的安全高度。`
      : `${v.net} of your ${v.errAll} errors${ref("errors")} went into the net${ref("net")}, so we work on clearing the tape with margin.`],
    analyst: hard && [cite("read", "stretch"), zh ? `${s.oname} 的${hard[0]}你最難追到，要 ${v.hardV} m/s${ref("read")}；全場有 ${v.stretched}% 的球被拉開${ref("stretch")}，所以練判斷和第一步。`
      : `${s.oname}'s ${hard[1]} was the hardest to reach, at ${v.hardV} m/s${ref("read")}, and ${v.stretched}% of all shots stretched you${ref("stretch")}, so we train reading it and the first step.`],
    fitness: v.lunges.every((x) => x != null) && [cite("lunges"), zh ? `每回合的前場跨步第 1 局 ${v.lunges[0]} 次、第 3 局 ${v.lunges[1]} 次${ref("lunges")}，腿要撐完整場，所以排一天腿部肌力，其他天恢復。`
      : `Front-court lunges per rally: ${v.lunges[0]} in game 1 and ${v.lunges[1]} in game 3${ref("lunges")}. Your legs carry the whole match, so there is one leg-strength day and recovery around it.`],
  } : {};
  return goals.map((g) => {
    const line = LINES[g.owner];
    const goal = fits(g.text, zh) ? String(g.text ?? "") : "";
    return { coach: g.owner, who: coachWho(g.owner, zh), name: COACH[g.owner][2], goal, text: line ? line[1] : (zh ? `目標：${g.text}。` : goal ? `Goal: ${goal}.` : ""), facts: line ? line[0] : [] };
  });
}
// plan: the week the dashboard shows (an account's store plan, a demo guest's round-table week: { event, goals,
// days: [{ d, kind, min, blocks: [[coach, min, text]] }] }) or null. Each day: its name and kind in the player's
// language (休息 / Rest on a rest day, 比賽 on a match day), its blocks with the coach who asked for them; why: one line
// per goal (planWhy). items: the same blocks as plain lines (cards made before blocks were added read these).
// side: the player's side in the match the week was planned from, for the facts behind each why
// an English answer never quotes Chinese text: while the week in English is still being made (weekplan.js, once per
// player and language), the week shown can be the Chinese one, and its goals and blocks are left out, not mixed in
const fits = (t, zh) => zh || !/[㐀-鿿]/.test(String(t ?? ""));
export function planCard(plan, zh, { side = null } = {}) {
  if (plan?.days?.length) {
    const days = plan.days.slice(0, 7).map((d, k) => {
      const kind = kindOf(d), label = zh ? KIND[kind].zh : KIND[kind].en;
      const blocks = (d.blocks || []).map((b) => {
        const known = !!COACH[b?.[0]], raw = String((known ? b[2] : b[2] || b[0]) ?? "").trim(), text = fits(raw, zh) ? raw : "";
        return { coach: known ? b[0] : null, who: known ? coachWho(b[0], zh) : null, text, min: +b?.[1] || 0 };
      }).filter((b) => b.text || b.who).slice(0, 6);
      const items = blocks.length ? blocks.map((b) => [b.who, b.text, minText(b.min, zh)].filter(Boolean).join(zh ? "・" : " · ")) : [label];
      return { day: (zh ? DAYS_ZH : DAYS_EN)[dayAt(d, k)], dow: dayAt(d, k), kind, label, min: +d.min || blocks.reduce((a, b) => a + b.min, 0), blocks, items };
    });
    return { id: cid(), type: "plan", event: plan.event || null, days, why: planWhy(plan, zh, side), saved: true };
  }
  const w = zh ? DEFAULT_PLAN.zh : DEFAULT_PLAN.en;
  return { id: cid(), type: "plan", days: w.map((items, k) => ({ day: (zh ? DAYS_ZH : DAYS_EN)[k], dow: k, items })), why: [], saved: false, actions: [act("save", "存成我的計畫", "Save as my plan", "primary")] };
}
// The reply to 「我這週該練什麼？為什麼？」 / "what should I train this week and why?": a sentence, never a bare heading.
// The week's shape in one line (the days of each kind), then the first goal's why (its fact ids are on the card).
export function planText(card, zh) {
  if (!card?.saved) return zh ? "你還沒有這週的課表，先給你一個基本的一週。想要依你的比賽排，就說「排這週課表」。" : "You don't have a plan this week yet, so here's a basic week. To plan it from your matches, say \"plan my week\".";
  const of = (kind) => card.days.filter((d) => d.kind === kind).map((d) => (zh ? d.day : DAYS_EN_LONG[d.dow]));
  const list = (xs) => (zh ? xs.join("、") : xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  const court = of("court"), gym = of("gym"), match = of("match"), rest = of("rest");
  const parts = zh ? [court.length && `${list(court)}練球`, gym.length && `${list(gym)}重訓`, match.length && `${list(match)}比賽`, rest.length && (court.length + gym.length + match.length ? "其他天休息或恢復" : "整週休息")]
    : [court.length && `court on ${list(court)}`, gym.length && `gym on ${list(gym)}`, match.length && `a match on ${list(match)}`, rest.length && (court.length + gym.length + match.length ? "rest or recovery the other days" : "rest all week")];
  const week = parts.filter(Boolean).join(zh ? "，" : ", ");
  const top = card.why?.[0], why = top ? String(top.text).replace(/\s*\[F\d+\]/g, "") : "";
  if (zh) return `這週${week}。${top ? `最優先的是${top.who} 的「${top.goal}」：${why}` : ""}`;
  return `This week: ${week}.${top ? ` First priority (${top.name})${fits(top.goal, zh) ? `: ${top.goal}` : ""}. ${why}` : ""}`;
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
  // demo: the hold stays in our own store (a demo guest's in its sandbox); nothing is booked on the venue's site
  return { id: cid(), type: "booking", demo: true, venue: zh ? best.local || best.name : best.name, venueId: best.venue,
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
// sources: one short name per citation chip in the answer ([{ id: "D1", kind, name, url? }], coach.sourcesOf)
export const coachCard = (coachId, sources = []) => ({ id: cid(), type: "coach", coachId, ...(sources?.length ? { sources } : {}) });
export const choicesCard = (options) => ({ id: cid(), type: "choices", options });
// what the agent can do, as quick replies
export const MENU = [L("我上一場打得怎樣？", "How did my last match go?"), L("週六晚上雙打 缺3個", "Doubles Saturday night, need 3"), L("幫我訂場", "Book me a court"), L("這週的訓練計畫", "My plan this week")];
