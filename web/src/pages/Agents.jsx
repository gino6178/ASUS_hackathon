import { useEffect, useState } from "react";
import { agentTrace, AGENT_URL } from "../agent.js";
import { Stats, Stat } from "../components/Stat.jsx";
import { tr } from "../lang.js";
import { getLang } from "../i18n.js";
import { fmtDayTime } from "../dates.js";
import Icon from "../components/Icon.jsx";
import "./lab.css";

// Agent trace: what the agents actually did. Each run (a Telegram message, a button, a web chat, a nightly research
// or reflection run, a reminder) lists its steps: the local LLM's calls, the tools it used, the checks it passed or
// failed, the messages it sent and the moments it waited for a person. The station returns everyone's runs, but only the
// caller's own with their words (own: true); another visitor's run comes redacted (redacted: true: no input, no model
// output, the channel only), so its steps and timings still show and nobody reads anyone else's chat.
// The list puts the visitor's own runs first; everyone else's fold into one line ("N other runs, text hidden") that
// opens on a press, so the page is about what the agents did for you before what they did for others.
const TYPE = {
  llm: ["LLM", "#F2E6C9", "the self-hosted model"],
  tool: ["Tool", "#6FB6FF", "calendar, courts, knowledge base, memory"],
  check: ["Check", "#5FD39A", "verifier and safety gates"],
  message: ["Message", "#8E989D", "sent on Telegram"],
  human: ["Person", "#F2D46B", "waits for a human"],
};
const KIND = { "telegram message": "Telegram", "telegram button": "Telegram button", "web chat": "Web chat", research: "Research agent", reflection: "Reflection", reminder: "Reminder", "human decision": "Human decision" };
// how long ago, then the app's one date format (dates.js) past an hour
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? tr("{n} s ago", { n: s }) : s < 3600 ? tr("{n} min ago", { n: Math.round(s / 60) }) : fmtDayTime(t, getLang()); };
const DETAIL_SKIP = new Set(["type", "name", "t", "t0", "ms", "out", "text", "shot"]);

function Step({ s }) {
  const [label, color] = TYPE[s.type] ?? ["Step", "#8E989D"];
  const bad = s.type === "check" && (s.ok === false || s.passed === false);
  const rest = Object.entries(s).filter(([k, v]) => !DETAIL_SKIP.has(k) && v !== null && v !== "" && v !== undefined);
  return (
    <li className={`tr-step ${s.type}${bad ? " bad" : ""}`} style={{ "--c": bad ? "#FF6B5E" : color }}>
      <span className="tr-type">{tr(label)}</span>
      <div>
        <b>{s.name}</b>{s.ms != null && <span className="row-sub"> · {s.ms} ms</span>}
        {rest.length > 0 && <p className="row-sub">{rest.map(([k, v]) => `${k}: ${typeof v === "boolean" ? (v ? tr("yes") : tr("no")) : v}`).join(" · ")}</p>}
        {(s.out || s.text) && <p className="tr-out">{s.out || s.text}</p>}
        {s.shot && <a href={AGENT_URL + s.shot} target="_blank" rel="noreferrer"><img className="tr-shot" src={AGENT_URL + s.shot} alt={tr("Screenshot after: {name}", { name: s.name })} loading="lazy" /></a>}
      </div>
    </li>
  );
}

// one run in the list: its channel, when, how long, its words (or that they are hidden) and a dot per step
function RunItem({ r, on, pick }) {
  return (
    <li>
      <button aria-pressed={on} onClick={() => pick(r.id)}>
        <span className="row-sub">{tr(KIND[r.kind] ?? r.kind)} · {ago(r.at)} · {r.ms} ms</span>
        <b className={r.redacted ? "muted" : undefined}>{r.redacted ? tr("(someone else's run: text hidden)") : r.input || tr("(no text)")}</b>
        <span className="tr-dots">{r.steps.slice(0, 40).map((s, i) => <i key={i} style={{ background: (s.type === "check" && (s.ok === false || s.passed === false)) ? "#FF6B5E" : TYPE[s.type]?.[1] }} title={s.name} />)}</span>
      </button>
    </li>
  );
}

