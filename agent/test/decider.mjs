// Unit test of the booking agent's optional decision-model path (src/decider/decider.js) with a fake worker, no model:
// the case is built in Serve's format (the fairest time proposed, the others in time order as B, C...), off by default
// it asks nothing, on it returns the time to suggest, and an unsure, failing or missing worker changes nothing.
//   node test/decider.mjs
import http from "node:http";

let answer = null, calls = 0, last = null;
const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { calls++; last = JSON.parse(b); if (!answer) { res.writeHead(503); return res.end("{}"); } res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(answer)); }); }).listen(0);
await new Promise((ok) => srv.once("listening", ok));
process.env.DECIDER_URL = `http://127.0.0.1:${srv.address().port}`;
const d = await import("../src/decider/decider.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };

const slots = [
  { name: "Da'an Sports Center", date: "2026-12-12", start: "19:00", maxMin: 14, dists: [{ name: "Mei Lin", min: 12 }] },
  { name: "Xinyi Sports Center", date: "2026-12-10", start: "18:00", maxMin: 20, dists: [{ name: "Mei Lin", min: 20 }] },
  { name: "Songshan Sports Center", date: "2026-12-09", start: "20:00", maxMin: 25, dists: [{ name: "Mei Lin", min: 25 }] },
];
const c = d.caseOf({ name: "Mei Lin", format: "doubles", hours: 2, free: ["Sat 08-22"], habits: ["Mei likes short trips."], slots: slots.map((s) => ({ ...s, trip: s.dists[0].min })) });
expect(c.cur === "t1" && c.offers[0].text === "Sat 12 Dec 19:00–21:00 at Da'an Sports Center" && c.offers[0].trip === 12 && c.minutes === 120, "the fairest time is the proposed one, written as Serve's agents write times");
const o = d.options(c);
expect(o.map((x) => `${x.letter}${x.id ?? ""}`).join(" ") === "At1 Bt3 Ct2 Z", "options: A yes to it, then the others in time order (B the soonest), Z none");
const player = { name: "Mei Lin", memories: [{ text: "Player said: my knee is sore after lunges" }, { text: "Prefers evenings" }] };
const req = { format: "doubles", hours: 2, from: "18:00", to: "22:00" };
expect((await d.suggest(player, req, slots)) === null && calls === 0, "off by default: nothing is asked");
process.env.BOOKING_DECIDER = "on";
answer = { pick: { letter: "B", kind: "counter", id: "t3", p: 0.81 }, options: [], ms: 900 };
let s = await d.suggest(player, req, slots);
expect(s?.index === 2 && calls === 1, "on: the worker's pick comes back as the slot to suggest");
expect(/Health limit: my knee is sore after lunges/.test(last.profile) && /Prefers evenings/.test(last.profile), "the player's memory goes in as the health limit and habits");
answer = { pick: { letter: "A", kind: "accept", id: "t1", p: 0.41 }, options: [], ms: 900 };
expect((await d.suggest(player, req, slots)) === null, "an unsure answer (under 0.6) suggests nothing");
answer = { pick: { letter: "Z", kind: "decline", id: null, p: 0.9 }, options: [], ms: 900 };
expect((await d.suggest(player, req, slots)) === null, "\"can't play\" suggests nothing (the player asked for a game)");
answer = null;
expect((await d.suggest(player, req, slots)) === null, "a worker that fails changes nothing");
srv.close(); await new Promise((ok) => setTimeout(ok, 50));
const t0 = Date.now(); s = await d.suggest(player, req, slots);
expect(s === null && Date.now() - t0 < 2000, "no worker running: nothing, at once");
expect(d.stats.failed >= 2 && d.stats.unsure === 1, "failures and unsure answers are counted");
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
