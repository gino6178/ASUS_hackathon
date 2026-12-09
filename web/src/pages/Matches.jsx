import { useEffect, useState } from "react";
import { leaveBack } from "../App.jsx";
import { useMe, claim, unclaim } from "../player/me.js";
import { keyOf, isUpload, openHref, rallyHref, thumbOf, dateOf, forget } from "../player/catalog.js";
import { shotName } from "../player/terms.js";
import { usePlayerData, ResultTag, UploadState, LEVEL, useT, MiniCourt } from "../player/ui.jsx";
import { StartPanel } from "../player/Start.jsx";
import Icon from "../components/Icon.jsx";
import { hlWhere } from "../match/where.js";
import { siteUrl } from "../matchdata.js";

// My matches: the player's library. Every match they played (sample matches they started from and their own uploads),
// filtered by how it was analysed; an upload still running shows its progress; an upload where the station could not
// tell who is who asks "which one is you?" (like claiming your shirt number).
const FILTERS = [["all", { en: "All", zh: "全部" }], ["full", { en: "Full analysis", zh: "完整分析" }], ["auto", { en: "Automatic", zh: "自動分析" }], ["mine", { en: "My uploads", zh: "我上傳的" }]];

// 比賽 tab: the list and the numbers across it, one strip
export function MatchesNav({ page }) {
  const [t, l] = useT();
  return (
    <nav className="subnav" aria-label={t({ en: "Matches", zh: "比賽" })} lang={l}>
      <a href="#/matches" aria-current={page === "matches" ? "page" : undefined}>{t({ en: "Matches", zh: "比賽" })}</a>
      <a href="#/me" aria-current={page === "me" ? "page" : undefined}>{t({ en: "My data", zh: "我的數據" })}</a>
    </nav>
  );
}

