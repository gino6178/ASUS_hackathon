// Load simulation: can scheduling keep live coaching fast when thousands of players hit the B70 at once?
// Two kinds of LLM work share one vLLM server:
//   interactive  a player asks a coach (chat, voice): ~1.5K tokens in, ~120 out, someone is waiting for it
//   background   proactive messages the gateway sends on a clock (07:00 reminder, pre-session meal advice,
//                21:00 check-in): ~2K in, ~250 out. By default every player's reminder fires in the same minute.
// One scenario per run; prints a JSON summary (and per-request rows with ROWS=1).
//   node server/loadsim.mjs '{"name":"fcfs-burst","bgN":400,"bgConc":0,"bgPrio":0,"intPrio":0,"lambda":0.7,"duration":240}'
//     bgN       background jobs released in the window       bgConc  0 = all at t=0 (burst), K = at most K in flight
//     bgPrio / intPrio  vLLM request priority (lower runs first; needs --scheduling-policy priority)
//     lambda    interactive arrivals per second (Poisson)     duration  seconds of interactive traffic
import http from "node:http";

const C = { name: "run", bgN: 400, bgConc: 0, bgPrio: 0, intPrio: 0, lambda: 0.7, duration: 240, seed: 7,
  intIn: 1500, intOut: 120, bgIn: 2000, bgOut: 250, host: "127.0.0.1", port: 8000, model: "qwen3-8b", ...JSON.parse(process.argv[2] || "{}") };

let s = C.seed >>> 0; // mulberry32, so every scenario sees the same arrivals
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const WORDS = "the player court shot net smash clear drop rally serve return backhand forehand footwork speed recover base corner lift push block drive pressure rhythm stamina knee ankle warm cool plan week session match game point lost won score coach drill train tired heavy fast slow early late high low deep short wide body angle wrist grip balance split step jump land lunge reach rear front side cross straight line tempo attack defend".split(" ");
const text = (n) => Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(" ");

const t0 = performance.now(), now = () => (performance.now() - t0) / 1000;
const rows = [];

function ask(kind, prio, nIn, nOut) {
  const body = JSON.stringify({ model: C.model, messages: [{ role: "user", content: text(nIn) }], max_tokens: nOut, ignore_eos: true,
    temperature: 0.7, stream: true, stream_options: { include_usage: true }, priority: prio });
  const r = { kind, submit: now(), ttft: null, end: null, inTok: null, outTok: null, ok: false };
  rows.push(r);
  return new Promise((done) => {
    const req = http.request({ host: C.host, port: C.port, path: "/v1/chat/completions", method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (res) => {
      let buf = "";
      res.on("data", (d) => {
        buf += d; let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:") || line === "data: [DONE]") continue;
          try {
            const j = JSON.parse(line.slice(5));
            if (r.ttft === null && j.choices?.[0]?.delta?.content) r.ttft = now() - r.submit;
            if (j.usage) { r.inTok = j.usage.prompt_tokens; r.outTok = j.usage.completion_tokens; }
          } catch {}
        }
      });
      res.on("end", () => { r.end = now(); r.ok = res.statusCode === 200 && r.outTok > 0; done(r); });
    });
    req.on("error", (e) => { r.end = now(); r.err = String(e.message); done(r); });
    req.end(body);
  });
}

// interactive: Poisson arrivals over the window
const arrivals = []; for (let t = -Math.log(1 - rnd()) / C.lambda; t < C.duration; t += -Math.log(1 - rnd()) / C.lambda) arrivals.push(t);
const jobs = arrivals.map((t) => new Promise((ok) => setTimeout(() => ask("interactive", C.intPrio, C.intIn, C.intOut).then(ok), t * 1000)));

// background: all at once, or a pool of at most bgConc in flight
if (C.bgConc > 0) {
  let next = 0;
  const worker = async () => { while (next < C.bgN) { next++; await ask("background", C.bgPrio, C.bgIn, C.bgOut); } };
  jobs.push(...Array.from({ length: Math.min(C.bgConc, C.bgN) }, worker));
} else for (let i = 0; i < C.bgN; i++) jobs.push(ask("background", C.bgPrio, C.bgIn, C.bgOut));

await Promise.all(jobs);

const pct = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(2) : null; };
const sum = (xs) => xs.length ? { n: xs.length, mean: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2), p50: pct(xs, 0.5), p90: pct(xs, 0.9), p99: pct(xs, 0.99), max: pct(xs, 1) } : null;
const it = rows.filter((r) => r.kind === "interactive" && r.ok), bg = rows.filter((r) => r.kind === "background" && r.ok);
const outTok = rows.reduce((a, r) => a + (r.outTok || 0), 0), wall = Math.max(...rows.map((r) => r.end));
const out = {
  config: C, wall_s: +wall.toFixed(1), failed: rows.filter((r) => !r.ok).length,
  output_tok_per_s: +(outTok / wall).toFixed(1),
  interactive: { ttft_s: sum(it.map((r) => r.ttft)), e2e_s: sum(it.map((r) => r.end - r.submit)),
    e2e_under_10s: +(it.filter((r) => r.end - r.submit <= 10).length / Math.max(1, it.length)).toFixed(3),
    ttft_under_1s: +(it.filter((r) => r.ttft <= 1).length / Math.max(1, it.length)).toFixed(3), avg_in_tokens: Math.round(it.reduce((a, r) => a + r.inTok, 0) / Math.max(1, it.length)) },
  background: { done: bg.length, makespan_s: bg.length ? +Math.max(...bg.map((r) => r.end)).toFixed(1) : null, jobs_per_s: bg.length ? +(bg.length / Math.max(...bg.map((r) => r.end))).toFixed(2) : null,
    e2e_s: sum(bg.map((r) => r.end - r.submit)), avg_in_tokens: Math.round(bg.reduce((a, r) => a + r.inTok, 0) / Math.max(1, bg.length)) },
};
if (process.env.ROWS === "1") out.rows = rows;
console.log(JSON.stringify(out, null, 2));
