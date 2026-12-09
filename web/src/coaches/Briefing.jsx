import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion, scrollBehavior } from "../hooks.js";
import { tr, isZh } from "../lang.js";
import { shotName, zoneName } from "../player/terms.js";

// Helpers for the briefings, which are built at render time from analysis.js numbers (whose own text stays English
// for the gateway). In English they give exactly the old wording; in Chinese the glossary terms.
export const shotLc = (t) => (t == null ? "" : isZh() ? shotName(t) : String(t).toLowerCase());
export const zoneT = (z) => (isZh() ? zoneName(z) : z);
// A sore joint in the player's memory, written in English or Chinese (the demo note is 「週日練完右膝痠痛…」 in zh): the
// test, a retrieval query that finds it in either language (memory.js matches words and CJK character pairs; "body" is
// the note's kind), and which side it is on.
export const JOINT = /knee|ankle|膝|踝/i;
export const JOINT_QUERY = "body knee ankle injury sore jump 右膝 左膝 膝蓋 腳踝 痠痛 受傷 跳躍";
export const jointSide = (text) => (/right knee|右膝/i.test(text) ? "right" : /left knee|左膝/i.test(text) ? "left" : null);
export const counted = (label, n) => (isZh() ? `${label}（${n}）` : `${label} (${n})`);
export const listT = (arr, and) => (isZh() ? arr.join(and ? "和" : "、") : arr.join(and ? " and " : ", "));
// analysis.js shotQuality() notes ("apex 3.91 m, taken 0.8 m from the baseline") in the interface language
const NOTES = [
  [/(\d+) km\/h off a ([\d.]+) m contact, descending (-?\d+)°/, "初速 $1 km/h，擊球點高 $2 m，下壓 $3°"],
  [/apex ([\d.]+) m, taken ([\d.]+) m from the baseline/, "最高點 $1 m，落點離底線 $2 m"],
  [/lands ([\d.]+) m from the net/, "落點距網 $1 m"],
  [/(\d+) cm over the tape/, "過網 $1 cm"],
  [/net crossing not tracked/, "未測到過網高度"],
  [/([\d.]+) m from the net/, "距網 $1 m"],
  [/([\d.]+) s in the air/, "飛行 $1 秒"],
  [/^flat/, "平飛"],
  [/(\d+) km\/h, apex ([\d.]+) m/, "初速 $1 km/h，最高點 $2 m"],
];
export function noteT(note) {
  if (!isZh() || !note) return note;
  let s = note;
  for (const [re, to] of NOTES) s = s.replace(re, to);
  return s.replace(/, /g, "，");
}

// Reveals the coach's messages one at a time and reports how many are shown, so the visual can follow along.
// With reduced motion the whole briefing is shown at once.
export function useTyping(messages, key) {
  const [shown, setShown] = useState(0);
  useEffect(() => { setShown(prefersReducedMotion() ? messages.length : 0); }, [key]);
  useEffect(() => {
    if (shown >= messages.length) return;
    const id = setTimeout(() => setShown((n) => n + 1), shown === 0 ? 600 : 1700);
    return () => clearTimeout(id);
  }, [shown, messages.length, key]);
  return [shown, setShown];
}

// onTyping(true | false): whether the coach is still talking, so the page can animate its avatar only meanwhile
export default function Briefing({ coach, messages, shown, onReplay, memoryHits, onTyping }) {
  const box = useRef(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: scrollBehavior() }); }, [shown]);
  const typing = shown < messages.length;
  useEffect(() => { onTyping?.(typing); }, [typing]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="briefing">
      {memoryHits.length > 0 && (
        <div className="mem-used">
          <span className="tag">{tr("From your memory")}</span>
          {memoryHits.map(({ m, score }) => <span key={m.id} className="mem-chip" title={tr("relevance {score}", { score: score.toFixed(2) })}>{m.text}</span>)}
        </div>
      )}
      <div className="brief-chat" ref={box} aria-live="polite" aria-relevant="additions">
        {messages.slice(0, shown).map((m, i) => (
          <div key={i} className={`brief-msg ${i === shown - 1 ? "now" : ""}`}>
            {m.title && <b>{m.title}</b>}
            <p>{m.text}</p>
          </div>
        ))}
        {typing && <div className="brief-msg typing" aria-hidden="true"><p className="dots"><i /><i /><i /></p></div>}
      </div>
      <div className="brief-foot">
        <button className="btn ghost sm" onClick={onReplay} disabled={typing}>{tr("Replay briefing")}</button>
      </div>
    </div>
  );
}
