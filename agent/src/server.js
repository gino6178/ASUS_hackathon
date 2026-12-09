// Agent gateway: an HTTP API for the web app (status, coach chat, send plan, players), the Telegram bot, and the
// daily training reminder. Configure in .env (see .env.example).
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

for (const f of [".env"]) if (fs.existsSync(f)) for (const l of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const { reply, learn, COACHES } = await import("./coach.js");
const { health, background, laneStats } = await import("./llm.js");
const jobs = await import("./jobs.js");
const tg = await import("./telegram.js");
const store = await import("./store.js");
const { factSheet } = await import("./facts.js");
const kb = await import("./kb.js");
const rag = await import("./rag.js");
const researcher = await import("./researcher.js");
const evolve = await import("./evolve.js");
const life = await import("./life.js");
const venue = await import("./venue.js");
const booking = await import("./booking.js");
const trace = await import("./trace.js");
const site = await import("./site.js");
const accounts = await import("./accounts.js");
const perception = await import("./perception.js");
site.start(); // the demo venue booking site the booking agent operates
accounts.useBookings((ids) => ids.flatMap((id) => venue.upcoming(id)).map((b) => ({ ...b, venueName: venue.venue(b.venue)?.name ?? null }))); // the home page lists the courts a player holds
// ported from Serve (docs/serve_ports.md): the shield and the safety guards (CPU), Messenger, voice input, the skill rating
const [shield, guard, messenger, voice] = await Promise.all(["./safety/shield.js", "./safety/guard.js", "./channels/messenger.js", "./media/asr.js"].map((m) => import(m)));
accounts.useSkill(await import("./skill.js")); setTimeout(() => guard.prescreen(rag.chunks().map((c) => c.text)).catch(() => {}), 30000).unref(); // documents checked ahead by Prompt Guard

const PORT = +(process.env.PORT || 8787), HOST = process.env.HOST || "127.0.0.1"; // Caddy, on this machine, is the only way in
const ORIGINS = (process.env.ALLOW_ORIGINS || "http://127.0.0.1:5190,http://localhost:5190").split(",");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const json = (res, code, body, origin) => {
  res.writeHead(code, { "content-type": "application/json", ...(ORIGINS.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type" } : {}) });
  res.end(JSON.stringify(body));
};
const bodyOf = (req) => new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > 1e6) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(b || "{}")); } catch { ok({}); } }); });
// the deployed commit, when the deploy wrote agent/VERSION
const VERSION = (() => { try { return fs.readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim().slice(0, 80) || null; } catch { return null; } })();
// routes that change what every player shares: the coaches' playbooks, research, the Telegram plan push and reminders
// (accounts.isAdmin: the station itself, or an account listed in ADMIN_USERS)
const ADMIN_ONLY = new Set(["/api/evolve/run", "/api/evolve/decide", "/api/evolve/retire", "/api/evolve/rollback", "/api/research/run", "/api/notify", "/api/remind"]);
// the caller's thread key, as agent/agent.js keys its threads: its keyOf when it has one (it creates nothing), else
// u:<account id> or guest:<id> from an sc_guest cookie this server signed; null for a caller with neither
let agentMod = null; import("./agent/agent.js").then((m) => { agentMod = m; }, () => {});
const cookieOf = (req, k) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([x]) => x === k)?.[1];
function keyOf(req, me) {
  if (typeof agentMod?.keyOf === "function") { try { return agentMod.keyOf(req) ?? null; } catch { /* fall back to the same rule here */ } }
  if (me) return `u:${me.id}`;
  const c = cookieOf(req, "sc_guest");
  if (typeof shield.guestOf !== "function") return /^[A-Za-z0-9_-]{16,40}$/.test(c || "") ? `guest:${c}` : null; // a shield without signed guests
  let g = null; try { g = shield.guestOf(c); } catch { /* no guest key on this station */ }
  return g?.signed ? `guest:${g.id}` : null; // only a guest cookie this server signed (safety/shield.js)
}
// "delete my data" (accounts.remove) also empties the other stores that keep something under the account. A store
// whose owner has not added its forget function yet is skipped.
accounts.useForget(async (u) => {
  const key = `u:${u.id}`, play = await import("./play/play.js"), agent = await import("./agent/agent.js");
  if (typeof agent.forgetThread === "function") await agent.forgetThread(key); // the chat thread and its cards
  play.forget(key); // the 約球 games it hosted
  const uploads = (u.matches || []).filter((x) => x.source === "upload").map((x) => x.m); // only uploads it made itself
  if (uploads.length && typeof perception.forgetUploads === "function") await perception.forgetUploads(uploads);
  if (typeof perception.forgetOwner === "function") await perception.forgetOwner(key); // and every job recorded as its own
  // feedback is keyed by the caller on the web, by the store player on Telegram and Messenger
  if (typeof evolve.forgetFeedback === "function") await evolve.forgetFeedback([key, u.player, u.telegram, u.messenger].filter(Boolean));
  if (typeof venue.forgetBy === "function") venue.forgetBy([key, u.player, u.telegram, u.messenger].filter(Boolean)); // its court holds
  await trace.forget(key);
});

