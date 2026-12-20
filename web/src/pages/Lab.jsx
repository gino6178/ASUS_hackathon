import { useEffect, useState } from "react";
import { agentStatus, agentKb, agentKbSearch, agentResearch, agentPlaybooks, agentEvolve, agentDecide, agentRollback, agentRetire } from "../agent.js";
import { Stats, Stat } from "../components/Stat.jsx";
import { COACHES } from "../coaches/personas.js";
import { tr } from "../lang.js";
import { getLang } from "../i18n.js";
import { useAccount } from "../account.js";
import { fmtDayTime } from "../dates.js";
import "./lab.css";

// Lab: how the coaching staff improves itself. The research agent reads papers into the knowledge base; each night
// the coaches reflect on player feedback, rejected drafts and new findings, and propose playbook changes that are
// adopted only when they cite a study, pass the safety check and do not regress. Health rules wait for a human: a coach's
// account (the station's admin flag, `admin` on GET /api/status and on the account). Everyone else sees the same page
// read-only, with a line that says why; the station refuses those calls without it (403).
// The page is long (every rule of every playbook, hundreds of findings), so each playbook and the knowledge base are
// folded sections with a summary line each; the status tiles stay open above them.
const STAFF = [{ id: "head", name: "Head Coach", color: "#C3CACD" }, ...COACHES, { id: "nutrition", name: "Coach Mei · nutrition (Telegram)", color: "#F2D46B" }];
// the app's one date format (dates.js): zh 「12/9（三）03:00」, en "Wed 12/9 03:00"
const when = (t) => (t ? fmtDayTime(t, getLang()) : "–");
// the knowledge base opens on its newest findings; the rest one press away
const FIRST_FINDINGS = 30;

function Playbook({ coach, pb, onChange, admin }) {
  const [msg, setMsg] = useState(null);
  const act = (p) => p.then(() => { setMsg(null); onChange(); }).catch((e) => setMsg(e.message));
  const pending = pb.proposals.filter((p) => p.status === "pending");
  const recent = pb.proposals.filter((p) => p.status !== "pending").slice(-4).reverse();
  const learned = pb.rules.filter((r) => r.source === "evolution").length;
  return (
    <details className="panel lab-pb" style={{ "--cc": coach.color }}>
      <summary>
        <h3>{tr(coach.name)}</h3>
        <span className="row-sub">
          v{pb.version} · {tr("{n} rules", { n: pb.rules.length })}{learned ? ` · ${tr("{n} learned", { n: learned })}` : ""}
          {pending.length > 0 && <b className="lab-wait"> · {tr("{n} waiting", { n: pending.length })}</b>}
        </span>
      </summary>
      <ol className="lab-rules">
        {pb.rules.map((r) => (
          <li key={r.id}>
            <span>{r.text}</span>
            <span className="row-sub">
              {r.locked ? <b className="lab-lock">{tr("locked safety rule")}</b> : r.source === "evolution" ? tr("learned in v{v}", { v: r.since }) : tr("starting rule")}
              {r.evidence?.length ? ` · ${r.evidence.join(", ")}` : ""}
              {r.source === "evolution" && admin && <button className="lab-retire" onClick={() => act(agentRetire(coach.id, r.id))}>{tr("Retire")}</button>}
            </span>
          </li>
        ))}
      </ol>
      {pending.length > 0 && <h4>{admin ? tr("Waiting for your approval") : tr("Waiting for a coach's approval")}</h4>}
      {pending.map((p) => (
        <div key={p.id} className="lab-prop pending">
          <p><b>{p.action === "add" ? tr("Add") : p.action === "replace" ? tr("Replace {t}", { t: p.target }) : tr("Remove {t}", { t: p.target })}:</b> {p.text}</p>
          <p className="row-sub">{p.gate} · {tr("evidence")} {p.evidence?.join(", ") || tr("none")}{p.reason ? ` · ${p.reason}` : ""}</p>
          <div className="cta-row">
            <button className="btn primary sm" disabled={!admin} onClick={() => act(agentDecide(coach.id, p.id, true))}>{tr("Approve")}</button>
            <button className="btn ghost sm" disabled={!admin} onClick={() => act(agentDecide(coach.id, p.id, false))}>{tr("Decline")}</button>
          </div>
          {!admin && <p className="row-sub lab-ro">{tr("Approving needs a coach account.")}</p>}
        </div>
      ))}
      {recent.length > 0 && <h4>{tr("Recent proposals")}</h4>}
      {recent.map((p) => (
        <div key={p.id} className={`lab-prop ${p.status.startsWith("adopted") ? "ok" : "no"}`}>
          <p><b>{tr(p.status)}</b> · {p.text ?? p.target}</p>
          {p.gate && <p className="row-sub">{p.gate}</p>}
        </div>
      ))}
      {admin && pb.history.length > 0 && <div className="cta-row lab-pb-acts"><button className="btn ghost sm" onClick={() => act(agentRollback(coach.id))}>{tr("Roll back")}</button></div>}
      {msg && <p className="err" role="alert">{msg}</p>}
    </details>
  );
}

