import { useEffect, useRef, useState } from "react";
import { AGENT_URL } from "../agent.js";
import { go } from "../App.jsx";
import { claimUpload } from "../player/me.js";
import { tr } from "../lang.js";
import { pick } from "../i18n.js";
import { Stats, Stat } from "../components/Stat.jsx";

// messages from the gateway and the perception worker are English: known ones are shown in the interface language
const SERVER = [
  [/^video larger than (\d+) MB$/, (m) => tr("video larger than {n} MB", { n: m[1] })], [/^upload interrupted$/, () => tr("upload interrupted")],
  [/^empty upload$/, () => tr("empty upload")], [/^no such job$/, () => tr("no such job")],
  [/^publishing the results: (.*)$/, (m) => tr("publishing the results: {e}", { e: m[1] })], [/^rally (\d+) of (\d+)$/, (m) => tr("rally {a} of {b}", { a: m[1], b: m[2] })],
  // the upload's checks and the queue (agent/src/perception.js)
  [/^not a video file \(MP4, MOV, WebM or MKV\)$/, () => pick({ en: "This file is not a video (MP4, MOV, WebM or MKV).", zh: "這個檔案不是影片（MP4、MOV、WebM 或 MKV）。" })],
  [/^the station's disk is nearly full/, () => pick({ en: "The station's disk is nearly full, so uploads are paused. Please try again later.", zh: "工作站的硬碟空間快滿了，暫停接受上傳。請稍後再試。" })],
  [/^you already have (\d+) videos waiting/, (m) => pick({ en: `You already have ${m[1]} videos waiting. Please wait until they are analysed.`, zh: `你已有 ${m[1]} 部影片在排隊，請等它們分析完成。` })],
  [/^the analysis stopped without finishing$/, () => pick({ en: "The analysis stopped without finishing.", zh: "分析中途停止，沒有完成。" })],
  [/^the analysis stopped \(the station restarted\)$/, () => pick({ en: "The analysis stopped because the station restarted.", zh: "工作站重新啟動，分析因此中斷。" })],
  [/^saving the upload: (.*)$/, (m) => pick({ en: `Saving the upload failed: ${m[1]}`, zh: `儲存上傳的影片失敗：${m[1]}` })],
];
const serverText = (t) => { for (const [re, f] of SERVER) { const m = re.exec(t ?? ""); if (m) return f(m); } return t; };

// The sample (no file chosen): the stages are timed playback, then the precomputed sample opens.
const STAGES = [
  ["Decode video", 900],
  ["Track the shuttle (2D)", 1500],
  ["Reconstruct the 3D flight", 2500],
  ["Detect hits & strokes", 900],
  ["Locate players", 900],
  ["Build the match database", 700],
  ["Brief the coaching agents", 800],
];

// A chosen video: sent to the perception worker (gateway /api/perception, one job at a time); the stages
// and progress are the worker's own, and the analysed match opens when it is done.
function useJob(video) {
  const [st, setSt] = useState({ state: "upload", p: 0 });
  useEffect(() => {
    if (!video?.file) return;
    let stop = false, timer;
    const q = new URLSearchParams({ name: video.name });
    if (video.calib?.corners) q.set("corners", JSON.stringify(video.calib.corners.map((c) => c.map((v) => +v.toFixed(4)))));
    const x = new XMLHttpRequest();
    x.open("POST", `${AGENT_URL}/api/perception?${q}`);
    x.upload.onprogress = (e) => { if (e.lengthComputable) setSt({ state: "upload", p: e.loaded / e.total }); };
    x.onerror = () => setSt({ state: "failed", error: tr("Analysis unavailable") });
    x.onload = () => {
      let j = {};
      try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status !== 200) return setSt({ state: "failed", error: j.error || tr("gateway {s}", { s: x.status }) });
      claimUpload(j.id, video); // it is one of this player's matches (account, or this browser for a guest)
      const poll = async () => {
        if (stop) return;
        try {
          const s = await fetch(`${AGENT_URL}/api/perception/${j.id}`).then((r) => r.json());
          setSt(s);
          if (s.state === "done") return go(s.open);
          if (s.state === "failed") return;
        } catch { /* station busy or restarting: try again */ }
        timer = setTimeout(poll, 1500);
      };
      poll();
    };
    x.send(video.file);
    return () => { stop = true; clearTimeout(timer); if (x.readyState < 4) x.abort(); };
  }, [video]);
  return st;
}

