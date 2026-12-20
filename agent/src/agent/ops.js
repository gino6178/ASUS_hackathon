// The agent operates the app: what a reply asks the web app to do (`do`), and jobs whose steps the app shows on a task
// card (`job`), after Serve's agent page (github.com/gino6178/serve-meta-hackathon, web/src/pages/Agent.jsx, tasks.js,
// agents/ask.js; MIT, the same author): the agent routes a request, opens the page it needs with its parameters, or
// runs a job step by step and stops to ask when it needs the player (needs: { question, actions }).
//   do:  { type: "go", to: "#/match?m=…&i=…&p=…&tab=points", focus? } | { type: "open", what: "upload" | "live" | "assistant" }
//        | { type: "lang", to: "en" | "zh-TW" } | { type: "filter", page: "me", list, k, to } | { type: "tour" }
//        | { type: "camera", on: true | false } | { type: "player", name } | { type: "memory", text, kind }
//        | { type: "export", what: "shots", format: "csv" | "json" }
//   focus: the id of the section the page scrolls to (the account's "Delete my data" is fg-h): the agent opens it, the
//   player's own tap does it
//   job: { id, kind, title, steps: [{ label, state: "done" | "running" | "waiting" | "failed" | "expired" | "skipped" }], needs?, game?, answer?,
//   demo?, state: "running" | "waiting" | "done" | "failed" | "expired", at, updated }; expired: its offer or hold ran out
//   before the player answered (expire() below), so it no longer needs them
//   answer: a coach job's reply once it is written ({ text, coach, coachName, sources }, see answer() below); demo: true on
//   a 約球 or court job (simulated members, a hold in our own store only)
//   game: the 約球 game or the court slot a play / booking job is about, once there is one (docs/agent_api.md "job.game"):
//   { kind: "game" | "court", id, status, when, date, start, end, venue, court, players: [names], price, per, currency,
//   holdUntil }; kept with both languages ({ zh, en } for when, venue and each player) and picked in view()
import crypto from "node:crypto";

// ---- where things are in the web app (web/src/App.jsx routes, pages/Match.jsx tabs, pages/MyData.jsx lists) ----
export const matchHref = (mm, extra = {}) => "#/match?" + new URLSearchParams({ m: mm.m, i: String(mm.mi ?? 0), p: mm.side || "A", ...extra }).toString();
export const reportHref = (mm, r) => "#/report?" + new URLSearchParams({ m: mm.m, i: String(mm.mi ?? 0), r: String(r) }).toString();
export const listHref = (list, k) => `#/me?list=${encodeURIComponent(list)}${k ? `&k=${encodeURIComponent(k)}` : ""}`;
export const TAB_NAMES = { flow: ["比分走勢", "score flow"], points: ["得失分", "points won & lost"], patterns: ["擊球序列", "shot sequences"], rallies: ["回合", "rallies"],
  reel: ["精華", "highlight reel"], footwork: ["步法", "footwork"], fatigue: ["體能", "fatigue"], compare: ["比較", "compare"] };
export const LIST_NAMES = { won: ["你的致勝球", "your winners"], gift: ["對手失誤", "opponent errors"], error: ["你的失誤", "your own errors"], beaten: ["對手致勝球", "opponent winners"],
  longest: ["最長的回合", "the longest rallies"], load: ["負荷最大的回合", "the hardest rallies"] };
export const K_NAMES = { out: ["出界", "out"], net: ["掛網", "into the net"], "short of the net": ["未過網", "short of the net"], misjudged: ["判斷失誤", "misjudged"],
  Smash: ["殺球", "smash"], "Wrist smash": ["點殺", "wrist smash"], Drop: ["吊球", "drop"], "Net shot": ["網前小球", "net shot"], Rush: ["撲球", "rush"], Push: ["推球", "push"],
  Drive: ["平抽", "drive"], Clear: ["高遠球", "clear"], Lift: ["挑球", "lift"], Block: ["擋網", "block"],
  // the other strokes the match data names (a 「我輸在哪？」 answer can name any of them)
  "Short serve": ["發短球", "short serve"], "Long serve": ["發長球", "long serve"], "Cross-court net": ["網前斜線", "cross-court net shot"], "Rear-court drive": ["後場平抽", "rear-court drive"],
  "Transition drop": ["過渡吊球", "transition drop"], "Defensive lift": ["防守挑球", "defensive lift"], "Defensive drive": ["防守平抽", "defensive drive"] };
