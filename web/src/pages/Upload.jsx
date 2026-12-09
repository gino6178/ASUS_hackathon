import { useEffect, useRef, useState } from "react";
import { go } from "../App.jsx";
import CourtCalib from "../components/CourtCalib.jsx";
import { tr } from "../lang.js";
import { pick, useLang } from "../i18n.js";
import { useAccount } from "../account.js";

const fmtSize = (b) => (b > 1e9 ? (b / 1e9).toFixed(2) + " GB" : (b / 1e6).toFixed(1) + " MB");
// the gateway's limits (agent/src/perception.js): an account uploads up to 2 GB, a guest (the demo) up to 300 MB
const MB = 2 ** 20, CAP = { account: 2048 * MB, guest: 300 * MB };

// The court's lines in metres, drawn onto a frame of the video through the homography of the calibration's four
// corners (the model, the lines and the 4-point solve as in CourtCalib.jsx).
const CW = 6.1, CL = 13.4;
const MODEL = [[0, 0], [CW, 0], [CW, CL], [0, CL]]; // far-left, far-right, near-right, near-left
const LINES = [
  [[0, 0], [CW, 0]], [[0, CL], [CW, CL]], [[0, 0], [0, CL]], [[CW, 0], [CW, CL]], [[.46, 0], [.46, CL]], [[CW - .46, 0], [CW - .46, CL]],
  [[0, .76], [CW, .76]], [[0, CL - .76], [CW, CL - .76]], [[0, 4.72], [CW, 4.72]], [[0, 8.68], [CW, 8.68]],
  [[CW / 2, 0], [CW / 2, 4.72]], [[CW / 2, 8.68], [CW / 2, CL]],
];
function homography(src, dst) {
  const A = [], b = [];
  src.forEach(([X, Y], i) => {
    const [u, v] = dst[i];
    A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]); b.push(u);
    A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]); b.push(v);
  });
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
  }
  return [...b.map((x, i) => x / A[i][i]), 1];
}
const apply = (H, [X, Y]) => { const w = H[6] * X + H[7] * Y + H[8]; return [(H[0] * X + H[1] * Y + H[2]) / w, (H[3] * X + H[4] * Y + H[5]) / w]; };
// the area of the court's outline as a share of the picture (corners in 0..1 of the frame)
const areaOf = (c) => Math.abs(c.reduce((a, [x, y], i) => { const [x2, y2] = c[(i + 1) % c.length]; return a + x * y2 - x2 * y; }, 0)) / 2;

// The filming guide: where the phone goes, in three short lines and a small top view of the court.
function Guide({ l }) {
  return (
    <section className="panel">
      <h2 className="panel-h">{pick({ en: "How to film", zh: "怎麼拍" }, l)}</h2>
      <div style={{ display: "grid", gridTemplateColumns: "56px 1fr", gap: 12, alignItems: "start" }}>
        <svg viewBox="0 0 56 96" width="56" height="96" aria-hidden="true" style={{ color: "var(--ink-3)" }}>
          <rect x="12" y="6" width="32" height="70" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <line x1="12" y1="41" x2="44" y2="41" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2" />
          <path d="M28 84 L8 8 M28 84 L48 8" stroke="var(--warn)" strokeWidth="1" opacity=".7" fill="none" />
          <rect x="21" y="81" width="14" height="8" rx="2" fill="var(--warn)" />
        </svg>
        <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
          <li>{pick({ en: "Put the phone behind a baseline, up high (a tripod or the stand), with the whole court in the picture.", zh: "手機放在底線後方、架高（用腳架或站在看台），整個球場都要入鏡。" }, l)}</li>
          <li>{pick({ en: "Film in landscape: turn the phone sideways.", zh: "橫向拍攝：把手機轉成橫的。" }, l)}</li>
          <li>{pick({ en: "Keep it still: no zooming or moving the phone during the match.", zh: "固定不動：比賽中不要縮放或移動手機。" }, l)}</li>
        </ul>
      </div>
    </section>
  );
}