export default function Agents() {
  const [runs, setRuns] = useState([]), [err, setErr] = useState(null), [sel, setSel] = useState(null), [kind, setKind] = useState("");
  const [others, setOthers] = useState(false); // the other visitors' runs, folded until asked for
  useEffect(() => {
    const f = () => agentTrace(60, kind || null).then((r) => { setRuns(r); setErr(null); }).catch((e) => setErr(e.message));
    f(); const id = setInterval(f, 4000); return () => clearInterval(id);
  }, [kind]);
  const mine = runs.filter((r) => r.own), rest = runs.filter((r) => !r.own), hidden = rest.filter((r) => r.redacted).length;
  // the run shown in full: the one pressed, else the visitor's latest with some steps, else a busy one of anyone's
  const run = runs.find((r) => r.id === sel) ?? mine.find((r) => r.steps.length > 1) ?? mine[0] ?? runs.find((r) => r.steps.some((s) => s.shot)) ?? runs.find((r) => r.kind === "round table") ?? runs.find((r) => r.steps.length > 5) ?? runs[0];
  const all = runs.flatMap((r) => r.steps), n = (t) => all.filter((s) => s.type === t).length;
  const llm = all.filter((s) => s.type === "llm" && s.ms), med = llm.length ? llm.map((s) => s.ms).sort((a, b) => a - b)[Math.floor(llm.length / 2)] : null;

  return (
    <div className="page agents">
      <header className="report-head">
        <div>
          <span className="tag">{tr("Behind the scenes")}</span>
          <h1 className="h1">{tr("Agent trace")}</h1>
          <p className="page-lead">{tr("Every step the agents took for your requests: each call to the self-hosted model, each tool, each check, and each moment they waited for a person.")}</p>
        </div>
      </header>
      {err && <div className="notice" role="alert"><b>{tr("Coaches unavailable")}</b> <button className="link" onClick={() => location.reload()}>{tr("Retry")}</button></div>}
      <Stats label={tr("Last runs")}>
        <Stat v={runs.length} l={tr("Agent runs")} />
        <Stat v={n("llm")} l={tr("LLM calls")} sub={med ? `${med} ms` : null} />
        <Stat v={n("tool")} l={tr("Tool calls")} />
        <Stat v={n("check")} l={tr("Checks")} tone={all.some((s) => s.type === "check" && (s.ok === false || s.passed === false)) ? "bad" : null} />
        <Stat v={n("human")} l={tr("Waited for a person")} />
      </Stats>
      <div className="tr-kinds" role="group" aria-label={tr("Filter")}>
        {["", ...Object.keys(KIND)].map((k) => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => { setKind(k); setSel(null); }}>{k ? tr(KIND[k]) : tr("All")}</button>)}
      </div>
      <div className="tr-grid">
        <ul className="tr-runs" aria-label={tr("Runs")}>
          {runs.length > 0 && <li><h2 className="tr-own-h">{tr("Your runs")}</h2></li>}
          {mine.map((r) => <RunItem key={r.id} r={r} on={run?.id === r.id} pick={setSel} />)}
          {runs.length > 0 && !mine.length && <li className="tr-empty">{tr("Nothing from you yet. Ask the agent something (the bar at the bottom) and your run shows here, step by step.")}</li>}
          {rest.length > 0 && (
            <li>
              <button className="tr-more" aria-expanded={others} aria-controls="tr-others" onClick={() => setOthers(!others)}>
                <span>{hidden === rest.length ? tr("{n} other runs, text hidden", { n: rest.length }) : tr("{n} other runs", { n: rest.length })}</span>
                <Icon name="down" size={18} />
              </button>
            </li>
          )}
          {others && <li id="tr-others"><ul className="tr-runs tr-others">{rest.map((r) => <RunItem key={r.id} r={r} on={run?.id === r.id} pick={setSel} />)}</ul></li>}
          {!runs.length && <li className="empty-line">{tr("No agent runs yet.")}</li>}
        </ul>
        {run && (
          <section className="panel tr-run">
            <header><span className="tag">{tr(KIND[run.kind] ?? run.kind)} · {tr(run.who ?? "")}{run.own ? ` · ${tr("yours")}` : ""} · {tr("{n} steps", { n: run.steps.length })} · {run.ms} ms</span><h2 className="panel-h">{run.redacted ? tr("(someone else's run: text hidden)") : run.input || tr(run.kind)}</h2></header>
            <ol className="tr-steps">{run.steps.map((s, i) => <Step key={i} s={s} />)}</ol>
          </section>
        )}
      </div>
      <p className="tr-legend">{Object.values(TYPE).map(([l, c]) => <span key={l}><i style={{ background: c }} />{tr(l)}</span>)}</p>
    </div>
  );
}
