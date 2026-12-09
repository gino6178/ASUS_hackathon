import { COACHES, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import { go } from "../App.jsx";
import { tr } from "../lang.js";
import Icon from "../components/Icon.jsx";

export default function Coaches({ data, video }) {
  return (
    <div className="page coaches">
      {video && <div className="notice" role="note" title={video.name}><b>{tr("Sample match")}</b></div>}
      <header className="report-head">
        <div>
          {data?.event && <span className="tag">{data.event}</span>}
          <h1 className="h1">{tr("Coaches")}</h1>
        </div>
      </header>
      <button className="rt-banner" onClick={() => go("roundtable")}>
        <span className="rt-faces">{COACHES.map((c) => <Avatar key={c.id} coach={c} size={56} />)}</span>
        <b>{tr("Round table")}</b>
        <span className="btn primary">{tr("Start meeting")}</span>
      </button>
      <div className="coach-grid">
        {COACHES.map((c) => (
          <button key={c.id} className="coach-card" style={{ "--cc": c.color }} onClick={() => go(`coach/${c.id}`)}>
            <Avatar coach={c} size={120} />
            <span className="cc-zh">{coachText(c, "kicker")}</span>
            <b>{c.name}</b>
            <span className="cc-go" aria-hidden="true"><Icon name="next" size={20} /></span>
          </button>
        ))}
      </div>
      {/* the portraits are generated pictures and the coaches invented characters: said where the faces are */}
      <p className="ai-cap"><Icon name="info" size={14} />{tr("Portraits are AI-generated; the coaches are fictional.")}</p>
      <div className="coach-links">
        <button className="btn ghost" onClick={() => go("match")}>{tr("Open the match analysis")}</button>
        <button className="btn ghost" onClick={() => go("memory")}>{tr("Player memory")}</button>
      </div>
    </div>
  );
}
