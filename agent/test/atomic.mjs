// Test of the atomic JSON stores (src/atomic.js, review item 5), with no model and no GPU:
//   - a write keeps the previous good file as <file>.bak; a damaged file (garbage, or cut short by a crash mid-write)
//     is loaded from that backup, and is kept aside, not lost; a deleted file starts fresh (its backup is not revived)
//   - a writer killed with SIGKILL in the middle of writing never leaves a truncated store
//   - concurrent writes (several processes, and many async writes in one) never leave a truncated file, and every
//     read in between parses
//   - the real stores use it: players.json is restored from its backup after a crash; a /forget and forgetFeedback
//     leave nothing of the deleted player in the .bak either
//   node test/atomic.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-atomic-"));
process.env.STORE_FILE = path.join(dir, "players.json"); process.env.STORE_FLUSH_MS = "0";
process.env.FEEDBACK_FILE = path.join(dir, "feedback.json"); process.env.PLAYBOOK_FILE = path.join(dir, "playbooks.json");
process.env.KB_FILE = path.join(dir, "kb.json"); process.env.TRACE_FILE = path.join(dir, "trace.jsonl");
process.env.LLM_URL = "http://127.0.0.1:9/v1"; process.env.EMBED_URL = "http://127.0.0.1:9";
const ATOMIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/atomic.js");
const atomic = await import("../src/atomic.js");
const fails = [];
const expect = (c, what) => { console.log(`  ${c ? "PASS" : "FAIL"} ${what}`); if (!c) fails.push(what); };
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const parses = (f) => { try { JSON.parse(fs.readFileSync(f, "utf8")); return true; } catch { return false; } };
const leftovers = (f) => fs.readdirSync(path.dirname(f)).filter((x) => x.startsWith(`.${path.basename(f)}.`));
// the loud log of a fallback goes to stderr: captured here so the test can check it was written
const logged = [], errOrig = console.error;
console.error = (...a) => logged.push(a.join(" "));
const big = (tag, n = 4000) => ({ tag, rows: Array.from({ length: n }, (_, i) => ({ i, text: `${tag} row ${i} ${"x".repeat(40)}` })) });