// a court zone as facts.js zoneOf names it ("rear backhand") in each language
const ROW_NAMES = { front: ["前場", "front-court"], mid: ["中場", "mid-court"], rear: ["後場", "rear-court"] }, COL_NAMES = { backhand: ["反手", "backhand"], forehand: ["正手", "forehand"], middle: ["中路", "middle"] };
export const zoneName = (z) => { const [r, c] = String(z).split(" "); return [`${ROW_NAMES[r]?.[0] ?? r}${COL_NAMES[c]?.[0] ?? c}`, `${ROW_NAMES[r]?.[1] ?? r} ${COL_NAMES[c]?.[1] ?? c}`]; };

// the pages a reply can open, for its words (web/src/App.jsx routes)
export const PAGE_NAMES = { "#/": ["首頁", "your home"], "#/matches": ["我的比賽", "your matches"], "#/me": ["我的數據", "My data"], "#/new": ["新增比賽", "Add a match"],
  "#/demo": ["範例比賽", "the example matches"], "#/courts": ["球場地圖", "the court map"], "#/messages": ["訊息", "Messages"], "#/memory": ["球員記憶", "the player memory"],
  "#/lab": ["實驗室", "the Lab"], "#/agents": ["代理紀錄", "the agent trace"], "#/account": ["帳號", "your account"], "#/help": ["使用說明", "How to use"], "#/about": ["關於 ShuttleCoach", "About ShuttleCoach"],
  "#/privacy": ["隱私權政策", "the privacy policy"], "#/roundtable": ["圓桌會議", "the round table"], "#/coaches": ["教練團", "the coaches"], "#/chat": ["完整對話", "the whole conversation"],
  "#/scout": ["球探報告", "the scouting report"], "#/live/replay": ["即時重播", "the live replay"], "#/play": ["約球", "your games"], "#/you": ["你的頁面", "your page"],
  "#/coach/fitness": ["體能教練 Ren", "Coach Ren (fitness)"], "#/coach/tactics": ["戰術教練 Lin", "Coach Lin (tactics)"], "#/coach/technique": ["技術教練 Kai", "Coach Kai (technique)"], "#/coach/analyst": ["數據教練 Ada", "Coach Ada (data)"] };
export const MYDATA_NAMES = { move: ["移動與速度", "movement and speed"], load: ["體能負荷", "fitness load"], points: ["你怎麼得分、失分", "how you win and lose points"] };

// a rally of the match: "longest", a 0-based index, or { set, point } (the point-th rally of that game, by the rally
// number the data carries; the nearest one after it when that rally was not filmed) -> index or null
export function rallyIndex(mm, at) {
  const rs = mm.x.rallies;
  if (at && typeof at === "object") {
    const inSet = rs.map((r, i) => ({ r, i })).filter(({ r }) => (r.set ?? 1) === at.set);
    if (!inSet.length) return null;
    const exact = inSet.find(({ r }) => r.rally === at.point) ?? inSet.find(({ r }) => (r.rally ?? 0) >= at.point);
    return exact ? exact.i : null;
  }
  if (typeof at === "number") return Math.min(at, rs.length - 1);
  return rs.reduce((b, r, k) => ((r.shots?.length ?? 0) > (rs[b].shots?.length ?? 0) ? k : b), 0);
}

