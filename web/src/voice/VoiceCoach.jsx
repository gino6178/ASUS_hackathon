import { useEffect, useRef, useState } from "react";
import { loadMatches } from "../match/analytics.js";
import { answer, examples } from "./intents.js";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { useTr, tr } from "../lang.js";
import { getLang } from "../i18n.js";

// Hands-free coach: tap the mic, ask a question, get a spoken answer and the view that shows it.
// Speech is recognised in the browser by Whisper tiny; no audio or text leaves the device.
let worker = null, seq = 0;
const pending = new Map();
function asr(audio) {
  if (!worker) {
    worker = new Worker(new URL("./whisper.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => { const cb = pending.get(e.data.id); if (cb) cb(e.data); };
  }
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, (msg) => {
      if (msg.status === "done" || msg.status === "ready") { pending.delete(id); resolve(msg); }
      if (msg.status === "error") { pending.delete(id); reject(new Error(msg.error)); }
    });
    worker.postMessage({ id, audio });
  });
}

async function toPcm(blob) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close();
  return buf.getChannelData(0);
}

function speak(text) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  // only on-device voices, so the answer is never sent to a cloud speech service; a Chinese voice for Chinese answers
  const zh = getLang() === "zh-TW", local = synth.getVoices().filter((x) => x.localService);
  const v = zh ? local.find((x) => /^zh[-_]TW/i.test(x.lang)) ?? local.find((x) => /^zh/i.test(x.lang)) : local.find((x) => /^en/i.test(x.lang));
  if (!v) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text); u.voice = v; u.rate = 1.05;
  synth.speak(u);
}

export default function VoiceCoach({ data }) {
  const t = useTr(); // lives in the top bar, outside the page: re-render on a language change
  const [open, setOpen] = useState(false);
  const [state, setState] = useState("idle"); // idle | listening | thinking
  const [log, setLog] = useState([]);
  const [typed, setTyped] = useState("");
  const [m, setM] = useState(null);
  const rec = useRef(null);
  useEffect(() => { loadMatches().then((d) => setM(d.matches[0])); }, []);
  const btn = useRef(null);
  // Escape closes the panel and gives focus back to the button that opened it
  useEffect(() => {
    if (!open) return;
    const key = (e) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [open]);

  const respond = (text, ms) => {
    if (!m || !data) return;
    const a = answer(text, { m, data });
    setLog((l) => [{ q: text, a: a.say, ms }, ...l].slice(0, 4));
    speak(a.say);
    if (a.go) go(a.go);
  };

  const transcribe = async (audio) => {
    setState("thinking");
    try {
      const r = await asr(audio);
      respond(r.text || tr("(nothing heard)"), r.ms);
    } catch (err) {
      setLog((l) => [{ q: tr("Speech model error"), a: String(err.message) }, ...l]);
    }
    setState("idle");
  };

  const toggle = async () => {
    if (state === "listening") { rec.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [], mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => { stream.getTracks().forEach((t) => t.stop()); transcribe(await toPcm(new Blob(chunks))); };
      rec.current = mr; mr.start(); setState("listening");
      setTimeout(() => mr.state === "recording" && mr.stop(), 8000);
    } catch {
      setLog((l) => [{ q: tr("Microphone unavailable"), a: "" }, ...l]);
    }
  };

  // test hook: transcribe an audio file (used to verify the offline pipeline without a microphone)
  useEffect(() => { window.__voiceFile = async (url) => transcribe(await toPcm(await (await fetch(url)).blob())); });

  return (
    <>
      <button ref={btn} className={`voice-btn ${state}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-label={t("Ask the voice coach")} title={t("Voice coach")}>
        <Icon name="mic" size={16} /><span className="lbl">{t("Ask")}</span>
      </button>
      {open && (
        <aside className="voice-panel" role="dialog" aria-label={t("Voice coach")}>
          <header><b>{t("Voice coach")}</b>
            <button className="icon-btn sm" aria-label={t("Close voice coach")} onClick={() => { setOpen(false); btn.current?.focus(); }}><Icon name="close" size={16} /></button></header>
          <button className={`voice-mic ${state}`} onClick={toggle} disabled={state === "thinking"}>
            <i />{state === "listening" ? t("Listening…") : state === "thinking" ? t("Transcribing…") : t("Speak")}
          </button>
          <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { respond(typed.trim()); setTyped(""); } }}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t("Type a question")} aria-label={t("Type a question")} />
          </form>
          {!log.length && <ul className="voice-ex">{examples().map((x) => <li key={x}><button onClick={() => respond(x)}>“{x}”</button></li>)}</ul>}
          {log.map((x, k) => (
            <div key={k} className="voice-turn" aria-live={k === 0 ? "polite" : undefined}>
              <p className="q">“{x.q}”</p>
              {x.a ? <p className="a">{x.a}</p> : null}
            </div>
          ))}
        </aside>
      )}
    </>
  );
}