export default function Matches() {
  const [t, l] = useT(), me = useMe();
  const [f, setF] = useState("all");
  useEffect(() => { leaveBack(); }, []);
  const ready = me.mode === "guest" || me.mode === "user";
  const { rows, loading } = usePlayerData(ready && !me.loading ? me.matches : null);
  const shown = rows.filter((r) => f === "all" || (f === "mine" ? isUpload(r.ref) : f === "full" ? r.sum && !r.sum.auto : r.sum?.auto || (!r.sum && isUpload(r.ref))))
    .sort((a, b) => (dateOf(b.ref) || "").localeCompare(dateOf(a.ref) || ""));
  return (
    <div className="page matches" lang={l}>
      <MatchesNav page="matches" />
      <header className="report-head">
        <div>
          <span className="tag">{ready ? me.name : t({ en: "Matches", zh: "比賽" })}</span>
          <h1 className="h1">{t({ en: "My matches", zh: "我的比賽" })}</h1>
        </div>
        <div className="cta-row">
          <a className="btn primary" href="#/analyze"><Icon name="upload" size={18} />{t({ en: "Upload video", zh: "上傳影片" })}</a>
          <a className="btn ghost" href="#/live"><Icon name="live" size={18} />{t({ en: "Live camera", zh: "即時鏡頭" })}</a>
          <a className="btn ghost" href="#/demo"><Icon name="film" size={18} />{t({ en: "Examples", zh: "範例" })}</a>
        </div>
      </header>
      {!ready ? (me.mode === "none" ? <StartPanel /> : <div className="home-skel" aria-hidden="true" />) : (
        <>
          <div className="seg filters" role="radiogroup" aria-label={t({ en: "Show", zh: "顯示" })}>
            {FILTERS.map(([k, n]) => <button key={k} role="radio" aria-checked={f === k} onClick={() => setF(k)}>{t(n)}</button>)}
          </div>
          {loading || me.loading ? <ul className="mcards" aria-hidden="true">{[0, 1, 2].map((k) => <li key={k} className="mcard skel" />)}</ul>
            : !shown.length ? (
              <div className="panel onboard">
                <h2>{f === "mine" ? t({ en: "No uploads yet", zh: "還沒有上傳" }) : t({ en: "No matches here", zh: "這裡沒有比賽" })}</h2>
                <a className="btn primary" href="#/analyze"><Icon name="upload" size={18} />{t({ en: "Upload a match video", zh: "上傳比賽影片" })}</a>
              </div>
            ) : (
              <>
                {f === "all" && <Highlights rows={shown} />}
                <h2 className="play-h rg-h">{t({ en: "Recent games", zh: "最近比賽" })}</h2>
                {shown.some((r) => r.sum) && (
                  <ul className="rg-list">
                    {shown.filter((r) => r.sum).map((r) => <li key={keyOf(r.ref)}><Recent row={r} signedIn={me.mode === "user"} /></li>)}
                  </ul>
                )}
                {shown.some((r) => !r.sum) && (
                  <ul className="mcards">
                    {shown.filter((r) => !r.sum).map((r) => <li key={keyOf(r.ref)}><Card row={r} signedIn={me.mode === "user"} /></li>)}
                  </ul>
                )}
              </>
            )}
        </>
      )}
    </div>
  );
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const hlCache = new Map();
const loadHl = (m) => {
  if (!hlCache.has(m)) hlCache.set(m, fetch(siteUrl(`data/highlights/${m}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return hlCache.get(m);
};

// 精華: the best moments of the player's matches, a row of posters that play on hover
// only: a player's name, to show their own moments first (the dashboard); the list keeps the rest after them
export function Highlights({ rows, only = null }) {
  const [t] = useT(), [items, setItems] = useState([]);
  const key = rows.filter((r) => r.sum).map((r) => keyOf(r.ref)).join(",");
  useEffect(() => {
    let live = true;
    const refs = [], seen = new Set();
    for (const r of rows) if (r.sum && !seen.has(r.ref.m)) { seen.add(r.ref.m); refs.push(r.ref); }
    Promise.all(refs.map((ref) => loadHl(ref.m).then((d) => (d?.highlights || []).filter((h) => h.poster && h.video).map((h) => ({ h, ref })))))
      .then((all) => { if (!live) return; const f = all.flat(); setItems((only ? [...f.filter((x) => x.h.shot?.name === only), ...f.filter((x) => x.h.shot?.name !== only)] : f).slice(0, only ? 6 : 12)); });
    return () => { live = false; };
  }, [key, only]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items.length) return null;
  return (
    <section className="mh-row" aria-label={t({ en: "Highlights", zh: "精華" })}>
      <h2 className="play-h">{t({ en: "Highlights", zh: "精華" })}</h2>
      <ul className="mh-track">
        {items.map(({ h, ref }) => (
          <li key={`${ref.m}-${h.id}`}>
            <a className="mh-card" href={`#/${rallyHref(ref, h.rally?.i ?? 0)}`}
              onMouseEnter={(e) => e.currentTarget.querySelector("video")?.play().catch(() => {})}
              onMouseLeave={(e) => { const v = e.currentTarget.querySelector("video"); if (v) { v.pause(); v.currentTime = 0; } }}>
              <span className="media">
                <video src={siteUrl(h.video)} poster={siteUrl(h.poster)} muted loop playsInline preload="none" />
                {h.shot?.type && <span className="ov bl accent">{shotName(h.shot.type)}</span>}
                {h.seconds > 0 && <span className="ov tr">{clock(h.seconds)}</span>}
              </span>
              <b className="mh-name">{h.shot?.name || ""}</b>
              {/* where it happened: game, score (the player's own first) and rally, as on the dashboard */}
              <span className="mh-at">{hlWhere(h, t, ref.side || "A")}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// a date block: weekday over the day number, or the year when that is all we know
function DateBlock({ d }) {
  const [, l] = useT();
  const full = /^\d{4}-\d{2}-\d{2}$/.test(d || "");
  if (!full) return <span className="rg-date year"><b>{d || "—"}</b></span>;
  const dt = new Date(`${d}T12:00:00`);
  const wd = dt.toLocaleDateString(l === "zh-TW" ? "zh-TW" : "en", { weekday: "short" });
  const mo = dt.toLocaleDateString(l === "zh-TW" ? "zh-TW" : "en", { month: "short" });
  return <span className="rg-date"><i>{wd}</i><b>{dt.getDate()}</b><i>{mo}</i></span>;
}

// one played match in the "Recent games" list: date block, opponent and event, the score; the row opens the match
function Recent({ row, signedIn }) {
  const [t] = useT();
  const { ref, sum, data } = row;
  const [busy, setBusy] = useState(false);
  const remove = async () => { if (!confirm(t({ en: "Remove this match?", zh: "移除這場比賽？" }))) return; setBusy(true); forget(ref.m); await unclaim(ref, signedIn).catch(() => setBusy(false)); };
  const thumb = thumbOf(ref);
  return (
    <article className={`rg ${sum.result || ""}`}>
      <a className="rg-main" href={`#/${openHref(ref)}`}>
        <DateBlock d={dateOf(ref)} />
        {thumb && <span className="rg-thumb"><img src={thumb} alt="" loading="lazy" onError={(e) => { e.currentTarget.parentElement.remove(); }} /></span>}
        <span className="rg-text">
          <b>{t({ en: "vs", zh: "對" })} {sum.opp}</b>
          <span>{sum.event ?? data?.m?.event ?? t(LEVEL[sum.level] || LEVEL.full)}</span>
        </span>
        <span className={`rg-score${sum.points && !sum.result ? " open" : ""}`}>
          {sum.result && <b className={sum.result}>{sum.result === "won" ? t({ en: "W", zh: "勝" }) : t({ en: "L", zh: "負" })}</b>}
          {sum.points ? sum.games.map((g, k) => <span key={k}>{`${g.me}–${g.them}`}</span>) : <span>{t({ en: `${sum.rallies} rallies`, zh: `${sum.rallies} 回合` })}</span>}
        </span>
        <Icon name="next" size={20} />
      </a>
      {ref.source !== "sample" && <button className="icon-btn rg-x" disabled={busy} onClick={remove} aria-label={t({ en: "Remove", zh: "移除" })}><Icon name="close" size={18} /></button>}
    </article>
  );
}

function Card({ row, signedIn }) {
  const [t] = useT();
  const { ref, sum, data, missing } = row;
  const [busy, setBusy] = useState(false);
  const thumb = thumbOf(ref), first = data?.m?.rallies?.[0];
  const pickSide = async (side) => { setBusy(true); try { await claim([{ m: ref.m, i: ref.i || 0, side }], signedIn); } finally { setBusy(false); } };
  const remove = async () => { if (!confirm(t({ en: "Remove this match?", zh: "移除這場比賽？" }))) return; setBusy(true); forget(ref.m); await unclaim(ref, signedIn).catch(() => setBusy(false)); };
  const title = sum ? <>{t({ en: "vs", zh: "對" })} {sum.opp}</> : data ? `${data.m.names.A} vs ${data.m.names.B}` : ref.title || ref.m;
  const media = (
    <span className="mcard-media">
      {thumb && <img src={thumb} alt="" loading="lazy" onError={(e) => { e.currentTarget.remove(); }} />}
      {first && <MiniCourt rally={first} p={ref.side} className="under" />}
      {sum && <span className={`badge on-media ${sum.level}`}>{t(LEVEL[sum.level] || LEVEL.full)}</span>}
    </span>
  );
  return (
    <article className="mcard">
      {sum ? <a href={`#/${openHref(ref)}`} tabIndex={-1} aria-hidden="true">{media}</a> : media}
      <div className="mcard-body">
        <h2 className="mcard-title">{sum ? <a href={`#/${openHref(ref)}`}>{title}</a> : title}</h2>
        <p className="mcard-meta">{[sum?.event ?? data?.m?.event, dateOf(ref)].filter(Boolean).join(" · ")}</p>
        {sum && (
          <p className="mcard-stats">
            <ResultTag s={sum} />
            {sum.points && <span>{t({ en: `${sum.winPct}% points won`, zh: `得分率 ${sum.winPct}%` })}</span>}
            <span>{t({ en: `${sum.rallies} rallies`, zh: `${sum.rallies} 個回合` })}</span>
          </p>
        )}
        {missing && <UploadState id={isUpload(ref) ? ref.m : null} />}
        {!sum && data && (
          <div className="claim">
            <p><b>{t({ en: "Which one is you?", zh: "哪一位是你？" })}</b></p>
            <div className="claim-btns">
              {["A", "B"].map((s) => <button key={s} className="btn ghost sm" disabled={busy} onClick={() => pickSide(s)}>{data.m.names[s]}</button>)}
            </div>
          </div>
        )}
        <div className="mcard-foot">
          {sum && <a className="btn ghost sm" href={`#/${openHref(ref)}`}><Icon name="chart" size={16} />{t({ en: "Analysis", zh: "分析" })}</a>}
          {sum && <a className="btn ghost sm" href={`#/${openHref(ref, "tab=rallies")}`}><Icon name="play" size={14} />{t({ en: "Rallies", zh: "回合" })}</a>}
          {sum && ref.source !== "sample" && ["A", "B"].map((s) => s !== ref.side && <button key={s} className="link small" disabled={busy} onClick={() => pickSide(s)}>{t({ en: `I'm ${data.m.names[s]}`, zh: `我是 ${data.m.names[s]}` })}</button>)}
          {ref.source !== "sample" && <button className="link small danger" disabled={busy} onClick={remove}>{t({ en: "Remove", zh: "移除" })}</button>}
        </div>
      </div>
    </article>
  );
}