// ---- jobs: kept on the thread (the last 20), so a job outlives a page change (GET /api/agent/jobs) ----
const L = (zh, en) => ({ zh, en });
export const STEPS = {
  play: [L("解析需求", "Read the request"), L("問球友", "Ask the players"), L("談時間", "Agree a time"), L("保留場地", "Hold a court"), L("等你確認", "Wait for your OK")],
  plan: [L("讀取上一場數據", "Read your last match"), L("圓桌會議", "Coaches' round table"), L("存成本週課表", "Save as this week's plan")],
  result: [L("找到球局", "Find the game"), L("記錄比分", "Record the score"), L("更新等級", "Update your rating")],
  coach: [L("選教練", "Pick the coach"), L("查資料與回答", "Look it up and answer")],
  booking: [L("找空場", "Find a free court"), L("選時段", "Pick a time"), L("保留場地", "Hold the court")],
};
const TITLES = { play: L("約球", "Find a game"), plan: L("排這週課表", "Plan this week"), result: L("輸入比分", "Record a score"), coach: L("問教練", "Ask a coach"), booking: L("找球場", "Find a court") };
export function newJob(t, kind, title = null) {
  const j = { id: "j" + crypto.randomBytes(5).toString("hex"), kind, title: title ?? TITLES[kind], labels: STEPS[kind].map((x) => ({ ...x })), states: STEPS[kind].map(() => "pending"),
    needs: null, state: "running", at: Date.now(), updated: Date.now() };
  t.jobs = [...(t.jobs || []), j].slice(-20);
  return j;
}
// mark steps: set(job, { 0: "done", 1: "running" }); a job is waiting while it needs the player, failed when a step
// failed, done when every step is done
export function set(j, marks, needs) {
  for (const [i, s] of Object.entries(marks)) j.states[+i] = s;
  if (needs !== undefined) j.needs = needs;
  j.state = j.states.includes("failed") ? "failed" : j.needs ? "waiting" : j.states.every((s) => s === "done" || s === "skipped") ? "done" : "running";
  j.updated = Date.now();
  return j;
}
export const label = (j, i, zh, en) => { j.labels[i] = L(zh, en); return j; };
// A job whose offer or hold ran out before the player answered (a court offer left open, a 約球 hold past holdUntil):
// expired, so it no longer asks for attention. The step it waited at is "expired" (with its new label), the steps
// after it "skipped", and its question is gone. Nothing moves it again (set() is not called on an expired job).
export function expire(j, i, zh, en) {
  if (zh) label(j, i, zh, en);
  j.states = j.states.map((s, k) => (k === i ? "expired" : s === "pending" || s === "waiting" || s === "running" ? "skipped" : s));
  j.needs = null; j.state = "expired"; j.expired = Date.now(); j.updated = Date.now();
  return j;
}
// a coach job's answer, kept on the job so the app can show it where the job is shown (the agent bar's dock) without
// opening the chat: job.answer = { text, coach, coachName, sources: [{ id, name, kind, url? }], refused? }. out: what
// coach.reply returned (its sources: one short name per citation chip, coach.sourcesOf)
export function answer(j, out) {
  j.answer = { text: String(out?.text ?? ""), coach: out?.coach ?? null, coachName: out?.coachName ?? null, sources: out?.sources ?? [], ...(out?.refused ? { refused: true } : {}) };
  j.updated = Date.now();
  return j;
}
// 約球 and courts are a demo: the club's members are simulated and a court is held only in our own store
export const DEMO_KINDS = new Set(["play", "booking"]);
// what the app gets, in the player's language
export function view(j, zh) {
  const pick = (x) => (x && typeof x === "object" && "zh" in x ? (zh ? x.zh : x.en) : x);
  return { id: j.id, kind: j.kind, title: pick(j.title), state: j.state, at: j.at, updated: j.updated, ...(DEMO_KINDS.has(j.kind) ? { demo: true } : {}),
    steps: j.labels.map((x, i) => ({ label: pick(x), state: j.states[i] === "pending" ? "waiting" : j.states[i], ...(j.states[i] === "pending" ? { pending: true } : {}) })),
    ...(j.needs ? { needs: { question: pick(j.needs.question), actions: j.needs.actions } } : {}),
    ...(j.answer ? { answer: j.answer } : {}),
    ...(j.game ? { game: { ...j.game, when: pick(j.game.when), venue: pick(j.game.venue), players: (j.game.players || []).map(pick), demo: true } } : {}) };
}
export const findJob = (t, id) => (t.jobs || []).find((j) => j.id === id) ?? null;
export const jobOfCard = (t, cardId) => (t.jobs || []).find((j) => j.cardId === cardId) ?? null;
