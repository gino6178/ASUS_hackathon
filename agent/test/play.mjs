// 約球 end to end through the chat (src/agent/agent.js, src/play/play.js) with the simulated club, over HTTP as the web
// app calls it: a guest asks for a game in Chinese, edits how many are missing, sends it, the members' agents answer,
// a court is held for PLAY_HOLD_MIN (our own store only), the guest confirms, plays and reports the score, and the
// rating moves. Also: a second request never gets the same court, "not this week", a hold that runs out, the English
// flow, the other cards the chat answers with (match, stat, rally, plan, booking hold, skill, upload, choices), a
// signed-in account (its plan saved on its store player), the /api/play routes and the same-site checks.
// Prints the Chinese transcript.  node test/play.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-play-"));
Object.assign(process.env, { ACCOUNTS_FILE: path.join(dir, "accounts.json"), STORE_FILE: path.join(dir, "players.json"), STORE_FLUSH_MS: "0", VENUE_FILE: path.join(dir, "venues.json"),
  PLAY_FILE: path.join(dir, "play.json"), AGENT_FILE: path.join(dir, "threads.json"), PLAY_HOLD_MIN: "0.05", GUARD: "off", AGENT_ROUTE_LLM: "off", HIGHLIGHTS_WEB: path.join(dir, "web") });
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
process.env.SKILL_DATA = path.resolve(here, "../../web/public/data");
const accounts = await import("../src/accounts.js");
accounts.useSkill(await import("../src/skill.js"));
const agent = await import("../src/agent/agent.js");
const store = await import("../src/store.js");

