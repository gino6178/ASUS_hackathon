import { useEffect, useRef, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { voiceWarm, transcribe } from "./api.js";
import Icon from "../components/Icon.jsx";

// The mic in the chat box: tap, speak, tap again. The clip goes to the station's speech model (POST
// /api/voice/transcribe) and the words land in the box for the player to check and send. The model is warmed as soon as
// the mic opens, since a cold one takes about 25 s.
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
const LIMIT = 30;
const ERR = {
  blocked: { en: "Mic blocked", zh: "麥克風被封鎖" }, none: { en: "No mic", zh: "找不到麥克風" }, long: { en: "Too long, 30 s max", zh: "太長，最多 30 秒" },
  busy: { en: "Voice busy, try again", zh: "語音忙碌，請再試" }, off: { en: "Voice unavailable", zh: "語音暫時無法使用" }, empty: { en: "Didn't catch that", zh: "沒聽清楚" },
};

export default function Mic({ onText }) {
  const l = useLang(), t = (o) => pick(o, l);
  const [phase, setPhase] = useState("idle"), [secs, setSecs] = useState(0), [err, setErr] = useState(null);
  const rec = useRef(null), timer = useRef(null), stream = useRef(null);
  useEffect(() => () => { clearInterval(timer.current); stream.current?.getTracks().forEach((x) => x.stop()); }, []);
  useEffect(() => { if (!err) return; const id = setTimeout(() => setErr(null), 4000); return () => clearTimeout(id); }, [err]);

  async function start() {
    setErr(null);
    if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return setErr("none");
    voiceWarm();
    try { stream.current = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { return setErr(e?.name === "NotFoundError" ? "none" : "blocked"); }
    const type = TYPES.find((x) => MediaRecorder.isTypeSupported?.(x)) || "";
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined), parts = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = async () => {
      clearInterval(timer.current); stream.current?.getTracks().forEach((x) => x.stop());
      const blob = new Blob(parts, { type: r.mimeType || type || "audio/webm" });
      if (blob.size < 1000) { setPhase("idle"); return setErr("empty"); }
      setPhase("sending");
      try { const words = (await transcribe(blob)).trim(); words ? onText(words) : setErr("empty"); }
      catch (e) { setErr(e.status === 413 ? "long" : e.status === 503 ? "busy" : e.status === 400 ? "empty" : "off"); }
      setPhase("idle");
    };
    rec.current = r; r.start(); setPhase("rec"); setSecs(0);
    const t0 = Date.now();
    timer.current = setInterval(() => { const s = (Date.now() - t0) / 1000; setSecs(s); if (s >= LIMIT) r.state === "recording" && r.stop(); }, 250);
  }
  const stop = () => rec.current?.state === "recording" && rec.current.stop();
  const on = phase === "rec";
  return (
    <>
      {err && <span className="mic-err" role="alert">{t(ERR[err])}</span>}
      {on && <span className="mic-time" aria-live="polite">{Math.floor(secs)}s</span>}
      <button type="button" className={`mic-btn ${on ? "on" : ""}`} aria-pressed={on} disabled={phase === "sending"} aria-busy={phase === "sending"}
        aria-label={on ? t({ en: "Stop", zh: "停止" }) : t({ en: "Speak", zh: "說話" })} onClick={on ? stop : start}>
        {phase === "sending" ? <i className="spin" aria-hidden="true" /> : <Icon name={on ? "pause" : "mic"} size={20} />}
      </button>
    </>
  );
}