export default function Processing({ video, onDone }) {
  const real = !!video?.file;
  const [k, setK] = useState(0);
  const [p, setP] = useState(0);
  const canvas = useRef(null);
  const vid = useRef(null);
  const total = STAGES.reduce((a, s) => a + s[1], 0);
  const job = useJob(real ? video : null);

  useEffect(() => {
    if (real) return;
    let raf, start = performance.now();
    const tick = (t) => {
      const el = t - start;
      let acc = 0, i = 0;
      while (i < STAGES.length && el > acc + STAGES[i][1]) acc += STAGES[i++][1];
      setK(i); setP(Math.min(1, el / total));
      if (i >= STAGES.length) { setTimeout(onDone, 500); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // stage titles: the worker's own after the upload ([key, title, detail]), or the sample's timed playback
  const stages = real ? [["upload", "Upload"], ...(job.stages || [])].map((s) => s[1]) : STAGES.map((s) => s[0]);
  const ki = real ? (job.state === "upload" ? 0 : job.state === "done" ? stages.length : Math.max(1, (job.stages || []).findIndex((s) => s[0] === job.stage) + 1)) : k;
  const pp = real ? (job.state === "upload" ? job.p * 0.1 : job.state === "done" ? 1 : 0.1 + 0.9 * (Math.max(0, ki - 1) + (job.p || 0)) / Math.max(1, stages.length - 1)) : p;

  // scan-line effect over the user's own frames (or the sample clip)
  useEffect(() => {
    const v = vid.current, c = canvas.current;
    if (!v || !c) return;
    const ctx = c.getContext("2d");
    let raf;
    const draw = () => {
      if (v.readyState >= 2) {
        c.width = c.clientWidth; c.height = c.clientHeight;
        ctx.drawImage(v, 0, 0, c.width, c.height);
        const y = ((performance.now() / 1400) % 1) * c.height;
        const g = ctx.createLinearGradient(0, y - 60, 0, y);
        g.addColorStop(0, "rgba(242,230,201,0)"); g.addColorStop(1, "rgba(242,230,201,.35)");
        ctx.fillStyle = g; ctx.fillRect(0, y - 60, c.width, 60);
        ctx.fillStyle = "rgba(242,230,201,.9)"; ctx.fillRect(0, y, c.width, 1.5);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const src = video?.url ?? import.meta.env.BASE_URL + "media/sample_rally.mp4";
  return (
    <div className="page processing">
      <header className="sec-head">
        <h1 className="h1">{video ? video.name : tr("Sample match")}</h1>
      </header>
      {real && job.state !== "failed" && (job.state === "queued" || !!job.elapsed) && (
        <Stats className="proc-stats">
          {job.state === "queued" && <Stat v={job.position} l={tr("Ahead in queue")} />}
          {!!job.elapsed && <Stat v={Math.round(job.elapsed)} u="s" l={tr("Elapsed")} />}
        </Stats>
      )}
      {real && job.state !== "failed" && job.msg && <p className="proc-msg mono">{serverText(job.msg)}</p>}
      {job.state === "failed" && real && (
        <div className="notice proc-err" role="alert"><b>{tr("Analysis failed")}</b> <span>{serverText(job.error)}</span>
          <span className="proc-err-btns"><button className="btn primary sm" onClick={() => go("analyze")}>{tr("Retry")}</button> <button className="btn ghost sm" onClick={onDone}>{tr("Sample match")}</button></span></div>
      )}
      <div className="proc-grid">
        <div className="proc-view">
          <video ref={vid} src={src} muted autoPlay loop playsInline className="sr-video" />
          <canvas ref={canvas} className="proc-canvas" aria-hidden="true" />
          <div className="proc-bar"><i style={{ "--p": pp }} /></div>
          <span className="proc-pct mono">{Math.round(pp * 100)}%</span>
        </div>
        <ol className="stages">
          {stages.map((h, i) => (
            <li key={h} className={i < ki ? "done" : i === ki ? "run" : ""}>
              <span className="st-dot" aria-hidden="true" />
              <div><b>{tr(h)}</b></div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
