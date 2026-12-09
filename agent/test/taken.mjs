// When the court goes to someone else, and when the venue's site never answers: the booking agent's two failure paths,
// end to end through the gateway, a fake Telegram API, the real local model, headless Chrome and the demo booking site.
//   A. the slot is filled by other members before the agent gets there -> it stops at "no longer free", says so,
//      offers the nearest free times at that venue as new buttons, and one of those can then be held
//   B. the site never answers (SITE_STALL=/) -> it stops at the time limit and says the site stopped responding
// In both, the button tap is answered at once and the result comes as a message. Unit checks of the wording and of
// venue.nearby run first. Nothing is ever confirmed: no Book it.
//   node test/taken.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import { killGateway, profiles } from "./killtree.mjs";
import fs from "node:fs";

const FILES = ["data/test-t-players.json", "data/test-t-venue.json", "data/test-t-parties.json", "data/test-t-trace.jsonl", "data/test-t-unit-venue.json", "data/test-t-unit-players.json", "data/test-t-unit-parties.json"];
for (const f of FILES) for (const x of [f, f + ".bak"]) fs.rmSync(x, { force: true }); // the stores keep a .bak (atomic.js)
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(pred, ms = 180000) { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await wait(200); } }

// ---------------------------------------------------------------- unit: the wording and the nearest free times
process.env.VENUE_FILE = FILES[4]; process.env.STORE_FILE = FILES[5]; process.env.PARTY_FILE = FILES[6]; process.env.TRACE_FILE = FILES[3];
const venue = await import("../src/venue.js"), booking = await import("../src/booking.js");
{
  console.log("unit");
  const v = venue.venues()[0], d = new Date(); d.setDate(d.getDate() + 2);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  while (venue.freeCourts(v.id, date, "19:00", 2).length) venue.hold({ venue: v.id, date, start: "19:00", end: "21:00", court: 1, cost: 0 }, "other members");
  const alts = venue.nearby({ venue: v.id, date, start: "19:00", hours: 2 });
  console.log("  nearest after 19:00 is full:", alts.map((x) => `${x.date.slice(5)} ${x.start}`).join(", "));
  expect(alts.length >= 1 && alts.length <= 3 && alts.every((x) => x.venue === v.id && !(x.date === date && x.start === "19:00") && venue.freeCourts(v.id, x.date, x.start, 2).length),
    "slot taken -> up to three free alternatives at the same venue, none of them the taken time");
  const same = alts.filter((x) => x.date === date);
  const firstLater = alts.findIndex((x) => x.date !== date);
  expect(same.every((x) => Math.abs(+x.start.slice(0, 2) - 19) <= 3) && (firstLater === -1 || firstLater >= same.length),
    "same day within three hours first, then the same time on a later day");
  expect(venue.nearby({ venue: v.id, date, start: "19:00", hours: 2, busy: () => true }).length === 0, "times someone in the game can't make are left out");

  const sl = { name: "Test Sports Center", date, start: "19:00", end: "21:00" };
  const taken = booking.failureText({ ok: false, reason: "taken" }, sl, alts, 3);
  console.log("  " + taken.replace(/\n/g, "\n  "));
  expect(/taken by someone else/.test(taken) && /no longer free/.test(taken) && /Nothing is held or paid/.test(taken) && !/steps/i.test(taken) && /^4\. /m.test(taken),
    "slot taken -> the message says the court was taken, nothing is held, and numbers the alternatives after the first options; it never mentions steps");
  expect(/Nothing else is free/.test(booking.failureText({ ok: false, reason: "taken" }, sl, [], 3)), "slot taken and nothing near -> it says so and points to the other options");
  const steps = booking.failureText({ ok: false, reason: "steps" }, sl);
  console.log("  " + steps);
  expect(/16 of my steps/.test(steps) && /without reaching the review page/.test(steps) && !/taken/.test(steps) && /Nothing is held or paid/.test(steps),
    "step budget used up -> an honest message about the steps, not about the court being taken");
  expect(/stopped responding/.test(booking.failureText({ ok: false, reason: "timeout", text: "loading the booking site took over 20 s" }, sl)), "time limit -> the site stopped responding");
}

// ---------------------------------------------------------------- end to end
const TG_PORT = 8802, HOST = 5151, AMY = 5252, BEN = 5353, sent = [], queue = [];
const NAMES = { [HOST]: "Hyeok", [AMY]: "Amy", [BEN]: "Ben" };
let upd = 1, cq = 1;
const tg = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    const body = b ? JSON.parse(b) : {}, method = req.url.split("/").pop();
    const ok = (result) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true, result })); };
    if (method === "getMe") return ok({ id: 1, is_bot: true, username: "shuttlecoach_test_bot" });
    if (method === "sendMessage") { sent.push({ to: +body.chat_id, text: body.text, buttons: (body.reply_markup?.inline_keyboard || []).flat(), at: Date.now() }); return ok({ message_id: sent.length }); }
    if (method === "sendVenue") { sent.push({ to: +body.chat_id, text: `📍 ${body.title}`, buttons: [], at: Date.now() }); return ok({ message_id: sent.length }); }
    if (method === "answerCallbackQuery") { sent.push({ to: "toast", text: body.text || "", at: Date.now() }); return ok(true); }
    if (method === "getUpdates") { const out = queue.splice(0); if (out.length) return ok(out); return setTimeout(() => ok(queue.splice(0)), 300); }
    ok(true);
  });
}).listen(TG_PORT);