async function remind(force = false) {
  const now = new Date(), day = now.toISOString().slice(0, 10), out = [];
  const due = store.players().filter((p) => p.plan && (force || (now.getHours() === (p.prefs.reminderHour ?? 7) && p.prefs.lastReminder !== day)));
  await jobs.pool(due, async (p) => {
    try { await tg.send(p.id, tg.todayText(p, now)); store.markReminded(p.id, day); out.push(p.id); } catch (e) { out.push(`${p.id}: ${e.message}`); }
  });
  return out;
}
// the 24-hour coach: a message an hour before each session (with what to eat from the pantry), and an evening
// check-in on training days that have nothing logged yet. force=true (tests, the web button) ignores the clock.
async function lifeTick({ kind = "all", force = false } = {}) {
  const now = new Date(), day = life.ymd(now), out = [];
  // every player is one job in the background pool (at most BG_CONCURRENCY at a time, behind live questions)
  await jobs.pool(store.players(), async (p) => {
    try {
      if (kind === "all" || kind === "presession") {
        const soon = p.events.filter((e) => ["training", "match"].includes(e.kind) && e.start && !e.reminded && (force ? life.at(e) > now : life.at(e) - now > 0 && life.at(e) - now <= 75 * 60000));
        for (const e of soon.slice(0, 1)) {
          store.update(p.id, (q) => { const x = q.events.find((y) => y.id === e.id); if (x) x.reminded = true; });
          await tg.send(p.id, `Coming up: ${life.evText(e)}.${p.plan ? `\n${tg.planText(p.plan, DAYS[life.at(e).getDay()]).split("\n").slice(1).join("\n")}` : ""}`);
          await tg.answerFor(p.id, `My ${e.kind} (${e.title}) starts at ${e.start}. What should I eat before it from the food I have, and when?`, "nutrition");
          out.push(`${p.id}: presession ${e.id}`);
        }
      }
      if (kind === "all" || kind === "checkin") {
        const trainedToday = life.today(p, now).some((e) => ["training", "match"].includes(e.kind)) || p.plan?.days?.find((d) => d.d === DAYS[now.getDay()])?.blocks?.length;
        const logged = p.logs.some((l) => l.date === day);
        if (force || (now.getHours() === (p.prefs.checkinHour ?? 21) && p.prefs.lastCheckin !== day && trainedToday && !logged)) {
          await tg.send(p.id, "How did today's session go? Tell me what you did, roughly how long, and any pain or soreness. I'll log it and your coaches will adjust tomorrow.");
          store.markReminded(p.id, day, "lastCheckin"); out.push(`${p.id}: checkin`);
        }
      }
    } catch (e) { out.push(`${p.id}: ${e.message}`); }
  });
  return out;
}
// nightly: the research agent reads new papers, then the coaches reflect and evolve their playbooks
const busy = { research: false, evolve: false }, done = {};
async function nightly() {
  const now = new Date(), day = now.toISOString().slice(0, 10);
  if (now.getHours() === +(process.env.RESEARCH_HOUR ?? 3) && done.research !== day && !busy.research) {
    done.research = day; busy.research = true; await trace.run("research", { who: "nightly" }, () => researcher.run()).catch(() => {}); busy.research = false;
  }
  if (now.getHours() === +(process.env.EVOLVE_HOUR ?? 4) && done.evolve !== day && !busy.evolve) {
    done.evolve = day; busy.evolve = true; await trace.run("reflection", { who: "nightly" }, () => evolve.run()).catch(() => {}); busy.evolve = false;
  }
}
// the clock: once a minute, in the background lane; a tick still running (thousands of players) is not started twice
const ticking = {};
const once = (name, fn) => { if (ticking[name]) return; ticking[name] = true; background(fn).catch(() => {}).finally(() => { ticking[name] = false; }); };
setInterval(() => { once("remind", () => remind()); once("life", () => lifeTick()); once("booking", () => booking.expire(tg.send)); once("nightly", () => nightly()); }, 60000);

