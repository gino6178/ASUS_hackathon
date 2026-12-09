// Serves the built web app (web/dist) with byte ranges, so rally videos can seek. No dependencies.
//   node server/static.mjs [dir] [port]      defaults: web/dist, 5190 (listens on 127.0.0.1 only)
// On the B70 cloud instance the page is reached through Jupyter's proxy (/<n>/proxy/5190/), which strips the
// prefix before the request gets here, so files are served from the root.
// The gateway imports sendFile from here to serve a player's own uploaded match data and clips (agent/src/perception.js)
// the same way, after its ownership check; the server below only starts when this file is run itself.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm", ".bin": "application/octet-stream", ".onnx": "application/octet-stream",
  ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".txt": "text/plain" };

// How long a browser may keep a file without asking again. The build's /assets/ names carry a content hash, so they
// never change; the landing films, thumbnails and the front page's styles (/media/, /taste/) keep their names when
// they are replaced, so they get a day (an hour for the styles) and are refreshed in the background after that.
// Everything else, the HTML first, is asked about on every visit, which the validators below make a cheap 304.
function cacheFor(rel) {
  if (rel.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (rel.startsWith("/media/")) return "public, max-age=86400, stale-while-revalidate=604800";
  if (rel.startsWith("/taste/")) return "public, max-age=3600, stale-while-revalidate=86400";
  return "no-cache";
}

// The validators: an ETag from the size and modification time (no hashing, so a 2 MB film costs one stat) and the
// Last-Modified date. Caddy's compression may add a suffix to the tag it passes on ("…-gzip"), so a request's
// If-None-Match is matched on the tag's core.
const etagOf = (st) => `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
function fresh(req, etag, st) {
  const inm = req.headers["if-none-match"];
  if (inm) return inm.trim() === "*" || inm.includes(etag.slice(1, -1));
  const ims = Date.parse(req.headers["if-modified-since"] || "");
  return !Number.isNaN(ims) && Math.floor(st.mtimeMs / 1000) <= Math.floor(ims / 1000);
}

// A player's uploaded match (ids u-YYYYMMDD-<hex>, agent/src/perception.js) is never a public file: its data, clips and
// highlights are served by the gateway to their owner only. Copies an older gateway left in the web folder are not
// served either.
const PRIVATE = /^\/(?:data\/m|media\/rallies|data\/highlights|media\/highlights)\/u-\d{8}-/;

function serve(req, res, root) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }); return res.end(); }
  // A malformed escape (/%FF) makes decodeURIComponent throw: that is the client's mistake, not a reason to stop.
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400); return res.end("bad request"); }
  if (rel.includes("\0")) { res.writeHead(400); return res.end("bad request"); }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(root, path.normalize(rel));
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (PRIVATE.test(path.posix.normalize(rel))) { res.writeHead(404); return res.end("not found"); }
  sendFile(req, res, file, cacheFor(rel));
}

// One file with validators and byte ranges, or a 404 when it is not a file. cache: its cache-control header.
export function sendFile(req, res, file, cache = "no-cache") {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end("not found"); }
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    const etag = etagOf(st), head = { "cache-control": cache, etag, "last-modified": st.mtime.toUTCString(), "accept-ranges": "bytes" };
    if (fresh(req, etag, st)) { res.writeHead(304, head); return res.end(); }
    const send = (opts) => {
      if (req.method === "HEAD") return res.end();
      // a file removed or unreadable halfway: drop the connection rather than leave it hanging
      fs.createReadStream(file, opts).on("error", () => res.destroy()).pipe(res);
    };
    // If-Range: a range is only valid against the same version of the file; otherwise send it whole
    const ifRange = req.headers["if-range"];
    const m = (!ifRange || ifRange.includes(etag.slice(1, -1)) || ifRange === head["last-modified"]) && /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (m && (m[1] || m[2])) {
      const start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, "content-type": type, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${st.size}` });
      return send({ start, end });
    }
    res.writeHead(200, { ...head, "content-type": type, "content-length": st.size });
    send();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const ROOT = path.resolve(process.argv[2] || "web/dist");
  const PORT = +(process.argv[3] || process.env.WEB_PORT || 5190);
  http.createServer((req, res) => {
    // last resort: whatever one request does wrong, answer it with a 500 and keep serving everyone else
    try { serve(req, res, ROOT); } catch (e) {
      console.error("static:", req.url, e?.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  }).listen(PORT, "127.0.0.1", () => console.log(`web app ${ROOT} on http://127.0.0.1:${PORT}`));

  // and for an error outside the request callback (a stream event, a timer): log it, do not let it stop the server
  process.on("uncaughtException", (e) => console.error("static: uncaught", e?.stack || e));
}