// A still from the picked file with the court outline the analysis will use (the calibration's corners) drawn on it,
// and what to fix before uploading: a portrait video, a court too small, or a court cut off by the frame.
function Framing({ meta, calib, l }) {
  const cv = useRef(null);
  const [still, setStill] = useState(null);
  useEffect(() => { // one frame, a second in (or a third of a short clip), read on this device
    const v = document.createElement("video");
    let alive = true;
    v.muted = true; v.preload = "auto"; v.playsInline = true; v.src = meta.url;
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 3) / 3); };
    v.onseeked = () => {
      if (!alive || !v.videoWidth) return;
      const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0); setStill(c);
    };
    return () => { alive = false; v.removeAttribute("src"); v.load(); };
  }, [meta.url]);
  useEffect(() => {
    const c = cv.current; if (!c || !still) return;
    const w = c.clientWidth || 320, h = Math.round((w * still.height) / still.width);
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.drawImage(still, 0, 0, w, h);
    // in the warning yellow, so the outline stands out from the court's own white lines
    const mark = getComputedStyle(c).getPropertyValue("--warn").trim() || "#f2c14e";
    if (calib?.corners?.length === 4) { // the court's lines, in this canvas's pixels
      const H = homography(MODEL, calib.corners.map(([x, y]) => [x * w, y * h]));
      ctx.beginPath(); calib.corners.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h))); ctx.closePath();
      ctx.globalAlpha = 0.18; ctx.fillStyle = mark; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = 2; ctx.strokeStyle = mark;
      ctx.beginPath();
      for (const [a, b] of LINES) { const [x1, y1] = apply(H, a), [x2, y2] = apply(H, b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
    }
  }, [still, calib]);
  const portrait = meta.height > meta.width;
  const corners = calib?.corners;
  const out = corners?.some(([x, y]) => x < 0 || x > 1 || y < 0 || y > 1);
  const small = corners && !out && areaOf(corners) < 0.12;
  return (
    <section className="panel">
      <h2 className="panel-h">{pick({ en: "Framing", zh: "取景檢查" }, l)}</h2>
      <canvas ref={cv} style={{ width: "100%", display: "block", borderRadius: 6, background: "#000" }}
        aria-label={pick({ en: "A frame of your video with the court outline", zh: "影片中的一格畫面，疊上球場輪廓" }, l)} role="img" />
      <p className="muted small" style={{ marginBottom: 0 }}>{pick({ en: "The outline is the court the analysis will use. If it is off, drag the corners in Court calibration below.", zh: "輪廓就是分析會用的球場。若有偏差，請在下方「球場校正」拖動四個角。" }, l)}</p>
      {portrait && <p className="err" role="alert">{pick({ en: "This video is portrait. The analysis needs the whole width of the court: film in landscape.", zh: "這部影片是直向的。分析需要看到整個球場的寬度：請橫向拍攝。" }, l)}</p>}
      {out && <p className="err">{pick({ en: "Part of the court is outside the picture: film from further back or higher so all four corners show.", zh: "部分球場在畫面外：請退後或架高一點，讓四個角都入鏡。" }, l)}</p>}
      {small && <p className="err">{pick({ en: "The court looks small in the picture: film from closer next time.", zh: "球場在畫面中偏小：下次請靠近一點拍攝。" }, l)}</p>}
    </section>
  );
}

// Reads the file locally (object URL) to get its duration and resolution; on "Analyse" it goes to the
// perception worker (Processing.jsx).
function probe(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata"; v.muted = true; v.src = url;
    v.onloadedmetadata = () => resolve({ file, url, name: file.name, size: file.size, duration: v.duration, width: v.videoWidth, height: v.videoHeight });
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error(tr("This file could not be opened as a video."))); };
  });
}