http.createServer(async (req, res) => {
  const o = req.headers.origin, u = new URL(req.url, "http://x");
  if (shield.check(req, res, u)) return; // rate and size limits per client behind Caddy (safety/shield.js)
  // who is asking, for the whole request: trace runs started anywhere inside it are tagged with the key (trace.js)
  const me = accounts.userOf(req), who = { key: keyOf(req, me), admin: accounts.isAdmin(req, me) };
  // an error: the details go to the log (and to an admin); the public gets a generic line
  const failed = (e) => { console.error(`gateway: ${req.method} ${u.pathname}: ${e?.stack || e}`); if (!res.headersSent) json(res, 500, { error: who.admin ? String(e?.message || e) : "internal error" }, o); else res.end(); return true; };
  return trace.asCaller(who, () => handle(req, res, u, o, me, who, failed));
}).listen(PORT, HOST, () => console.log(`agent gateway on http://${HOST}:${PORT} · LLM ${process.env.LLM_URL || "http://127.0.0.1:8000/v1"} · Telegram ${tg.state.enabled ? "on" : "off (no token)"}${VERSION ? ` · ${VERSION}` : ""}`));

async function handle(req, res, u, o, me, who, failed) {
  // sign up, sign in, the account page and "delete my data": /api/account/* (accounts.js)
  if (await accounts.route(req, res, u, ORIGINS).catch(failed)) return;
  if (await import("./agent/agent.js").then((a) => a.route(req, res, u, ORIGINS)).catch(failed)) return; // the chat-first agent and 約球: /api/agent/*, /api/play/* (agent/agent.js)
  if (req.method === "OPTIONS") return json(res, 204, {}, o);
  // the Messenger webhook, voice input (/api/voice/*) and the safety guards' state (/api/safety)
  if (await (async () => (await messenger.route(req, res, u)) || (await voice.route(req, res, u, (c, b) => json(res, c, b, o))) || (await guard.route(req, res, u, (c, b) => json(res, c, b, o))))().catch(failed)) return;
  // match video upload -> perception job queue -> progress (perception.js)
  accounts.watchUpload(req, res, u); // signed in: the upload becomes one of the account's matches
  if (await perception.route(req, res, u, (c, b) => json(res, c, b, o)).catch(failed)) return;
  if (await import("./highlights.js").then((h) => h.route(req, res, u, (c, b) => json(res, c, b, o))).catch(failed)) return; // highlight clips and orbits (highlights.js)
  // the routes below: a POST changes state only from this site (a JSON body from a known or same-host origin, as for
  // the accounts), and the shared ones only for an admin
  if (req.method === "POST") { const no = accounts.sameSite(req, ORIGINS); if (no) return json(res, no[0], no[1], o); }
  if (ADMIN_ONLY.has(u.pathname) && !who.admin) return json(res, 403, { error: "admin only" }, o);
  try {
    if (u.pathname === "/api/status") {
      const h = await health();
      // the public sees what the web app reads (the model up or not, feedback counts, the bot's name, players linked)
      if (!who.admin) return json(res, 200, { admin: false, version: VERSION, llm: { ready: !!h.ready || !h.error, error: h.error ? "unavailable" : null }, feedback: evolve.feedbackStats(),
        telegram: { enabled: tg.state.enabled, bot: tg.state.bot?.username ?? null }, players: store.players().length }, o);
      const s = factSheet("A");
      const pbs = evolve.playbooks();
      return json(res, 200, { admin: true, version: VERSION, llm: h, lanes: laneStats(), jobs: { concurrency: jobs.BG_CONCURRENCY, ...jobs.stats }, store: store.saveStats, kb: kb.stats(), rag: (({ chunks, embedded, reranker }) => ({ chunks, embedded, reranker }))(rag.stats()), busy, feedback: evolve.feedbackStats(),
        playbooks: Object.fromEntries(Object.entries(pbs).map(([c, p]) => [c, { version: p.version, rules: p.rules.length, pending: p.proposals.filter((x) => x.status === "pending").length }])), telegram: { enabled: tg.state.enabled, bot: tg.state.bot?.username ?? null, error: tg.state.error, lastPoll: tg.state.lastPoll },
        players: store.players().length, athlete: s.name, facts: s.facts.length }, o);
    }
    // the players with their memories, plans and messages: the caller's own (the account's web, Telegram and Messenger
    // players), every one for an admin, none without an account
    if (u.pathname === "/api/players") {
      const list = who.admin ? store.players() : me ? [me.player, me.telegram, me.messenger].filter(Boolean).map((id) => store.get(id)).filter(Boolean) : null;
      if (!list) return json(res, 403, { error: "Sign in first." }, o);
      return json(res, 200, list.map(({ id, name, memories, history, plan, prefs, pantry, events, logs, home }) => ({ id, name, memories, history: history.slice(-20), plan, prefs, pantry, events, logs, home })), o);
    }
    if (u.pathname === "/api/facts") return json(res, 200, factSheet("A").facts, o);
    if (u.pathname === "/api/chat" && req.method === "POST") {
      const b = await bodyOf(req);
      const r = await trace.run("web chat", { who: "web", input: String(b.message || "") }, () => reply({ text: String(b.message || ""), coach: b.coach, history: b.history || [], lang: b.lang,
        // the player's side and matches (the coach pages send the guest's), so the coach speaks from their numbers
        side: ["A", "B"].includes(b.side) ? b.side : null, matches: Array.isArray(b.matches) ? b.matches.slice(0, 20).filter((c) => c && typeof c.m === "string" && ["A", "B"].includes(c.side)).map((c) => ({ m: c.m, i: Number.isInteger(c.i) ? c.i : 0, side: c.side })) : null }));
      return json(res, 200, r, o);
    }
    if (u.pathname === "/api/notify" && req.method === "POST") {
      const b = await bodyOf(req), targets = b.to ? [store.get(String(b.to))].filter(Boolean) : store.players(), sent = [];
      for (const p of targets) {
        if (b.plan) store.setPlan(p.id, b.plan);
        await tg.send(p.id, b.text || `Your coaches met at the round table and agreed this week.\n\n${tg.planText(b.plan)}\n\nReply here any time; we adapt the plan to how you feel.`);
        sent.push(p.id);
      }
      return json(res, 200, { sent }, o);
    }
    const flat = ({ paper, ...f }) => ({ ...f, cite: kb.cite(paper), title: paper.title, url: paper.url, year: paper.year, venue: paper.venue, source: paper.source });
    if (u.pathname === "/api/venue") return json(res, 200, { ...venue.meta(), venues: venue.venues().map(({ id, name, local, lat, lon, courts, price, currency, hours }) => ({ id, name, local, lat, lon, courts, price, currency, hours })),
      // the sample members' bookings are capped for size; the players' own holds and bookings are always listed
      upcoming: ((all) => { let n = 0; return all.filter((b) => b.by !== "member" || n++ < 3000); })(venue.upcoming()), parties: booking.list().slice(-30).reverse().map((p) => ({ ...p, hostName: store.get(p.host)?.name, invitees: p.invitees.map((x) => ({ ...x, name: store.get(x.id)?.name })) })) }, o);
    if (u.pathname === "/api/roundtable" && req.method === "POST") {
      const b = await bodyOf(req), { meet } = await import("./roundtable.js"), { meetingLane } = await import("./llm.js");
      return json(res, 200, await trace.run("round table", { who: "web", input: `round table · ${b.event ?? ""}` }, () => meetingLane(() => meet(b))), o);
    }
    if (u.pathname === "/api/kb") return json(res, 200, { stats: kb.stats(), findings: kb.listFindings().map(flat), runs: kb.runs() }, o);
    if (u.pathname === "/api/kb/search") return json(res, 200, (await kb.search(u.searchParams.get("q") || "", { k: 6, min: 0.2 })).map(flat), o);
    // document retrieval as the agents use it: ?q=... [&type=laws,drills,foods,playbook,venue,finding] [&area=fitness] [&k=5]
    if (u.pathname === "/api/rag/search") {
      const list = (k) => (u.searchParams.get(k) ? u.searchParams.get(k).split(",").map((x) => x.trim()).filter(Boolean) : null);
      const q = u.searchParams.get("q") || "";
      const hits = await trace.run("document search", { who: "web", input: q }, () => rag.search(q, { k: Math.min(20, +(u.searchParams.get("k") || 5)), types: list("type"), areas: list("area"), prefer: u.searchParams.get("prefer") }));
      return json(res, 200, { query: q, reranked: hits.reranked, ms: hits.ms, hits: hits.map(({ finding, areas, ...h }) => ({ ...h, areas })) }, o);
    }
    if (u.pathname === "/api/rag") return json(res, 200, rag.stats(), o);
    if (u.pathname === "/api/research/run" && req.method === "POST") {
      if (busy.research) return json(res, 409, { error: "a research run is already going" }, o);
      const b = await bodyOf(req); busy.research = true;
      try { return json(res, 200, await trace.run("research", { who: "web", input: (b.topics || []).join(", ") }, () => background(() => researcher.run({ topics: b.topics || [], maxPapers: b.maxPapers || 6 }))), o); } finally { busy.research = false; }
    }
    if (u.pathname === "/api/playbooks") return json(res, 200, { playbooks: evolve.playbooks(), feedback: evolve.feedbackStats() }, o);
    if (u.pathname === "/api/evolve/run" && req.method === "POST") {
      if (busy.evolve) return json(res, 409, { error: "an evolution run is already going" }, o);
      const b = await bodyOf(req); busy.evolve = true;
      try { return json(res, 200, await trace.run("reflection", { who: "web" }, () => background(() => evolve.run(b.coaches ? { coaches: b.coaches } : {}))), o); } finally { busy.evolve = false; }
    }
    if (u.pathname === "/api/evolve/decide" && req.method === "POST") { const b = await bodyOf(req); return json(res, 200, await trace.run("human decision", { who: "web", input: `${b.approve ? "approve" : "decline"} ${b.coach}` }, async () => evolve.decide(b.coach, b.id, !!b.approve)), o); }
    const sh = u.pathname.match(/^\/api\/shot\/(r[a-z0-9]+|g[a-z0-9]+)\/(\d{2}\.jpg)$/);
    // a browser step's screenshot: a run's (r…) only for the person whose run it was, or an admin (trace.mayOpen)
    if (sh) {
      const f = path.resolve(process.env.SHOT_DIR || "data/shots", sh[1], sh[2]);
      if ((sh[1].startsWith("r") && !trace.mayOpen(sh[1], who)) || !fs.existsSync(f)) return json(res, 404, { error: "no such shot" }, o);
      res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" }); return fs.createReadStream(f).on("error", () => res.end()).pipe(res);
    }
    // what the agents did: the caller's own runs in full, everyone else's without their text (trace.recent); at most
    // 100 runs (2000 for an admin)
    if (u.pathname === "/api/trace") {
      const n = Math.max(1, Math.min(who.admin ? 2000 : 100, Number.parseInt(u.searchParams.get("n") || "40", 10) || 40));
      return json(res, 200, await trace.recent(n, u.searchParams.get("kind"), who), o);
    }
    if (u.pathname === "/api/evolve/retire" && req.method === "POST") { const b = await bodyOf(req); return json(res, 200, await trace.run("human decision", { who: "web", input: `retire ${b.coach} ${b.id}` }, async () => evolve.retire(b.coach, b.id, b.reason)), o); }
    if (u.pathname === "/api/evolve/rollback" && req.method === "POST") { const b = await bodyOf(req); return json(res, 200, evolve.rollback(b.coach), o); }
    // a thumbs up or down on a coach's reply, tied to the caller (key) so "delete my data" can remove it
    if (u.pathname === "/api/feedback" && req.method === "POST") {
      const b = await bodyOf(req), str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
      evolve.feedback({ coach: str(b.coach, 30), question: str(b.question, 1000), reply: str(b.reply, 4000), value: Math.sign(Number(b.value) || 0), note: str(b.note, 500), key: who.key, source: "web" });
      return json(res, 200, { ok: true }, o);
    }
    if (u.pathname === "/api/remind" && req.method === "POST") {
      const b = await bodyOf(req);
      return json(res, 200, { sent: await trace.run("reminder", { who: "station", input: b.kind || "morning" }, () => (b.kind && b.kind !== "morning" ? lifeTick({ kind: b.kind, force: true }) : remind(true))) }, o);
    }
    return json(res, 404, { error: "not found" }, o);
  } catch (e) { return failed(e); }
}

tg.start();
export { COACHES, learn };
