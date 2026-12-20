import { useEffect, useRef, useState } from "react";
import { memory, retrieve } from "../memory.js";
import { tr } from "../lang.js";
import { getLang } from "../i18n.js";
import { fmtDay } from "../dates.js";

const KINDS = [["note", "Note"], ["goal", "Goal"], ["body", "Body / injury"], ["routine", "Routine"], ["preference", "Preference"]];
// how the list is grouped: the things that change advice most come first
const GROUPS = [["body", "Body and injuries"], ["goal", "Goals"], ["routine", "Routine"], ["preference", "Preferences"], ["note", "Notes"], ["session", "Past sessions"]];

export default function Memory() {
  const [list, setList] = useState(memory.all());
  const [text, setText] = useState("");
  const [kind, setKind] = useState("note");
  const [q, setQ] = useState(() => tr("knee jump training"));
  const [undo, setUndo] = useState(null); // { m, at } the last deleted entry
  const [confirm, setConfirm] = useState(false);
  const timer = useRef(null);
  useEffect(() => memory.subscribe(setList), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hits = q.trim() ? retrieve(q, 3, list) : [];
  const groups = [...GROUPS, ...[...new Set(list.map((m) => m.kind))].filter((k) => !GROUPS.some(([g]) => g === k)).map((k) => [k, k])]
    .map(([k, l]) => [k, tr(l), list.filter((m) => m.kind === k)]).filter(([, , ms]) => ms.length);

  const remove = (m) => {
    const at = list.indexOf(m);
    memory.remove(m.id); setUndo({ m, at });
    clearTimeout(timer.current); timer.current = setTimeout(() => setUndo(null), 6000);
  };

  return (
    <div className="page memory">
      <header className="report-head">
        <div>
          <span className="tag">{tr("Behind the scenes")}</span>
          <h1 className="h1">{tr("Player memory")}</h1>
          <p className="page-lead">{tr("What the coaches remember about you, kept on this device, and how they look it up before they answer.")}</p>
        </div>
      </header>

      <div className="mem-grid">
        <div>
          <section className="panel">
            <h2 className="panel-h">{tr("Add a memory")}</h2>
            <label className="mem-label" htmlFor="mem-text">{tr("What should the coaches remember?")}</label>
            <textarea id="mem-text" value={text} onChange={(e) => setText(e.target.value)} rows={4}
              placeholder={tr("For example: my left knee hurts after jump training")} />
            <div className="mem-row">
              <div className="seg" role="radiogroup" aria-label={tr("Memory type")}>
                {KINDS.map(([k, l]) => <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{tr(l)}</button>)}
              </div>
              <button className="btn primary" disabled={!text.trim()} onClick={() => { memory.add(text, kind); setText(""); }}>{tr("Save")}</button>
            </div>
          </section>

          <details className="disclose">
            <summary>{tr("Test recall")}</summary>
            <div className="disclose-body">
              <input className="mem-q" value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Question to look up in memory")} />
              <ol className="mem-hits">
                {hits.map(({ m, score }) => <li key={m.id}><span className="mono">{score.toFixed(2)}</span>{m.text}</li>)}
                {!hits.length && <li className="muted">{tr("No matching memory.")}</li>}
              </ol>
            </div>
          </details>
        </div>

        <section className="panel">
          <div className="mem-head">
            <h2 className="panel-h">{tr("Memory")} <span className="h-count">{list.length}</span></h2>
            {confirm
              ? <span className="confirm-line">{tr("Reset to demo?")} <button className="link danger" onClick={() => { memory.reset(); setConfirm(false); }}>{tr("Reset")}</button> · <button className="link" onClick={() => setConfirm(false)}>{tr("Keep")}</button></span>
              : <button className="link" onClick={() => setConfirm(true)}>{tr("Reset to demo")}</button>}
          </div>
          {!list.length && <p className="empty-line">{tr("Nothing stored")}</p>}
          {groups.map(([k, label, ms]) => (
            <div key={k} className="mem-group">
              <h3><span className={`mem-kind k-${k}`}>{label}</span><span className="muted">{ms.length}</span></h3>
              <ul className="mem-list">
                {ms.map((m) => (
                  <li key={m.id}>
                    <p>{m.text}</p>
                    <span className="row-sub">{fmtDay(m.at, getLang())} · {tr(m.source)}</span>
                    <button className="icon-btn sm" aria-label={tr("Delete memory: {text}", { text: m.text })} onClick={() => remove(m)}>×</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>
      {undo && (
        <div className="toast" role="status">
          <span>{tr("Memory deleted.")}</span>
          <button className="btn ghost sm" onClick={() => { memory.restore(undo.m, undo.at); setUndo(null); }}>{tr("Undo")}</button>
        </div>
      )}
    </div>
  );
}