export default function Upload({ onVideo }) {
  const l = useLang();
  const signedIn = !!useAccount().user;
  const cap = signedIn ? CAP.account : CAP.guest;
  const input = useRef(null);
  const [drag, setDrag] = useState(false);
  const [err, setErr] = useState("");
  const [meta, setMeta] = useState(null);
  const [opts, setOpts] = useState({ player: "near", hand: "right", level: "club" });
  const [calib, setCalib] = useState(null);
  const [cal, setCal] = useState(false); // calibration opens by itself once a video is chosen
  useEffect(() => { if (meta) setCal(true); }, [meta]);

  async function take(file) {
    setErr("");
    if (!file) return;
    if (!file.type.startsWith("video/")) return setErr(tr("Please choose a video file (MP4, MOV or WebM)."));
    if (file.size > cap) return setErr(pick({ en: `This video is ${fmtSize(file.size)}, over the ${fmtSize(cap)} limit.${signedIn ? "" : " Sign in to upload up to 2 GB."}`,
      zh: `這部影片 ${fmtSize(file.size)}，超過 ${fmtSize(cap)} 的上限。${signedIn ? "" : "登入後最多可上傳 2 GB。"}` }, l));
    try { setMeta(await probe(file)); } catch (e) { setErr(e.message); }
  }

  return (
    <div className="page upload">
      <header className="report-head">
        <div>
          <span className="tag">{tr("New analysis")}</span>
          <h1 className="h1">{tr("Add a match video")}</h1>
        </div>
      </header>

      <div className="upload-grid">
        <label
          className={`drop ${drag ? "drag" : ""} ${meta ? "has" : ""}`} tabIndex={meta ? -1 : 0} aria-label={meta ? undefined : tr("Choose a match video")}
          onKeyDown={(e) => { if (!meta && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); input.current.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); take(e.dataTransfer.files[0]); }}
        >
          <input ref={input} type="file" accept="video/*" onChange={(e) => take(e.target.files[0])} hidden />
          {meta ? (
            <video src={meta.url} muted playsInline controls className="drop-preview" />
          ) : (
            <div className="drop-empty">
              <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 32V10m0 0-8 8m8-8 8 8M8 34v4a2 2 0 0 0 2 2h28a2 2 0 0 0 2-2v-4" /></svg>
              <b>{tr("Choose a match video")}</b>
              <span>MP4 · MOV · WebM · MKV</span>
            </div>
          )}
        </label>

        <aside className="upload-side">
          <section className="panel">
            <h2 className="panel-h">{tr("File")}</h2>
            {meta ? (
              <dl className="kv">
                <div><dt>{pick({ en: "Name", zh: "檔名" })}</dt><dd title={meta.name}>{meta.name}</dd></div>
                <div><dt>{tr("Length")}</dt><dd>{Math.floor(meta.duration / 60)}:{String(Math.round(meta.duration % 60)).padStart(2, "0")}</dd></div>
                <div><dt>{tr("Resolution")}</dt><dd>{meta.width} × {meta.height}</dd></div>
                <div><dt>{tr("Size")}</dt><dd>{fmtSize(meta.size)}</dd></div>
              </dl>
            ) : <p className="muted small">{tr("No file yet.")}</p>}
            {err && <p className="err" role="alert">{err}</p>}
            <p className="muted small" style={{ marginBottom: 0 }}>{signedIn ? pick({ en: "Up to 2 GB. Uploads are kept for 30 days, visible to you only.", zh: "最多 2 GB。上傳的影片保留 30 天，只有你看得到。" }, l)
              : pick({ en: "Up to 300 MB as a guest (sign in for up to 2 GB). Uploads are kept for 30 days, visible to you only.", zh: "訪客最多 300 MB（登入後最多 2 GB）。上傳的影片保留 30 天，只有你看得到。" }, l)}</p>
          </section>

          {meta ? <Framing meta={meta} calib={calib} l={l} /> : <Guide l={l} />}

          <section className="panel">
            <h2 className="panel-h">{tr("Player")}</h2>
            <div className="seg" role="radiogroup" aria-label={tr("Player")}>
              {[["near", tr("Near")], ["far", tr("Far")]].map(([k, l]) => (
                <button key={k} role="radio" aria-checked={opts.player === k} onClick={() => setOpts({ ...opts, player: k })}>{l}</button>
              ))}
            </div>
            <div className="seg" role="radiogroup" aria-label={tr("Handedness")}>
              {[["right", tr("Right-handed")], ["left", tr("Left-handed")]].map(([k, l]) => (
                <button key={k} role="radio" aria-checked={opts.hand === k} onClick={() => setOpts({ ...opts, hand: k })}>{l}</button>
              ))}
            </div>
            <div className="seg" role="radiogroup" aria-label={tr("Level")}>
              {[["club", tr("Club")], ["school", tr("School team")], ["elite", tr("Elite")]].map(([k, l]) => (
                <button key={k} role="radio" aria-checked={opts.level === k} onClick={() => setOpts({ ...opts, level: k })}>{l}</button>
              ))}
            </div>
          </section>

          <button className="btn primary wide" disabled={!meta} onClick={() => onVideo({ ...meta, ...opts, calib })}>{tr("Analyse")}</button>
          <button className="btn ghost wide" onClick={() => { onVideo(null); }}>{tr("Sample match")}</button>
        </aside>
      </div>

      <details className="disclose calib-panel" open={cal} onToggle={(e) => setCal(e.currentTarget.open)}>
        <summary>{tr("Court calibration")}</summary>
        <div className="disclose-body">
          {cal && <CourtCalib key={meta ? meta.url : "sample"} src={meta ? meta.url : import.meta.env.BASE_URL + "media/sample_rally.mp4"} onChange={setCalib} />}
        </div>
      </details>
    </div>
  );
}
