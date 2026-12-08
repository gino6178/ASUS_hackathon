import { useEffect, useRef, useState } from "react";
import { go } from "../App.jsx";
import CourtCalib from "../components/CourtCalib.jsx";
import { tr } from "../lang.js";
import { pick } from "../i18n.js";

const fmtSize = (b) => (b > 1e9 ? (b / 1e9).toFixed(2) + " GB" : (b / 1e6).toFixed(1) + " MB");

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
              <span>MP4 · MOV · WebM</span>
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
          </section>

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
