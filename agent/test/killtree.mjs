// Stop a test gateway together with the headless Chrome it launched. Puppeteer starts Chrome in its own process
// group, so a SIGKILL to the gateway alone left Chrome (its zygotes, GPU and utility processes, crashpad) running
// under init after every booking / taken run. Kill each child's whole group first, then the gateway.
import { execFileSync } from "node:child_process";

export function killGateway(child) {
  if (!child?.pid) return;
  let kids = [];
  try { kids = execFileSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number); } catch { /* no children */ }
  for (const pid of kids) {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  }
  try { child.kill("SIGKILL"); } catch { /* already gone */ }
}