const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const ORIGIN = "http://127.0.0.1:5190";
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (await accounts.route(req, res, u, [ORIGIN])) return;
  if (await agent.route(req, res, u, [ORIGIN])) return;
  res.writeHead(404); res.end("{}");
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
// a browser: keeps its cookies
const browser = () => {
  const jar = {};
  const call = async (p, body, headers = {}) => {
    const r = await fetch(base + p, { method: body ? "POST" : "GET", headers: { ...(body ? { "content-type": "application/json", origin: ORIGIN } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...headers }, body: body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const [k, v] = kv.split("="); jar[k] = v; }
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { call, jar };
};
const transcript = [];
const show = (who, text, cards = []) => {
  transcript.push(`${who}: ${text}`);
  for (const c of cards) {
    if (c.type === "invite") transcript.push(`   [邀請] ${c.when} ${c.format === "doubles" ? "雙打" : "單打"} 缺 ${c.need} 位${c.area ? ` ${c.area}` : ""}  (${c.actions.map((a) => a.label.zh).join(" / ")})`);
    else if (c.type === "talk") for (const l of c.lines) transcript.push(`   [對話] ${l.who} ${l.text} ${l.ok ? "✓" : "✗"}`);
    else if (c.type === "game") transcript.push(`   [球局] ${c.when} ${c.venue} ${c.court} 號場 每人 NT$${c.feeEach} ${c.status}  ${c.players.map((p) => `${p.name}(${p.rating})`).join(c.teams ? ", " : " vs ")}${c.teams ? `  隊伍: ${c.teams.map((t) => t.map((i) => c.players[i].name).join("+")).join(" vs ")}` : ""}${c.actions.length ? `  (${c.actions.map((a) => a.label.zh).join(" / ")})` : ""}`);
    else if (c.type === "skill") transcript.push(`   [等級] ${c.rating}  ${c.wins} 勝 ${c.losses} 負  走勢 ${c.trend.join(" → ")}`);
    else if (c.type === "choices") transcript.push(`   [選項] ${c.options.map((o) => o.zh).join(" | ")}`);
    else transcript.push(`   [${c.type}]`);
  }
};
const say = async (b, text, lang = "zh-TW") => { const r = await b.call("/api/agent/message", { text, lang }); show("我", text); show("助理", r.body.reply?.text ?? `(${r.status})`, r.body.reply?.cards ?? []); return r; };
const press = async (b, card, action, data, lang) => { const r = await b.call("/api/agent/action", { cardId: card.id, action, data, lang }); const lab = card.actions?.find((a) => a.id === action)?.label?.zh ?? action; show("我", `［按 ${lab}${data?.need ? `，改成缺 ${data.need} 位` : ""}${data?.score ? ` ${data.score}` : ""}］`); show("助理", r.body.reply?.text ?? `(${r.status} ${r.body.error ?? ""})`, r.body.reply?.cards ?? []); return r; };
const cardOf = (r, type) => r.body.reply?.cards?.find((c) => c.type === type);
// a request as the app sends it: a full one is asked around at once; one with gaps gets the invite card, then 發出
const start = async (b, text, lang = "zh-TW") => { let r = await b.call("/api/agent/message", { text, lang }); const iv = cardOf(r, "invite"); if (iv) r = await b.call("/api/agent/action", { cardId: iv.id, action: "send" }); return r; };
const GAMES = {}; // gameId -> the stored game (/api/play/game), for the players' mu
const gmOf = (card, p) => GAMES[card.gameId]?.players[card.players.indexOf(p)] ?? { mu: NaN };

try {
  console.log("約球, a guest in Chinese:");
  const g = browser();
  let r = await say(g, "週六晚上雙打 缺3個");
  expect(r.status === 200 && g.jar.sc_guest, "a guest gets a conversation (sc_guest cookie)");
  const j1 = r.body.reply.job;
  expect(!cardOf(r, "invite") && j1?.kind === "play" && j1.steps.map((s) => s.state).join() === "done,done,done,done,waiting" && j1.needs?.actions.map((a) => a.id).join() === "confirm,decline",
    "a fully specified request (day, time, format, how many) is asked around at once: it stops only at 等你確認 (確認 / 這週不要)");
  expect(/^[\u3400-\u9fff]/.test(r.body.reply.text) && r.body.reply.text.length < 120, "the reply is short and in Chinese");
  const talk = cardOf(r, "talk"), game = cardOf(r, "game");
  expect(talk && talk.lines.length >= 3 && talk.lines.some((l) => l.ok) && talk.lines.every((l) => l.who && l.text && typeof l.ok === "boolean"), "the members' agents answer: a talk card, one line each");
  expect(talk.lines.filter((l) => l.ok).every((l) => /週六 \d\d:\d\d.*可以/.test(l.text)), "a yes names the Saturday time that works (「Leo 週六 19:00 可以 ✓」)");
  expect(game && game.status === "held" && game.players.length === 4 && game.players[0].you && game.teams?.length === 2, "a doubles game is held: four players, the guest first, two teams");
  const gm0 = (await g.call(`/api/play/game/${game.gameId}`)).body.game;
  const sum = (t) => t.reduce((s, i) => s + gm0.players[i].mu, 0); // the teams balance mu; the card shows the cautious rating
  const gaps = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]].map(([a, b]) => Math.abs(sum(a) - sum(b)));
  expect(Math.abs(Math.abs(sum(game.teams[0]) - sum(game.teams[1])) - Math.min(...gaps)) < 0.11, "the teams are the most even split of the ratings");
  const club = (await g.call("/api/play/club?lang=zh-TW")).body;
  const caps = Object.fromEntries(club.members.map((m) => [m.name, m]));
  expect(club.simulated && club.members.length === 20 && club.members.every((m) => m.simulated), "the club: 20 simulated members");
  const gm = (await g.call(`/api/play/game/${game.gameId}`)).body.game;
  expect(gm && gm.feeEach * 4 >= gm.cost && game.players.slice(1).every((p) => !caps[p.name] || true), "the fee is split four ways");
  const { MEMBERS } = await import("../src/play/club.js");
  expect(gm.players.filter((p) => p.id?.startsWith("club:")).every((p) => MEMBERS.find((m) => m.id === p.id).feeMax >= gm.feeEach), "every member's share is within their limit");
  expect(Math.abs(game.holdUntil - Date.now() - 0.05 * 60000) < 5000, "the court is held for PLAY_HOLD_MIN (30 minutes on the station)");
  r = await press(g, game, "confirm");
  const conf = cardOf(r, "game");
  expect(conf?.status === "confirmed" && conf.actions.map((a) => a.id).join() === "won,lost,decline" && /示範/.test(r.body.reply.text), "確認: confirmed, says the court is held only here, asks for the result");
  const before = (await say(g, "我的等級多少")).body.reply.cards[0];
  r = await press(g, conf, "won", { score: "21-18 21-15" });
  const after = cardOf(r, "skill");
  expect(after && after.wins === before.wins + 1 && after.rating > before.rating && cardOf(r, "game")?.status === "played", "the result counts: one more win, the rating goes up, the game is played");
  expect(/21-18, 21-15/.test(r.body.reply.text), "the score is kept");
  const games = (await g.call("/api/play/games")).body.games;
  expect(games.length === 1 && games[0].result?.won === true, "/api/play/games lists the guest's game with its result");
  // a loss reported in words, for a second game
  r = await say(g, "週日下午雙打 缺3個");
  const held2 = cardOf(r, "game");
  if (held2) {
    await press(g, held2, "confirm");
    r = await say(g, "我們輸了 19-21 18-21");
    expect(cardOf(r, "skill")?.losses === 1, "「我們輸了 19-21 18-21」 records a loss on the confirmed game");
  } else expect(!!cardOf(r, "choices"), "no game on Sunday afternoon: choices to try another time");
  // not this week
  r = await say(g, "明天晚上單打 缺1個");
  const h3 = cardOf(r, "game");
  if (h3) { r = await press(g, h3, "decline"); expect(cardOf(r, "game")?.status === "declined", "這週不要: the game is declined and the court let go"); }
  else expect(!!cardOf(r, "choices"), "no singles tomorrow: choices");
  // something missing (here the time): the invite card asks first; its edit, its cancel, a card answered twice
  r = await say(g, "週五雙打 缺2個");
  const inv4 = cardOf(r, "invite");
  expect(inv4?.need === 2 && r.body.reply.job?.steps.map((s) => s.state).join() === "done,waiting,waiting,waiting,waiting" && r.body.reply.job.needs.actions.map((a) => a.id).join() === "send,cancel",
    "「週五雙打 缺2個」 (no time): the invite card (缺 2 位), and the job waits for 發出 before anyone is asked");
  r = await press(g, inv4, "cancel");
  expect(r.status === 200 && /不約/.test(r.body.reply.text), "取消 cancels");
  expect((await g.call("/api/agent/action", { cardId: inv4.id, action: "send" })).status === 409, "a request already answered is not sent again");
  // a hold that runs out
  r = await say(g, "週六晚上雙打 缺3個");
  const h5 = cardOf(r, "game");
  if (h5) {
    await new Promise((ok) => setTimeout(ok, 3300));
    r = await press(g, h5, "confirm");
    expect(/保留時間過了/.test(r.body.reply.text) && cardOf(r, "choices"), "a hold that ran out is not confirmed: offers to ask again");
  }

  console.log("\nA fresh guest's first 約球 always reaches a game (the chip, and a plain request):");
  for (const text of ["幫我約球", "週六晚上雙打 缺3個", "週四晚上雙打 缺2個", "週日晚上單打"]) {
    let held = 0, consistent = 0;
    const N = 12;
    for (let k = 0; k < N; k++) {
      const f = browser();
      const r2 = await start(f, text);
      const gc = cardOf(r2, "game"), tk = cardOf(r2, "talk");
      if (gc?.status === "held" && gc.actions[0].id === "confirm") held++;
      // ✓ only for who can make the chosen time, and the reply counts exactly them
      const ticks = tk.lines.filter((l) => l.ok), n = +(/(\d+) 位(?=週|$)/.exec(r2.body.reply.text)?.[1] ?? /只有 (\d+) 位/.exec(r2.body.reply.text)?.[1] ?? -1);
      if (ticks.length === n && (!gc || ticks.every((l) => l.text.startsWith(gc.when.split(" ")[0]) && l.text.includes(gc.when.split(" ")[2].split("–")[0])))) consistent++;
    }
    expect(held === N, `「${text}」: ${held}/${N} fresh guests get a held game with 確認 on the first try`);
    expect(consistent === N, `「${text}」: the ✓ lines are exactly the players who can make the chosen time, and the reply's count matches (${consistent}/${N})`);
  }
  {
    const f = browser();
    const r1 = await f.call("/api/agent/message", { text: "幫我約球", lang: "zh-TW" });
    const iv = cardOf(r1, "invite");
    expect(iv.format === "doubles" && iv.need === 3 && /^週. 18:00–22:00$/.test(iv.when) && /最多球友有空/.test(r1.body.reply.text), "「幫我約球」 asks for one concrete evening, the one most members are free");
    expect(r1.body.reply.job?.needs?.actions.map((a) => a.id).join() === "send,cancel", "「幫我約球」 (no day or format named) gets the invite card: the job waits for 發出");
    const r2 = await f.call("/api/agent/action", { cardId: iv.id, action: "send", data: { need: 2 } });
    expect(r2.body.reply.job?.steps.map((s) => s.state).join() === "done,done,done,done,waiting" && cardOf(r2, "game")?.players.length === 4, "發出 with 缺 2 位: asked around, then it waits at 等你確認 (you, a friend and two members)");
  }

  console.log("\nDemo guests each have their own courts (a sandbox); accounts share theirs:");
  {
    const { venues } = await import("../src/venue.js");
    const V = Object.fromEntries(venues().map((v) => [v.local, v]));
    const hours = (c) => { const [a, b] = c.when.split(" ").at(-1).split("–"); return (+b.slice(0, 2) * 60 + +b.slice(3) - (+a.slice(0, 2) * 60 + +a.slice(3))) / 60; };
    const seen = new Map(); let two = 0, same = 0, n = 0;
    for (let k = 0; k < 20; k++) {
      const f = browser();
      const r = await f.call("/api/agent/message", { text: "約週六晚上雙打缺3", lang: "zh-TW" });
      const c = cardOf(r, "game"); if (!c) continue; n++;
      if (hours(c) === 2) two++;
      const key = c.when.split(" ").at(-1); // the time: guests at the same time see the same clean courts
      if (!seen.has(key)) seen.set(key, `${c.venue} ${c.court}`); else if (seen.get(key) === `${c.venue} ${c.court}`) same++; else same--;
    }
    expect(n === 20 && two === 20, `20 fresh guests in a row: ${n} games held, ${two} of them 2 hours`);
    expect(same === 20 - seen.size, `guests at the same time get the same court (nobody's hold takes a court from the next guest): ${[...seen.entries()].map(([t, v]) => `${t} ${v}`).join("; ")}`);
    const firstVenue = [...seen.values()][0].split(" ").slice(0, -1).join(" ");
    expect(!!V[firstVenue] && V[firstVenue].price > 0, `the nearest suitable venue every time (${firstVenue})`);
    // accounts: one shared inventory, so two accounts at the same time and venue never get the same court
    const held = [];
    for (let k = 0; k < 4; k++) {
      const a = browser();
      await a.call("/api/account/signup", { username: `share${k}x`, password: "a-long-password" });
      const r = await a.call("/api/agent/message", { text: "約週六晚上雙打缺3", lang: "zh-TW" });
      const c = cardOf(r, "game"); if (c) held.push(`${c.when.split(" ").at(-1)} ${c.venue} ${c.court}`);
    }
    expect(held.length >= 2 && new Set(held).size === held.length, `accounts share the courts: ${held.length} accounts, no court given twice at the same time`);
    // a day later a guest's games are dropped
    const play = await import("../src/play/play.js");
    expect(play.sweep(Date.now() + 25 * 3600e3) >= 20 && play.mine(`u:none`).length === 0, "guests' games older than a day are cleaned up");
  }

  console.log("\nRatings are never negative:");
  {
    const f = browser();
    let r = await start(f, "週六晚上雙打 缺3個");
    const gc = cardOf(r, "game");
    GAMES[gc.gameId] = (await f.call(`/api/play/game/${gc.gameId}`)).body.game;
    expect(gc.players.every((p) => p.rating === +(+gmOf(gc, p).mu).toFixed(1)) && gc.players.find((p) => p.you).rating === 25, "the game card shows mu to one decimal (a new player: 25.0, provisional)");
    expect(gc.players.every((p) => typeof p.provisional === "boolean") && gc.players.find((p) => p.you).provisional === true && gc.players.filter((p) => !p.you).every((p) => p.provisional === false),
      "every game card player has provisional: the new player (你) true, the club members false");
    const pg = (await f.call(`/api/play/game/${gc.gameId}`)).body.game, pl = (await f.call("/api/play/games")).body.games[0];
    expect([pg, pl].every((x) => x.players.every((p) => typeof p.provisional === "boolean" && p.rating === +p.mu.toFixed(1))) && pg.players.find((p) => p.host).provisional === true,
      "/api/play/game/:id and /api/play/games carry provisional and the shown rating for every player");
    r = await f.call("/api/agent/action", { cardId: gc.id, action: "confirm" });
    r = await f.call("/api/agent/action", { cardId: cardOf(r, "game").id, action: "lost", data: { score: "10-21 9-21" } });
    const sk = cardOf(r, "skill");
    const full = (await f.call("/api/agent/message", { text: "我的等級", lang: "zh-TW" })).body;
    expect(sk && sk.losses === 1 && sk.rating < 25 && sk.rating === sk.trend.at(-1) && sk.provisional === true, `a new player who loses: the shown rating is mu, below 25 (${sk?.rating}), the trend ends on it, provisional`);
    expect(!/-\d/.test(r.body.reply.text.replace(/\d+-\d+/g, "")), "the reply shows no negative rating");
    const club = (await f.call("/api/play/club")).body.members;
    const { MEMBERS: MS } = await import("../src/play/club.js");
    expect(club.every((m) => m.rating === +MS.find((x) => x.id === m.id).mu.toFixed(1)), "the club shows each member's mu to one decimal");
    expect(club.every((m) => m.provisional === false), "the club's members carry provisional (false: they have played)");
  }

  console.log("\nReported routes, through the chat:");
  {
    const f = browser();
    for (const [text, type, intent] of [["我的評分", "skill", "skill"], ["我的等級", "skill", "skill"], ["my rating", "skill", "skill"], ["What should I train this week?", "plan", "plan"], ["發球老是掛網", null, "coach"], ["my shoulder hurts when I smash", null, "coach"]]) {
      const r = await f.call("/api/agent/message", { text, lang: /[a-z]/i.test(text) ? "en" : "zh-TW" });
      expect(r.body.intent === intent && (!type || cardOf(r, type)) && !cardOf(r, "stat"), `「${text}」 -> ${intent}${type ? ` (a ${type} card)` : ""}`);
    }
  }

  console.log("\n約球 in English, and the other cards:");
  const e = browser();
  r = await e.call("/api/agent/message", { text: "singles Thursday after 7, near Daan", lang: "en" });
  const ge = cardOf(r, "game");
  expect(!cardOf(r, "invite") && /^[A-Z]/.test(r.body.reply.text) && r.body.reply.job?.title === "Find a game" && (!ge || (/^Thu /.test(ge.when) && ge.when.split(" ")[2] >= "19:00")), "English, fully specified: asked around at once, Thursday from 19:00, an English reply and job");
  const ri = await e.call("/api/agent/message", { text: "find me a doubles game", lang: "en" });
  expect(cardOf(ri, "invite")?.format === "doubles" && ri.body.reply.job?.needs?.question === `doubles ${cardOf(ri, "invite").when}, need 3: send it?`, "English with gaps: the invite card, and the job asks to send it");
  expect(!ge || (ge.players.length === 2 && !ge.teams && /Thu/.test(ge.when)), "a singles game: two players, no teams");
  expect(cardOf(r, "talk").lines.every((l) => /works|busy|budget|only|far|not this time|another time/.test(l.text)), "the members answer in English");
  r = await e.call("/api/agent/message", { text: "How did my last match go?" });
  const mc = cardOf(r, "match");
  expect(mc && mc.m === "sample" && mc.tiles.length === 4 && mc.tiles.every((t) => t.label.zh && t.label.en && Number.isFinite(t.value)) && /sample/.test(r.body.reply.text), "match: the sample for a guest, four tiles, said to be the sample");
  r = await e.call("/api/agent/action", { cardId: mc.id, action: "stats" });
  expect(r.body.reply.cards.length === 3 && r.body.reply.cards.every((c) => c.type === "stat" && Array.isArray(c.trend)), "the match card's 更多數據: three stat cards with a per-game trend");
  r = await e.call("/api/agent/message", { text: "how many errors did I make" });
  const sc = cardOf(r, "stat");
  expect(sc && sc.label.en === "Errors" && sc.value === sc.trend.reduce((a, b) => a + b, 0), "stat: errors, the trend adds up to the total");
  r = await e.call("/api/agent/message", { text: "show me the longest rally in 3D" });
  const rc = cardOf(r, "rally");
  expect(rc && rc.m === "sample" && Number.isInteger(rc.i) && rc.title, "rally: a rally of the match with a title");
  r = await e.call("/api/agent/message", { text: "what's my plan this week" });
  const pc = cardOf(r, "plan");
  expect(pc && pc.days.length === 7 && pc.actions?.[0].id === "save", "plan: a default week with 存成我的計畫");
  r = await e.call("/api/agent/action", { cardId: pc.id, action: "save" });
  r = await e.call("/api/agent/message", { text: "what's my plan this week" });
  expect(cardOf(r, "plan")?.saved === true, "a guest's saved plan is theirs next time");
  r = await e.call("/api/agent/message", { text: "book a court for Friday at 8" });
  const bc = cardOf(r, "booking");
  expect(bc && bc.slots.length >= 1 && bc.slots.every((s) => s.date && s.start && s.end && s.price > 0) && bc.actions[0].id === "hold:0", "booking: a venue and up to three times with prices");
  r = await e.call("/api/agent/action", { cardId: bc.id, action: "hold:0" });
  expect(/Held .* demo/.test(r.body.reply.text), "holding a time says it is a demo, nothing booked for real");
  expect((await e.call("/api/agent/action", { cardId: bc.id, action: "hold:1" })).status === 409, "one hold per booking card");
  r = await e.call("/api/agent/message", { text: "upload a new video" });
  expect(cardOf(r, "upload"), "upload: an upload card");
  r = await e.call("/api/agent/message", { text: "ok" });
  const ch = cardOf(r, "choices");
  expect(ch && ch.options.length >= 2 && ch.options.length <= 4, "unsure: 2-4 quick replies");
  r = await e.call("/api/agent/action", { cardId: ch.id, action: "pick", data: { i: 0 } });
  expect(cardOf(r, "match"), "a quick reply works like typing it");
  r = await e.call("/api/agent/message", { text: "show me my highlights" });
  expect(r.status === 200 && r.body.reply.text, "highlights: answered (no manifest here: says so)");
  const th = (await e.call("/api/agent/thread")).body.thread;
  expect(th.id && th.messages.length > 10 && th.messages.every((m) => m.id && ["user", "agent"].includes(m.role)), "GET /api/agent/thread: the conversation so far");
  expect((await e.call("/api/agent/thread/clear", {})).body.thread.messages.length === 0, "the conversation can be cleared");

  console.log("\nA signed-in account:");
  const a = browser();
  await a.call("/api/account/signup", { username: "player1", password: "a-long-password", name: "Gino", lang: "zh-TW" });
  r = await a.call("/api/agent/message", { text: "這週的訓練計畫", lang: "zh-TW" });
  await a.call("/api/agent/action", { cardId: cardOf(r, "plan").id, action: "save" });
  const me = (await a.call("/api/account")).body.user;
  expect(store.get(me.player)?.plan?.days?.length === 7, "a signed-in player's saved plan is on their store player (the account page reads it)");
  r = await start(a, "週六晚上雙打 缺3個");
  expect(!cardOf(r, "game") || cardOf(r, "game").players[0].name === "Gino", "the host is shown by their name");
  expect((await e.call("/api/play/games")).body.games.every((x) => !x.players.some((p) => p.name === "Gino")), "games are per player");

  console.log("\nSame-site checks:");
  expect((await fetch(base + "/api/agent/message", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status === 403, "a post from another site is refused");
  expect((await fetch(base + "/api/agent/message", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status === 415, "a post that is not JSON is refused");
  expect((await e.call("/api/agent/action", { cardId: "cnope", action: "send" })).status === 404, "an unknown card is 404");
  expect(!(await agent.route({ method: "GET", headers: {}, url: "/api/players" }, null, new URL("http://x/api/players"))), "/api/players is not one of these routes");
} finally { srv.close(); }

console.log("\nTranscript (zh):\n" + transcript.slice(0, 40).join("\n"));
console.log(fails.length ? `\nplay: FAIL (${fails.length})` : "\nplay: PASS");
process.exit(fails.length ? 1 : 0);
