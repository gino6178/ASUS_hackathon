// Stop a test gateway together with the headless Chrome it launched. Puppeteer starts Chrome in its own process
// group, so a SIGKILL to the gateway alone left Chrome (its zygotes, GPU and utility processes, crashpad) running
// under init after every booking / taken run. Kill each child's whole group first, then the gateway.
// A gateway killed this way never runs its exit handler, so its Chrome profile folders (sc-chrome-<gateway pid>-*,
// see browser.js) are removed here too, once that Chrome is gone; the next gateway to start would sweep them anyway.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export function killGateway(child) {
  if (!child?.pid) return;
  let kids = [];
  try { kids = execFileSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number); } catch { /* no children */ }
  for (const pid of kids) {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  }
  try { child.kill("SIGKILL"); } catch { /* already gone */ }
  // wait (at most 3 s) until Chrome has really ended, so it cannot write into a folder being removed
  for (let t = 0; t < 30 && kids.some(alive); t++) sleep(100);
  dropProfiles(child.pid);
}

// the Chrome profile folders a process (by pid) left behind
export function profiles(pid, root = process.env.CHROME_PROFILE_DIR || os.tmpdir()) {
  try { return fs.readdirSync(root).filter((f) => f.startsWith(`sc-chrome-${pid}-`)).map((f) => path.join(root, f)); } catch { return []; }
}
export function dropProfiles(pid) {
  for (const d of profiles(pid)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the next gateway sweeps it */ } }
}
