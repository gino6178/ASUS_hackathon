// Writing a JSON store so that a crash, a kill or a full disk never leaves half a file behind. Each write goes to a
// temporary file in the same folder, is flushed to the disk (fsync) and then renamed over the store, which is atomic
// on one file system: a reader sees the old file or the new one, never a mix. The previous good file is kept as
// <file>.bak (a hard link, so it costs no copy), and a store whose file does not parse is loaded from that backup,
// loudly, instead of starting empty.
//   writeSync(file, text)        the whole file, now
//   write(file, text)            the same without blocking; writes to one file go out in order, one at a time
//   readJson(file, fallback)     the parsed store; on a damaged file its .bak; if neither, fallback() (or fallback)
// { scrub: true } on a write also makes the backup the new content: after a deletion ("forget me"), what was deleted
// must not live on in the .bak.
import fs from "node:fs";
import path from "node:path";

// files whose current content is known to be good JSON (loaded or written here), with their size and time then: only
// a good file becomes the .bak, so a damaged one never replaces the last good backup. A file changed since (by another
// process, or damaged) is parsed again before it is trusted.
const good = new Map();
const stamp = (file) => { try { const s = fs.statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return null; } };
const markGood = (file) => good.set(file, stamp(file));
let seq = 0;
const tmpOf = (file, tag = "tmp") => path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${++seq}.${tag}`);
const quiet = (fn) => { try { fn(); } catch { /* best effort */ } };

// the rename is only durable once the folder itself is flushed (not possible on Windows, where it is skipped)
function syncDir(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, "r"); fs.fsyncSync(fd); } catch { /* not supported here */ } finally { if (fd !== null) quiet(() => fs.closeSync(fd)); }
}
// is the file on disk worth keeping as the backup? Known good, or (first write in this process) it parses
function worthKeeping(file) {
  if (good.has(file) && good.get(file) === stamp(file)) return true;
  try { JSON.parse(fs.readFileSync(file, "utf8")); return true; } catch { return false; }
}
// the current file becomes <file>.bak: linked under a temporary name first, then renamed, so an existing backup is
// replaced in one step and there is always one
function keepBackup(file) {
  if (!fs.existsSync(file) || !worthKeeping(file)) return;
  const tmp = tmpOf(file, "bak");
  try {
    try { fs.linkSync(file, tmp); } catch { fs.copyFileSync(file, tmp); } // no hard links on this file system
    fs.renameSync(tmp, file + ".bak");
    // rename() does nothing when both names are already links to the same file (another process just backed up the
    // same version): the temporary link is then still there
    quiet(() => fs.rmSync(tmp, { force: true }));
  } catch (e) { quiet(() => fs.rmSync(tmp, { force: true })); console.error(`[atomic] could not keep a backup of ${file}: ${e.message}`); }
}
// the new file keeps the permissions of the one it replaces (accounts.json may be readable by its owner only)
const modeOf = (file) => { try { return fs.statSync(file).mode & 0o777; } catch { return null; } };
function writeTmp(file, text) {
  const tmp = tmpOf(file), mode = modeOf(file);
  const fd = fs.openSync(tmp, "w", mode ?? 0o666);
  try { if (mode !== null) fs.fchmodSync(fd, mode); fs.writeFileSync(fd, text); fs.fsyncSync(fd); } catch (e) { quiet(() => fs.closeSync(fd)); quiet(() => fs.rmSync(tmp, { force: true })); throw e; }
  fs.closeSync(fd);
  return tmp;
}

export function writeSync(file, text, { scrub = false } = {}) {
  file = path.resolve(file);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = writeTmp(file, text); // a failed write (full disk) throws here, and the store on disk is untouched
  try {
    if (scrub) { const b = writeTmp(file, text); fs.renameSync(b, file + ".bak"); } else keepBackup(file);
    fs.renameSync(tmp, file);
  } catch (e) { quiet(() => fs.rmSync(tmp, { force: true })); throw e; }
  syncDir(dir);
  markGood(file);
}

// non-blocking: the same steps on a worker thread of libuv. Writes to the same file are queued, so they land in the
// order they were asked for (a slower earlier write can never overwrite a later one)
const queues = new Map();
export function write(file, text, opts = {}) {
  file = path.resolve(file);
  const run = async () => {
    const fsp = fs.promises, dir = path.dirname(file);
    await fsp.mkdir(dir, { recursive: true });
    const put = async () => {
      const tmp = tmpOf(file), mode = modeOf(file), h = await fsp.open(tmp, "w", mode ?? 0o666);
      try { if (mode !== null) await h.chmod(mode); await h.writeFile(text); await h.sync(); } catch (e) { await h.close().catch(() => {}); await fsp.rm(tmp, { force: true }); throw e; }
      await h.close();
      return tmp;
    };
    const tmp = await put();
    try {
      if (opts.scrub) await fsp.rename(await put(), file + ".bak"); else keepBackup(file);
      await fsp.rename(tmp, file);
    } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
    syncDir(dir);
    markGood(file);
  };
  const next = (queues.get(file) ?? Promise.resolve()).catch(() => {}).then(run);
  queues.set(file, next);
  next.finally(() => { if (queues.get(file) === next) queues.delete(file); }).catch(() => {});
  return next;
}

// temporary files of a writer that died mid-write (killed, power cut) are left over: removed when the store loads
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function sweepTmp(file) {
  const dir = path.dirname(file), base = `.${path.basename(file)}.`;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const f of names) {
    if (!f.startsWith(base)) continue;
    const m = /^(\d+)\.\d+\.(tmp|bak)$/.exec(f.slice(base.length));
    if (m && +m[1] !== process.pid && !alive(+m[1])) quiet(() => fs.rmSync(path.join(dir, f), { force: true }));
  }
}

// load a store: the file; if it is damaged (a crash mid-write before this helper existed, a disk error, an edit by
// hand), the backup, with a loud log; if neither parses, the fallback. A missing file is a fresh start, not damage:
// deleting a store on purpose must not bring back its backup. A damaged file is kept aside as <file>.damaged-<time>
// before the next write replaces it, so nothing is lost without a trace.
export function readJson(file, fallback) {
  file = path.resolve(file);
  const empty = () => (typeof fallback === "function" ? fallback() : fallback);
  sweepTmp(file);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    if (e.code !== "ENOENT") console.error(`[atomic] could not read ${file}: ${e.message}; starting from the backup or empty`);
    else return empty();
  }
  let why = "it could not be read";
  if (text !== undefined) {
    try { const v = JSON.parse(text); markGood(file); return v; } catch (e) { why = `it does not parse (${e.message})`; good.delete(file); }
    const aside = `${file}.damaged-${Date.now()}`;
    quiet(() => fs.copyFileSync(file, aside));
    console.error(`[atomic] !!! ${file} is damaged: ${why}. A copy is kept as ${path.basename(aside)}.`);
  }
  try {
    const v = JSON.parse(fs.readFileSync(file + ".bak", "utf8"));
    console.error(`[atomic] !!! ${file}: loaded the backup ${path.basename(file)}.bak instead (the last good version; later changes are lost).`);
    return v;
  } catch (e) {
    console.error(`[atomic] !!! ${file}: no usable backup (${e.code || e.message}); starting EMPTY.`);
    return empty();
  }
}