const started = []; // every test gateway, stopped with its Chrome at the end even when a check throws first
function gateway(port, sitePort, extra = {}) {
  for (const f of FILES.slice(0, 4)) for (const x of [f, f + ".bak"]) fs.rmSync(x, { force: true });
  const gw = spawn(process.execPath, ["src/server.js"], { env: { ...process.env, PORT: String(port), TELEGRAM_BOT_TOKEN: "TEST", TELEGRAM_API: `http://127.0.0.1:${TG_PORT}`,
    STORE_FILE: FILES[0], VENUE_FILE: FILES[1], PARTY_FILE: FILES[2], TRACE_FILE: FILES[3], SITE_PORT: String(sitePort), ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  started.push(gw);
  gw.stderr.on("data", (d) => process.stdout.write("  [gateway!] " + d));
  const api = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => r.json());
  return { gw, api };
}
const say = async (chat, text) => { const n = sent.length; queue.push({ update_id: upd++, message: { chat: { id: chat }, from: { id: chat, first_name: NAMES[chat] }, text } }); await until(() => sent.length > n); return n; };
const tap = (chat, data) => { const n = sent.length; queue.push({ update_id: upd++, callback_query: { id: "cq" + cq++, from: { id: chat, first_name: NAMES[chat] }, message: { chat: { id: chat } }, data } }); return { n, t0: Date.now() }; };
const show = (msgs) => msgs.forEach((m) => console.log(`  < [${m.to === "toast" ? "toast" : NAMES[m.to] ?? m.to}] ${m.text.replace(/\n/g, "\n      ")}${m.buttons?.length ? `\n      [${m.buttons.map((x) => x.text).join("] [")}]` : ""}`));
// the three players, then the host asks for a game; returns the offer and its party
async function offer(api) {
  for (const c of [HOST, AMY, BEN]) { await say(c, "/start"); await wait(400); }
  const ask = "I want to play doubles with Amy and Ben on Saturday evening for 2 hours";
  const n = await say(HOST, ask);
  await until(() => sent.slice(n).some((m) => m.to === HOST && m.buttons.some((b) => b.callback_data?.startsWith("bk:pick"))));
  const o = sent.slice(n).find((m) => m.to === HOST && m.buttons.some((b) => b.callback_data?.startsWith("bk:pick")));
  console.log(`\n> [Hyeok] ${ask}`); show([o]);
  const pid = o.buttons[0].callback_data.split(":")[2], party = (await api("/api/venue")).parties.find((p) => p.id === pid);
  return { o, party };
}
const runOf = async (api, data) => (await api("/api/trace?n=40")).find((r) => r.input === data)?.steps ?? [];

try {
  // ---------------------------------------------------------------- A. the slot is taken before the agent gets there
  console.log("\nA. the court is taken before the agent can hold it");
  const SITE = 8804, A = gateway(8803, SITE);
  await wait(2000);
  const { o, party } = await offer(A.api);
  const sl = party.slots[0];
  // other members take every court for the second hour of that slot on the demo site (holds in this test's own data,
  // nothing confirmed). The timetable still shows the first hour as Free, so the agent picks a court, fills in the
  // form and only the review step finds no court free for the whole game: the race the load test runs into.
  expect(party.hours >= 2, `the game is ${party.hours} hours (the test needs two)`);
  const login = await fetch(`http://127.0.0.1:${SITE}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ member: "station-demo", password: "demo-only" }) });
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0], second = `${String(+sl.start.slice(0, 2) + 1).padStart(2, "0")}${sl.start.slice(2)}`;
  let filled = 0;
  for (let k = 0; k < 16; k++) {
    const r = await fetch(`http://127.0.0.1:${SITE}/review`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ venue: sl.venue, date: sl.date, start: second, court: "1", hours: "1", players: "4", name: "Other members" }) });
    await r.text(); if (r.status === 409) break; filled++;
  }
  console.log(`  other members took ${filled} courts at ${sl.name} ${sl.date} ${second}`);
  const data = o.buttons[0].callback_data, t = tap(HOST, data);
  await until(() => sent.slice(t.n).some((m) => m.to === HOST && /Nothing is held or paid|is held until/.test(m.text)), 240000); await wait(500);
  let got = sent.slice(t.n); console.log(`\n* [Hyeok] taps ${data}`); show(got);
  const toast = got.find((m) => m.to === "toast"), res = got.find((m) => m.to === HOST && /Nothing is held or paid|is held until/.test(m.text));
  expect(toast && toast.at - t.t0 < 1500 && toast.at < res.at, `the tap is answered at once (${toast?.at - t.t0} ms), the result comes ${((res.at - t.t0) / 1000).toFixed(1)} s later as a message`);
  expect(/taken by someone else/.test(res.text) && !/steps/i.test(res.text), "the player is told the court was taken (not that the agent ran out of steps)");
  const altButtons = res.buttons.filter((b) => b.callback_data?.startsWith("bk:pick"));
  expect(altButtons.length >= 1 && altButtons.every((b) => +b.callback_data.split(":")[3] >= party.slots.length), `the nearest free times come as new buttons (${altButtons.map((b) => b.text).join(", ")})`);
  const steps = await runOf(A.api, data), names = steps.map((x) => x.name);
  console.log("  browser steps:", names.filter((x) => x.startsWith("browser:")).join(" | "));
  expect(names.includes("browser: the site says the court is no longer free") && !names.some((x) => /out of steps/.test(x)) && names.filter((x) => /^browser: (click|type|select)/.test(x)).length < 16,
    "the agent stopped at the site's \"no longer free\" page instead of going back to the timetable");
  const p1 = (await A.api("/api/venue")).parties.find((p) => p.id === party.id);
  expect(!p1.booking && p1.status === "choosing" && p1.slots.length > party.slots.length && p1.slots.slice(party.slots.length).every((x) => x.venue === sl.venue), "nothing is held; the alternatives are at the same venue and can be picked");

  // the player picks the first alternative: this one can be held
  const alt = altButtons[0].callback_data, t2 = tap(HOST, alt);
  await until(() => sent.slice(t2.n).some((m) => m.to === HOST && /Nothing is held or paid|is held until/.test(m.text)), 240000); await wait(800);
  got = sent.slice(t2.n); console.log(`\n* [Hyeok] taps ${alt}`); show(got);
  const p2 = (await A.api("/api/venue")), held = p2.parties.find((p) => p.id === party.id), b = p2.upcoming.find((x) => x.id === held?.booking);
  const want = held.slots[+alt.split(":")[3]];
  expect(b && b.status === "held" && b.venue === want.venue && b.date === want.date && b.start === want.start, `the alternative is held on the site (${b ? `${b.date} ${b.start}-${b.end} court ${b.court}` : "nothing held"})`);
  expect(!p2.upcoming.some((x) => x.id === held?.booking && x.status === "booked"), "nothing is booked: Book it is the player's tap");
  const dirsA = profiles(A.gw.pid);
  killGateway(A.gw); await wait(1000);
  expect(dirsA.length >= 1 && !dirsA.some((d) => fs.existsSync(d)), `the gateway's Chrome used its own profile folder (${dirsA.length}), removed when it stopped`);

  // ---------------------------------------------------------------- B. the site never answers
  console.log("\nB. the venue's site never answers");
  const B = gateway(8805, 8806, { SITE_STALL: "/", BOOKING_STEP_MS: "5000", BOOKING_TOTAL_MS: "60000" });
  await wait(2000);
  const ob = await offer(B.api);
  const dataB = ob.o.buttons[0].callback_data, tb = tap(HOST, dataB);
  await until(() => sent.slice(tb.n).some((m) => m.to === HOST && /Nothing is held or paid|is held until/.test(m.text)), 120000); await wait(500);
  got = sent.slice(tb.n); console.log(`\n* [Hyeok] taps ${dataB}`); show(got);
  const toastB = got.find((m) => m.to === "toast"), resB = got.find((m) => m.to === HOST && /Nothing is held or paid|is held until/.test(m.text));
  expect(toastB && toastB.at - tb.t0 < 1500 && toastB.at < resB.at, `the tap is answered at once (${toastB?.at - tb.t0} ms); the timeout is reported ${((resB.at - tb.t0) / 1000).toFixed(1)} s later`);
  expect(/booking site stopped responding/.test(resB.text) && /Nothing is held or paid/.test(resB.text), "the player is told the site stopped responding and that nothing is held");
  const stepsB = (await runOf(B.api, dataB)).map((x) => x.name);
  expect(stepsB.includes("browser: stopped (timeout)") && !(await B.api("/api/venue")).parties.find((p) => p.id === ob.party.id)?.booking, "the trace shows the timeout; nothing is held");
  killGateway(B.gw);
} catch (e) { fails.push(String(e.message)); console.log("ERROR", e); }
tg.close(); started.forEach(killGateway);
for (const f of FILES) for (const x of [f, f + ".bak"]) fs.rmSync(x, { force: true }); // the stores keep a .bak (atomic.js)
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
