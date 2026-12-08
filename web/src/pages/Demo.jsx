import { useEffect, useState } from "react";
import { AccountNav } from "./Account.jsx";
import { useAccount } from "../account.js";
import { loadMatches } from "../match/analytics.js";
import { useLang, pick } from "../i18n.js";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { gameLabel } from "../player/terms.js";

// Try demo: example matches from public/data/demos.json, each opened in one click. Only matches the station has
// already analysed are marked as analysed; the manifest says what data exists for each (see its _readme).
const LEVEL = {
  "3d": { en: "Full analysis + 3D", zh: "完整分析＋3D" },
  full: { en: "Full analysis", zh: "完整分析" },
  labels: { en: "Shot labels, no video", zh: "只有標註，無影片" },
  video: { en: "Video only · analysis coming", zh: "只有影片 · 分析即將推出" },
  auto: { en: "Automatic analysis · estimates", zh: "自動分析 · 估計值" },
  auto2d: { en: "Automatic · 2D only", zh: "自動分析 · 僅 2D" },
};
const TAG = {
  singles: { en: "Singles", zh: "單打" }, doubles: { en: "Doubles", zh: "雙打" }, men: { en: "Men's", zh: "男子" }, women: { en: "Women's", zh: "女子" },
  mixed: { en: "Mixed", zh: "混雙" }, pro: { en: "Pro", zh: "職業" }, club: { en: "Club", zh: "業餘" },
};
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export default function Demo() {
  const l = useLang(), t = (o) => pick(o, l), { user } = useAccount();
  const [list, setList] = useState(null), [err, setErr] = useState(null);
  useEffect(() => {
    fetch(import.meta.env.BASE_URL + "data/demos.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((j) => setList(j.videos || [])).catch((e) => setErr(String(e.message || e)));
  }, []);
  const [lead, ...rest] = list || [];
  return (
    <div className="page demo" lang={l}>
      <AccountNav page="demo" />
      <header className="report-head">
        <div>
          <h1 className="h1">{t({ en: "Example matches", zh: "範例比賽" })}</h1>
        </div>
      </header>
      {err && <div className="notice" role="alert"><b>{t({ en: "The example list did not load", zh: "範例清單載入失敗" })}</b> ({err}).</div>}
      {!list && !err && <div className="demo-grid" aria-hidden="true">{[0, 1, 2].map((k) => <div key={k} className="demo-skel" />)}</div>}
      {lead && <Card v={lead} lead />}
      {rest.length > 0 && (
        <>
          <h2 className="demo-sub">{t({ en: "More", zh: "更多" })}</h2>
          <ul className="demo-grid">{rest.map((v) => <li key={v.id}><Card v={v} /></li>)}</ul>
        </>
      )}
      {list && (
        <section className="demo-coming">
          <h2 className="panel-h">{t({ en: "Your own match", zh: "你自己的比賽" })}</h2>
          <div className="cta-row"><a className="btn primary" href="#/analyze"><Icon name="upload" size={18} />{t({ en: "Upload video", zh: "上傳影片" })}</a>{!user && <a className="btn ghost" href="#/account?mode=up">{t({ en: "Create account", zh: "建立帳號" })}</a>}</div>
        </section>
      )}
    </div>
  );
}

function Card({ v, lead = false }) {
  const l = useLang(), t = (o) => pick(o, l);
  const open = (e) => { e.preventDefault(); go(v.open); };
  const H = lead ? "h2" : "h3";
  return (
    <article className={lead ? "demo-lead" : "demo-card"}>
      <a className="demo-thumb" href={`#/${v.open}`} onClick={open} tabIndex={-1} aria-hidden="true">
        {v.thumb ? <img src={import.meta.env.BASE_URL + v.thumb} alt="" loading={lead ? "eager" : "lazy"} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
          : v.court != null ? <CourtThumb match={v.court} /> : null}
        <span className={`badge on-media ${v.analysis}`}>{t(LEVEL[v.analysis] || LEVEL.video)}</span>
        {v.duration != null && <span className="demo-dur mono">{mmss(v.duration)}</span>}
        {!v.thumb && v.court == null && <Icon name="film" size={32} />}
        <span className="demo-play" aria-hidden="true"><Icon name="play" size={lead ? 28 : 22} /></span>
      </a>
      <div className="demo-body">
        <H className="demo-title"><a href={`#/${v.open}`} onClick={open}>{t(v.title)}</a></H>
        <p className="demo-meta">{v.players} · {gameLabel(v.event, l)}{v.durationNote ? ` · ${t(v.durationNote)}` : ""}</p>
        <ul className="demo-tags" aria-label={t({ en: "Tags", zh: "標籤" })}>{(v.tags || []).map((k) => <li key={k}>{t(TAG[k] || { en: k })}</li>)}</ul>
        <p className="demo-src"><b>{t({ en: "Source", zh: "來源" })}:</b> {v.sourceUrl ? <a href={v.sourceUrl} target="_blank" rel="noreferrer">{t(v.source)}</a> : t(v.source)}. <b>{t({ en: "Licence", zh: "授權" })}:</b> {t(v.license)}</p>
        {lead && <a className="btn primary" href={`#/${v.open}`} onClick={open}><Icon name="play" size={16} />{t({ en: "Open", zh: "開啟" })}</a>}
      </div>
    </article>
  );
}

// a match with labels but no video: its landing spots on a court, drawn from the labels themselves
function CourtThumb({ match }) {
  const [pts, setPts] = useState([]);
  useEffect(() => { loadMatches().then((d) => setPts((d.matches[match]?.rallies || []).flatMap((r) => r.shots.map((s) => s.land)).filter(Boolean))); }, [match]);
  // the court lies on its side: x along the length (13.4 m), y across (6.1 m)
  return (
    <svg className="demo-court" viewBox="-1 -0.6 15.4 7.3" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect x="0" y="0" width="13.4" height="6.1" className="c-floor" />
      <path className="c-line" d="M0 0h13.4v6.1H0zM0 .46h13.4M0 5.64h13.4M4.72 0v6.1M8.68 0v6.1M.76 0v6.1M12.64 0v6.1M0 3.05h4.72M8.68 3.05h4.72" />
      <path className="c-net" d="M6.7 -.3v6.7" />
      {pts.map(([x, y], k) => <circle key={k} cx={y} cy={x} r=".09" className="c-dot" />)}
    </svg>
  );
}