export default function Lab() {
  const [st, setSt] = useState(null), [kb, setKb] = useState(null), [pbs, setPbs] = useState(null), [err, setErr] = useState(null);
  const [q, setQ] = useState(""), [hits, setHits] = useState(null), [topics, setTopics] = useState(""), [busy, setBusy] = useState(null), [note, setNote] = useState(null);
  const [allFindings, setAllFindings] = useState(false); // the knowledge base past its newest FIRST_FINDINGS
  // a coach's account may approve, decline, retire, roll back and start runs; anyone else reads
  const { user } = useAccount(), admin = st?.admin === true || user?.admin === true;
  const refresh = () => Promise.all([agentStatus(), agentKb(), agentPlaybooks()]).then(([a, b, c]) => { setSt(a); setKb(b); setPbs(c.playbooks); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { refresh(); const id = setInterval(refresh, 10000); return () => clearInterval(id); }, []);

  const research = () => {
    setBusy("research"); setNote(tr("The research agent is searching OpenAlex, arXiv and Semantic Scholar and reading abstracts. This takes about two minutes."));
    agentResearch(topics.split(",").map((t) => t.trim()).filter(Boolean))
      .then((r) => setNote(tr("Read {a} of {b} papers found, kept {c}, added {d} findings in {s} s.", { a: r.screened, b: r.found, c: r.kept, d: r.findings.length, s: r.seconds })))
      .catch((e) => setNote(e.message)).finally(() => { setBusy(null); refresh(); });
  };
  const evolve = () => {
    setBusy("evolve"); setNote(tr("The coaches are reflecting and testing each proposal on their regression questions. This takes a few minutes."));
    agentEvolve().then((r) => {
      const all = Object.values(r.coaches).flatMap((c) => c.proposals);
      const n = (s) => all.filter((p) => p.status === s).length;
      setNote(all.length ? tr("{n} proposals: {a} adopted, {p} waiting for approval, {r} rejected by the gates.", { n: all.length, a: n("adopted"), p: n("pending"), r: n("rejected") }) : tr("Nothing new to learn from since the last run."));
    }).catch((e) => setNote(e.message)).finally(() => { setBusy(null); refresh(); });
  };
  const search = (e) => { e.preventDefault(); if (q.trim()) agentKbSearch(q).then(setHits).catch((x) => setNote(x.message)); };
  const findings = hits ?? kb?.findings?.slice().reverse() ?? [];
  const shown = hits || allFindings ? findings : findings.slice(0, FIRST_FINDINGS);
  const staff = pbs ? STAFF.filter((c) => pbs[c.id]) : [];
  const rules = staff.reduce((s, c) => s + pbs[c.id].rules.length, 0);
  const waiting = pbs ? Object.values(pbs).reduce((s, p) => s + p.proposals.filter((x) => x.status === "pending").length, 0) : null;
  const fb = st?.feedback, last = kb?.stats?.lastRun;

  return (
    <div className="page lab">
      <header className="report-head">
        <div>
          <span className="tag">{tr("Behind the scenes")}</span>
          <h1 className="h1">{tr("Lab")}</h1>
          <p className="page-lead">{tr("How the coaches learn: a research agent reads studies into a knowledge base, and each night the coaches propose playbook rules, kept only when they cite a study and pass the checks.")}</p>
        </div>
        {admin && (
          <div className="cta-row">
            <button className="btn ghost" disabled={!!busy} onClick={research}>{busy === "research" ? tr("Researching…") : tr("Research")}</button>
            <button className="btn primary" disabled={!!busy} onClick={evolve}>{busy === "evolve" ? tr("Reflecting…") : tr("Reflect")}</button>
          </div>
        )}
      </header>
      {!admin && <p className="notice lab-ro-note" role="note"><b>{tr("Read-only.")}</b> {tr("Approving needs a coach account. You can read every playbook, proposal and finding.")}</p>}
      {err && <div className="notice" role="alert"><b>{tr("Coaches unavailable")}</b> <button className="link" onClick={() => location.reload()}>{tr("Retry")}</button></div>}
      {note && <p className="status-line" role="status">{note}</p>}

      <Stats label={tr("Status")}>
        <Stat v={kb?.stats.papers ?? "…"} l={tr("Papers")} />
        <Stat v={kb?.stats.findings ?? "…"} l={tr("Findings")} />
        <Stat v={fb ? `${fb.up}/${fb.down}` : "…"} l="👍 / 👎" />
        <Stat v={waiting ?? "…"} l={tr("Waiting")} />
        <Stat v={<span className="lab-when">{when(last?.at)}</span>} l={tr("Last research run")} />
      </Stats>

      {admin && (
        <label className="lab-topics">
          <span>{tr("Extra topics")}</span>
          <input value={topics} onChange={(e) => setTopics(e.target.value)} />
        </label>
      )}

      <h2 className="panel-h">{tr("Playbooks")}</h2>
      <p className="row-sub lab-sum">{pbs ? tr("{c} coaches · {r} rules · {w} waiting for approval. Open a coach to read the rules.", { c: staff.length, r: rules, w: waiting }) : tr("Loading…")}</p>
      <div className="lab-grid">
        {staff.map((c) => <Playbook key={c.id} coach={c} pb={pbs[c.id]} onChange={refresh} admin={admin} />)}
      </div>

      <details className="disclose lab-sec">
        <summary>
          <span><span className="lab-sec-h">{tr("Knowledge base")}</span>
            <span className="muted"> · {kb ? tr("{f} findings from {p} papers", { f: kb.stats.findings, p: kb.stats.papers }) : "…"}</span></span>
        </summary>
        <div className="disclose-body">
          <form className="lab-search" onSubmit={search} role="search">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search findings")} aria-label={tr("Search findings")} />
            <button className="btn ghost sm">{tr("Search")}</button>
            {hits && <button type="button" className="btn ghost sm" onClick={() => { setHits(null); setQ(""); }}>{tr("Show all")}</button>}
          </form>
          <ul className="lab-findings">
            {shown.map((f) => (
              <li key={f.id}>
                <b className="lab-id">{f.id}</b>
                <div>
                  <p>{f.claim}</p>
                  {f.practice && <p className="row-sub">{f.practice}</p>}
                  <p className="row-sub">
                    {f.url ? <a href={f.url} target="_blank" rel="noreferrer">{f.cite ?? f.title}</a> : f.cite}
                    {f.studyType ? ` · ${f.studyType}` : ""}{f.areas?.length ? ` · ${f.areas.join(", ")}` : ""}{f.score ? ` · ${tr("match score")} ${f.score.toFixed(2)}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {shown.length < findings.length && <button className="btn ghost sm lab-more" onClick={() => setAllFindings(true)}>{tr("Show all {n}", { n: findings.length })}</button>}
        </div>
      </details>
    </div>
  );
}