try {
  console.log("1. backup and fallback");
  const f = path.join(dir, "store.json");
  atomic.writeSync(f, JSON.stringify({ v: 1 }));
  expect(read(f).v === 1 && !fs.existsSync(f + ".bak"), "the first write makes the file (nothing to back up yet)");
  atomic.writeSync(f, JSON.stringify({ v: 2 }));
  expect(read(f).v === 2 && read(f + ".bak").v === 1, "the second write keeps the previous good file as .bak");
  expect(leftovers(f).length === 0, "no temporary file is left behind");

  // a crash in the middle of an in-place write (the old code) left garbage or a cut-off file: the load falls back
  fs.writeFileSync(f, '{"v": 3, "players": {"a": {"name": "Am');
  logged.length = 0;
  let v = atomic.readJson(f, () => ({ empty: true }));
  expect(v.v === 1, `a cut-off file loads the backup instead of starting empty (got ${JSON.stringify(v)})`);
  expect(logged.some((l) => /damaged/.test(l)) && logged.some((l) => /loaded the backup/.test(l)), "the fallback is logged loudly");
  const aside = fs.readdirSync(dir).filter((x) => x.startsWith("store.json.damaged-"));
  expect(aside.length === 1 && fs.readFileSync(path.join(dir, aside[0]), "utf8").startsWith('{"v": 3'), "the damaged file is kept aside, not lost");
  // the next write must not turn the damaged file into the backup
  atomic.writeSync(f, JSON.stringify({ v: 4 }));
  expect(read(f).v === 4 && read(f + ".bak").v === 1, "writing after a damaged load keeps the last good backup (not the garbage)");
  fs.writeFileSync(f, "\u0000\u0000garbage");
  expect(atomic.readJson(f, null)?.v === 1, "garbage bytes in the file: the backup again");
  fs.writeFileSync(f, "");
  expect(atomic.readJson(f, null)?.v === 1, "an empty (truncated) file: the backup again");
  fs.writeFileSync(f + ".bak", "not json either");
  logged.length = 0;
  v = atomic.readJson(f, () => ({ empty: true }));
  expect(v.empty === true && logged.some((l) => /starting EMPTY/.test(l)), "file and backup both damaged: the fallback, loudly");
  fs.rmSync(f);
  atomic.writeSync(f + ".bak", JSON.stringify({ v: "old" }));
  expect(atomic.readJson(f, () => ({ fresh: true })).fresh === true, "a deleted store starts fresh; its old backup is not brought back");
  atomic.writeSync(f, JSON.stringify({ v: 5, secret: "deleted player" }));
  atomic.writeSync(f, JSON.stringify({ v: 6 }), { scrub: true });
  expect(read(f).v === 6 && read(f + ".bak").v === 6, "a scrub write (after a deletion) rewrites the backup too");
  if (process.platform !== "win32") {
    fs.chmodSync(f, 0o600); atomic.writeSync(f, JSON.stringify({ v: 7 }));
    expect((fs.statSync(f).mode & 0o777) === 0o600 && read(f).v === 7, "a write keeps the file's permissions (an owner-only file stays 600)");
  }

  console.log("\n2. a writer killed in the middle of writing (SIGKILL)");
  const k = path.join(dir, "killed.json");
  atomic.writeSync(k, JSON.stringify(big("start")));
  // a child writes 4 MB stores as fast as it can; it is killed at a random moment, several times
  const writer = (file, tag, times) => spawn(process.execPath, ["--input-type=module", "-e", `
    const atomic = await import(${JSON.stringify("file://" + ATOMIC.replace(/\\/g, "/"))});
    const rows = (t) => ({ tag: t, rows: Array.from({ length: 30000 }, (_, i) => ({ i, text: t + " row " + i + " ${"y".repeat(80)}" })) });
    for (let n = 0; n < ${times}; n++) atomic.writeSync(${JSON.stringify(file)}, JSON.stringify(rows(${JSON.stringify(tag)} + n)));
  `], { stdio: ["ignore", "ignore", "inherit"] });
  let intact = 0;
  for (let round = 0; round < 6; round++) {
    const c = writer(k, `kill${round}-`, 1000);
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 400));
    c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r));
    intact += parses(k);
  }
  expect(intact === 6, `after 6 kills mid-write the store parses every time (${intact}/6)`);
  const stale = leftovers(k).length;
  atomic.readJson(k, null);
  expect(leftovers(k).length === 0, `the next load removes the killed writer's temporary files (${stale} found)`);

  console.log("\n3. concurrent writes");
  const c3 = path.join(dir, "concurrent.json");
  atomic.writeSync(c3, JSON.stringify(big("start")));
  const kids = [0, 1, 2, 3].map((w) => writer(c3, `w${w}-`, 15));
  let reads = 0, bad = 0, done = 0;
  kids.forEach((c) => c.once("exit", () => done++));
  while (done < kids.length) {
    // a reader during the writes: every read must be a whole file
    try { JSON.parse(fs.readFileSync(c3, "utf8")); } catch { bad++; }
    reads++;
    await new Promise((r) => setImmediate(r));
  }
  expect(bad === 0 && reads > 10, `4 processes writing 60 stores of 4 MB to one file: ${reads} reads in between, ${bad} broken`);
  expect(parses(c3) && parses(c3 + ".bak") && leftovers(c3).length === 0, `afterwards the file and its backup parse and no temporary file is left (${leftovers(c3).join(", ") || "none"})`);

  const a = path.join(dir, "async.json");
  const writes = Array.from({ length: 40 }, (_, n) => atomic.write(a, JSON.stringify(big(`a${n}`, 2000))));
  let aReads = 0, aBad = 0, settled = false;
  Promise.allSettled(writes).then(() => (settled = true));
  while (!settled) { if (fs.existsSync(a)) { try { JSON.parse(fs.readFileSync(a, "utf8")); } catch { aBad++; } aReads++; } await new Promise((r) => setImmediate(r)); }
  const results = await Promise.allSettled(writes);
  expect(results.every((r) => r.status === "fulfilled") && aBad === 0, `40 async writes at once: all done, ${aReads} reads in between, ${aBad} broken`);
  expect(read(a).tag === "a39" && read(a + ".bak").tag === "a38", "async writes land in the order they were asked for (the last one wins, the one before is the backup)");
  // async and sync writes mixed on one file
  const mixed = [atomic.write(a, JSON.stringify({ tag: "m1" }))]; atomic.writeSync(a, JSON.stringify({ tag: "s" })); mixed.push(atomic.write(a, JSON.stringify({ tag: "m2" })));
  await Promise.all(mixed);
  expect(read(a).tag === "m2" && leftovers(a).length === 0, "sync and async writes mixed: whole files, the last async write last");

  console.log("\n4. the real stores");
  const store = await import("../src/store.js");
  store.link("tg:1", "Amy"); store.link("tg:2", "Ben"); store.remember("tg:1", ["left knee sore after jumps"]); store.flush();
  store.link("tg:3", "Carl"); store.flush(); // a second write, so the backup holds Amy, Ben and Amy's memory
  // simulate the crash of the old in-place write: players.json cut off in the middle
  const full = fs.readFileSync(process.env.STORE_FILE, "utf8");
  fs.writeFileSync(process.env.STORE_FILE, full.slice(0, Math.floor(full.length / 2)));
  const store2 = await import(`../src/store.js?after-crash`);
  expect(store2.get("tg:1")?.memories?.[0]?.text === "left knee sore after jumps" && store2.get("tg:2")?.name === "Ben",
    "players.json cut off by a crash: the player store loads its backup (Amy's memory and Ben are still there)");
  store2.forget("tg:1"); store2.flush();
  const onDisk = fs.readFileSync(process.env.STORE_FILE, "utf8") + fs.readFileSync(process.env.STORE_FILE + ".bak", "utf8");
  expect(!onDisk.includes("knee sore") && !onDisk.includes("Amy"), "/forget removes the player from players.json and from its backup");

  const evolve = await import("../src/evolve.js");
  evolve.feedback({ coach: "head", question: "my ankle hurts, what now", reply: "rest", value: -1, key: "u:42" });
  evolve.feedback({ coach: "head", question: "great drill", reply: "thanks", value: 1, key: "guest:abc" });
  evolve.rejection({ coach: "fitness", question: "ankle again", draft: "x", bad: ["9"], key: "u:42" });
  const fb = read(process.env.FEEDBACK_FILE);
  expect(fb.items.find((x) => /ankle/.test(x.question))?.key === "u:42" && fb.items.find((x) => /drill/.test(x.question))?.key === "guest:abc", "feedback records carry the player key the route passes");
  const gone = evolve.forgetFeedback("u:42");
  const fbDisk = fs.readFileSync(process.env.FEEDBACK_FILE, "utf8") + fs.readFileSync(process.env.FEEDBACK_FILE + ".bak", "utf8");
  expect(gone === 2 && !fbDisk.includes("ankle") && fbDisk.includes("great drill"), `forgetFeedback("u:42") removes that player's ${gone} records (file and backup), and only those`);
  expect(evolve.feedbackStats().up === 1 && evolve.feedbackStats().down === 0 && evolve.feedbackStats().rejections === 0, "the counts follow");
} catch (e) { fails.push(String(e.message)); errOrig("ERROR", e); }
console.error = errOrig;
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAILED` : "\nALL PASSED");
process.exit(fails.length ? 1 : 0);
