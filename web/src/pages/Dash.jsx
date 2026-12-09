import { useEffect, useMemo, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { useMe, refreshGuestHome } from "../player/me.js";
import { call } from "../account.js";
import { usePlayerData, initial, Spark, MissNote } from "../player/ui.jsx";
import { aggregate } from "../player/stats.js";
import { openHref, thumbOf, rallyHref } from "../player/catalog.js";
import { shotName, reasonName } from "../player/terms.js";
import { profile, onto, ownWinner } from "../match/analytics.js";
import { hlWhere } from "../match/where.js";
import { siteUrl } from "../matchdata.js"; // an upload's files come from the gateway (its owner only), a sample's from the site // a highlight's game, score (the player's first) and rally, as on Matches
import { playGames, playDo, primeThread } from "../chat/api.js";
import { GameBody } from "../chat/cards.jsx";
import { coachById, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import { openAssistant } from "../components/Assistant.jsx";
import { askAgent } from "../chat/do.js";
import { useJobs } from "../components/Dock.jsx";
import TrendChart from "../components/TrendChart.jsx";
import { heatGrid } from "../components/CourtMap.jsx";
import { Num } from "../components/Stat.jsx";
import Icon from "../components/Icon.jsx";
import { startTourOnce } from "../tour/Tour.jsx";
import { fmtDay, fmtDayTime } from "../dates.js";
import { TopInsight, WeekProgress, NextGameReminder, ShareResult, provisional } from "./Progress.jsx";
import "../chat/chat.css";
import "./dash.css";

// 首頁: the player's dashboard. One hero (who you are, your level, your latest result, the one primary action), then three
// findings from the data, the court (where your shots land, where you were beaten), your shot mix, how points were won
// and lost, the trend, and the week (next game, plan, a coach's line). Every number comes from the same analyses as the
// match pages (player/stats.js, match/analytics.js); the rating from the station (agent/src/skill.js); games from 約球.
const today = () => new Date().toISOString().slice(0, 10);
const DAYS = { en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], zh: ["一", "二", "三", "四", "五", "六", "日"] };
const KIND = { court: { en: "Court", zh: "球場" }, gym: { en: "Gym", zh: "重訓" }, rest: { en: "Rest", zh: "休息" }, match: { en: "Match", zh: "比賽" } };
// the shot mix's five categories: the dataviz palette's first five dark steps, validated on #191f24 (all checks pass);
// green and red stay for won / lost, everything else is grey
const MIX = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181"];
const IGNORE = new Set(["Shot", "Unknown"]);
// what the rating means (agent/src/skill.js): every player starts at 25 and each result moves it; under 5 games, or
// while it is still uncertain, it is provisional
const SCALE = { en: "Everyone starts at 25; each result moves it.", zh: "每位球員從 25 起算，每場結果都會讓它變動。" };
const PROV = { en: "Provisional: fewer than 5 games, so it can still move a lot.", zh: "暫定：還不到 5 場，數字還會大幅變動。" };
// the rating as shown: the station's display value when it sends one, else mu (one decimal at the call site)
const shown = (r) => (r == null ? NaN : Number.isFinite(r.display) ? r.display : Number.isFinite(r.mu) ? r.mu : r.ordinal);

export default function Dash() {
  const l = useLang(), t = (o) => pick(o, l), me = useMe();
  const user = me.mode === "user";
  const { rows, loading } = usePlayerData(me.loading ? null : me.matches);
  const sums = useMemo(() => rows.map((r) => r.sum).filter(Boolean).sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.ref.i || 0) - (b.ref.i || 0)), [rows]);
  const last = sums[sums.length - 1] || null;
  const agg = useMemo(() => (sums.length ? aggregate(sums) : null), [sums]);
  const [sk, setSk] = useState(null);
  useEffect(() => { if (user) call("/api/account/skill").then(setSk).catch(() => setSk(false)); }, [user]);
  useEffect(() => { startTourOnce(); }, []);
  // a demo guest: seed (once per guest cookie) and read its home; the week may still be in the making, so ask again
  const guest = me.mode === "guest";
  useEffect(() => { if (guest) primeThread().then(() => refreshGuestHome(l, true)); }, [guest, me.name]);
  useEffect(() => { if (!guest || !me.planPending) return; const id = setInterval(() => refreshGuestHome(l, false), 10000); return () => clearInterval(id); }, [guest, me.planPending]);
  // the rating: signed in from the station; a demo guest's seeded one arrives on me.skill the same way
  const rating = sk?.rating || me.skill?.rating || null;
  const hist = sk?.history || me.skill?.history || me.skill?.recent || [];
  if (me.mode === "loading" || me.loading) return <div className="page dash"><div className="home-skel" aria-hidden="true" /></div>;
  return (
    <div className="page dash" lang={l}>
      {/* the first thing on the page: one finding from the latest match, verified rally by rally, and the tap that shows it */}
      {!loading && <TopInsight s={[...sums].reverse().find((x) => x.points) || null} t={t} l={l} />}
      <Hero t={t} l={l} me={me} user={user} rating={rating} hist={hist} sums={sums} last={last} />
      <NextGameReminder t={t} l={l} />
      {loading ? <div className="dash-skel skel" aria-hidden="true" /> : !last ? (
        <section className="dcard dash-empty">
          <h2 className="dcard-h">{t({ en: "No analysed match yet", zh: "還沒有分析過的比賽" })}</h2>
          <a className="link" href="#/demo">{t({ en: "See an example match", zh: "看範例比賽" })} ›</a>
        </section>
      ) : (
        <div className="dash-grid">
          <Insights t={t} l={l} agg={agg} sums={sums} />
          <CourtCard t={t} sums={sums} last={last} />
          <MixCard t={t} l={l} agg={agg} />
          <PointsCard t={t} l={l} agg={agg} />
          <div className="dash-lower">
            <div className="dash-col">
              <Trend t={t} l={l} sums={sums} hist={hist} rating={rating} />
              <div className="dash-hl"><DashHighlights rows={rows.filter((r) => r.sum)} only={me.name} t={t} /></div>
            </div>
            <div className="dash-side">
              <WeekProgress t={t} l={l} sums={sums} hist={hist} rating={rating} plan={me.plan} compact />
              <Week t={t} l={l} plan={me.plan} pending={me.planPending} agg={agg} seeded={me.seeded} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- the hero: who, level, record, the latest result; the one primary action ---------------------------------------
function Hero({ t, l, me, user, rating, hist, sums, last }) {
  const won = sums.filter((s) => s.result === "won").length, lost = sums.filter((s) => s.result === "lost").length;
  const wins = rating?.games ? rating.wins : won, losses = rating?.games ? rating.losses : lost;
  const num = rating && rating.games > 0 && Number.isFinite(shown(rating)) ? shown(rating).toFixed(1) : null;
  const trend = [...hist].reverse().map(shown).filter(Number.isFinite);
  const avgPts = sums.filter((s) => s.points);
  const pts = avgPts.length ? Math.round(avgPts.reduce((a, s) => a + s.winPct, 0) / avgPts.length) : null;
  return (
    <section className="dash-hero" aria-labelledby="dh-name">
      <div className="dh-me">
        <div className="dh-id">
          <span className="dash-av" aria-hidden="true">{initial(me.name)}</span>
          <div>
            <span className="dh-tag">{user ? t({ en: "My dashboard", zh: "我的主頁" }) : t({ en: "Demo · sample player", zh: "Demo · 範例球員" })}</span>
            <h1 className="dh-name" id="dh-name">{me.name}</h1>
          </div>
        </div>
        <dl className="dh-stats">
          <div>
            <dt>{t({ en: "Rating", zh: "評分" })}</dt>
            <dd>
              {num ? <a className="dh-big" href="#/you"><Num v={num} /></a> : <span className="dh-chip">{t({ en: "New player", zh: "新球員" })}</span>}
              {num && rating.provisional && <span className="dh-prov" title={t(PROV)}>{provisional(t, rating.games)}</span>}
              {num && trend.length > 1 && <Spark values={trend} label={t({ en: "Rating trend", zh: "評分趨勢" })} />}
            </dd>
          </div>
          <div>
            <dt>{t({ en: "Record", zh: "戰績" })}</dt>
            <dd><span className="dh-big"><Num v={wins} /><i>–</i><Num v={losses} /></span><span className="dh-unit">{t({ en: "W–L", zh: "勝–負" })}</span></dd>
          </div>
          {pts != null && (
            <div>
              <dt>{t({ en: "Points won", zh: "得分率" })}</dt>
              <dd><a className="dh-big" href="#/me?at=points"><Num v={pts} u="%" /></a></dd>
            </div>
          )}
        </dl>
        {num && <p className="dh-scale"><Icon name="info" size={14} />{t(SCALE)}{rating.provisional ? ` ${t(PROV)}` : ""}</p>}
        <div className="dh-actions">
          <a className="btn primary" href="#/analyze"><Icon name="upload" size={18} />{t({ en: "Upload video", zh: "上傳影片" })}</a>
          <a className="dh-act" href="#/live"><Icon name="live" size={18} />{t({ en: "Live camera", zh: "即時鏡頭" })}</a>
          <a className="dh-act" href="#/play"><Icon name="calendar" size={18} />{t({ en: "Games", zh: "約球" })}</a>
        </div>
      </div>
      {last && <LastResult t={t} l={l} s={last} />}
    </section>
  );
}

// the latest result: W/L, each game as a split bar (your points against theirs), opponent, event, and the way in
function LastResult({ t, l, s }) {
  const href = `#/${openHref(s.ref)}`, thumb = thumbOf(s.ref);
  const res = s.result === "won" ? "won" : s.result === "lost" ? "lost" : null;
  const has3d = !s.ref.i && (s.ref.m === "sample" || s.level === "auto");
  return (
    <div className="dh-last">
      <span className="dh-tag">{t({ en: "Latest match", zh: "最近一場" })}</span>
      <a className="dh-opp" href={href}>
        {thumb && <span className="dh-thumb" aria-hidden="true"><img src={thumb} alt="" loading="lazy" onError={(e) => { e.currentTarget.parentElement.remove(); }} /></span>}
        <span className="dh-opp-t">
          <b>{res && <span className={`dh-res ${res}`}>{res === "won" ? t({ en: "W", zh: "勝" }) : t({ en: "L", zh: "負" })}</span>}{t({ en: `vs ${s.opp}`, zh: `對 ${s.opp}` })}</b>
          <span>{[s.event, /^\d{4}$/.test(s.date || "") && !String(s.event).includes(s.date) ? s.date : null].filter(Boolean).join(" · ")}</span>
        </span>
      </a>
      {s.points && (
        <ol className="dh-games" aria-label={t({ en: "Games", zh: "各局比分" })}>
          {s.games.map((g) => {
            const tot = Math.max(1, g.me + g.them), mine = g.done && g.me > g.them;
            return (
              <li key={g.s} className={g.done ? (mine ? "won" : "lost") : "open"}>
                <span className="dh-g">{t({ en: `G${g.s}`, zh: `第${g.s}局` })}</span>
                <b className="dh-sc">{g.me}</b>
                <span className="dh-bar" aria-hidden="true"><i style={{ flexGrow: g.me / tot }} /><i style={{ flexGrow: g.them / tot }} /></span>
                <b className="dh-sc them">{g.them}</b>
              </li>
            );
          })}
        </ol>
      )}
      <div className="dh-last-acts">
        <a className="link" href={href}>{t({ en: "See the analysis", zh: "看分析" })} ›</a>
        {has3d && <a className="link" href={`#/report?m=${s.ref.m}`}>{t({ en: "3D replay", zh: "3D 回放" })} ›</a>}
        {s.points && <ShareResult s={s} t={t} l={l} />}
      </div>
    </div>
  );
}

// ---- three findings across all matches, each with one number and one micro-visual -------------------------------------
// aggregate()'s winBy / loseBy: won (own winners by last shot), gift (opponent errors by how), error (own errors by how),
// beaten (opponent winners by last shot); each opens the rallies it counts in 我的數據
const wayLabel = (x, l) => ({
  won: { en: `${shotName(x.k, "en")} winners`, zh: `${shotName(x.k, l)}致勝` },
  gift: { en: `Their errors: ${reasonName(x.k, "en").toLowerCase()}`, zh: `對手${reasonName(x.k, l)}` },
  error: { en: `Own errors: ${reasonName(x.k, "en").toLowerCase()}`, zh: `自己${reasonName(x.k, l)}` },
  beaten: { en: `Their ${String(x.k).toLowerCase()} winners`, zh: `被${shotName(x.k, l)}打穿` },
}[x.kind]);
// in the butterfly the side already says lost or won, so a label only names the shot or the error, and the other player's
const wayShort = (x, l) => ({
  won: { en: shotName(x.k, "en"), zh: shotName(x.k, l) },
  gift: { en: `Their ${reasonName(x.k, "en").toLowerCase()}`, zh: `對手${reasonName(x.k, l)}` },
  error: { en: reasonName(x.k, "en"), zh: reasonName(x.k, l) },
  beaten: { en: `Their ${String(x.k).toLowerCase()}`, zh: `對手${shotName(x.k, l)}` },
}[x.kind]);
const wayHref = (x) => `#/me?list=${x.kind}&k=${encodeURIComponent(x.k)}`;
const matchesN = (t, n) => t({ en: n === 1 ? "1 match" : `${n} matches`, zh: `${n} 場比賽` });

function Insights({ t, l, agg, sums }) {
  if (!agg?.nPoints) return null;
  const L0 = agg.loseBy[0], W0 = agg.winBy.find((x) => x.kind === "won") || agg.winBy[0];
  const lostN = agg.lost || 1, wonN = agg.won || 1;
  const speeds = sums.map((x) => x.reqSpeed).filter((v) => v != null);
  return (
    <div className="dash-ins" role="group" aria-label={t({ en: "Findings", zh: "重點發現" })}>
      {L0 && (
        <a className="ins" href={wayHref(L0)}>
          <span className="ins-l">{t({ en: "Most points lost", zh: "失分最多" })}</span>
          <span className="ins-what">{t(wayLabel(L0, l))}</span>
          <b className="ins-n">{L0.n}<span className="ins-u">{t({ en: "pts", zh: "分" })}</span></b>
          <span className="ins-bar bad" aria-hidden="true"><i style={{ width: `${(100 * L0.n) / lostN}%` }} /></span>
          <span className="ins-s">{t({ en: `${Math.round((100 * L0.n) / lostN)}% of points lost · ${matchesN(t, agg.nPoints)}`, zh: `佔失分 ${Math.round((100 * L0.n) / lostN)}% · ${matchesN(t, agg.nPoints)}` })}</span>
        </a>
      )}
      {W0 && (
        <a className="ins" href={wayHref(W0)}>
          <span className="ins-l">{t({ en: "Best weapon", zh: "最強得分" })}</span>
          <span className="ins-what">{t(wayLabel(W0, l))}</span>
          <b className="ins-n">{W0.n}<span className="ins-u">{t({ en: "pts", zh: "分" })}</span></b>
          <span className="ins-bar good" aria-hidden="true"><i style={{ width: `${(100 * W0.n) / wonN}%` }} /></span>
          <span className="ins-s">{t({ en: `${Math.round((100 * W0.n) / wonN)}% of points won · ${matchesN(t, agg.nPoints)}`, zh: `佔得分 ${Math.round((100 * W0.n) / wonN)}% · ${matchesN(t, agg.nPoints)}` })}</span>
        </a>
      )}
      {speeds.length > 0 ? (
        <a className="ins" href="#/me?at=move">
          <span className="ins-l">{t({ en: "Court speed", zh: "追球速度" })}</span>
          <span className="ins-what">{t({ en: "Speed each shot asked of you", zh: "每一拍需要的移動速度" })}</span>
          <b className="ins-n">{speeds[speeds.length - 1].toFixed(1)}<span className="ins-u">m/s</span></b>
          {speeds.length > 1 ? <Spark values={speeds} good="down" label={t({ en: "Court speed by match", zh: "每場追球速度" })} /> : <span className="ins-bar" aria-hidden="true" />}
          <span className="ins-s">{speeds.length > 1 ? t({ en: `Latest of ${speeds.length} matches`, zh: `最近一場 · 共 ${speeds.length} 場` }) : t({ en: "Latest match", zh: "最近一場" })}</span>
        </a>
      ) : null}
    </div>
  );
}

// ---- the court: where your shots land (white heat), your winners (green), where you were beaten (red) ----------------
// A court lying on its side, the player's half on the left; points come from analytics.profile() and the rallies.
function CourtCard({ t, sums, last }) {
  const key = sums.map((s) => s.key).join(",");
  const d = useMemo(() => {
    const land = [], wins = [], beaten = [];
    for (const s of sums) {
      const pr = profile(s.m, s.p);
      land.push(...pr.land.map((x) => x.xy)); beaten.push(...pr.beaten.map((x) => x.xy));
      s.m.rallies.filter((r) => ownWinner(r, s.p)).forEach((r) => { const e = r.shots[r.shots.length - 1]; if (e?.land) wins.push(onto(e.land, "far")); });
    }
    return { land, wins, beaten, heat: land.length ? heatGrid(land, "far", .6) : [] };
  }, [key]);
  if (!d.land.length) return null;
  // vertical court metres [x across, y along] -> this card's [X along, Y across], the player's half on the left
  const X = (y) => 13.4 - y, Y = (x) => x;
  return (
    <section className="dcard dash-court" aria-labelledby="dco-h">
      <header className="dcard-head">
        <h2 className="dcard-h" id="dco-h">{t({ en: "On court", zh: "落點分布" })}</h2>
        <span className="dcard-meta">{matchesN(t, sums.length)}</span>
      </header>
      <svg className="hc" viewBox="-0.5 -0.5 14.4 7.1" role="img" aria-label={t({ en: `Where your shots landed: ${d.wins.length} winners; ${d.beaten.length} points where you were beaten`, zh: `你的落點：${d.wins.length} 記致勝球；被打穿 ${d.beaten.length} 分` })}>
        <defs>
          <filter id="hc-blur" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation=".28" /></filter>
          <clipPath id="hc-clip"><rect x="0" y="0" width="13.4" height="6.1" /></clipPath>
        </defs>
        <rect className="hc-floor" x="0" y="0" width="13.4" height="6.1" />
        <g clipPath="url(#hc-clip)"><g filter="url(#hc-blur)">
          {d.heat.map((c, i) => <rect key={i} x={X(c.y1)} y={Y(c.x0)} width={c.y1 - c.y0 + .02} height={c.x1 - c.x0 + .02} fill="#fff" opacity={Math.min(.8, c.a ** 1.4 * .85)} />)}
        </g></g>
        <path className="hc-line" d="M0 0h13.4v6.1H0zM0 .46h13.4M0 5.64h13.4M.76 0v6.1M12.64 0v6.1M4.72 0v6.1M8.68 0v6.1M0 3.05h4.72M8.68 3.05h4.72" />
        <path className="hc-net" d="M6.7 -.35v6.8" />
        {d.beaten.map((b, i) => <circle key={"b" + i} className="hc-beaten" cx={X(b[1])} cy={Y(b[0])} r=".12" />)}
        {d.wins.map((w, i) => <circle key={"w" + i} className="hc-win" cx={X(w[1])} cy={Y(w[0])} r=".12" />)}
      </svg>
      <div className="hc-sides" aria-hidden="true"><span>{t({ en: "Your half", zh: "你的半場" })}</span><span>{t({ en: "Opponent's half", zh: "對手半場" })}</span></div>
      <ul className="hc-key">
        <li><i className="k-heat" aria-hidden="true" />{t({ en: `Where your shots land · ${d.land.length}`, zh: `你的落點 · ${d.land.length}` })}</li>
        <li><i className="k-win" aria-hidden="true" />{t({ en: `Winners · ${d.wins.length}`, zh: `致勝球 · ${d.wins.length}` })}</li>
        <li><i className="k-beaten" aria-hidden="true" />{t({ en: `Beaten · ${d.beaten.length}`, zh: `被打穿 · ${d.beaten.length}` })}</li>
      </ul>
      {last && <a className="link sm hc-more" href={`#/${openHref(last.ref)}`}>{t({ en: "Latest match in full", zh: "看最近一場完整分析" })} ›</a>}
    </section>
  );
}

// ---- shot mix: one segmented bar, five types and the rest, direct labels ---------------------------------------------
function MixCard({ t, l, agg }) {
  const mix = (agg?.mix || []).filter((x) => !IGNORE.has(x.t)), tot = mix.reduce((a, x) => a + x.n, 0);
  if (!tot) return null;
  const top = mix.slice(0, 5), rest = tot - top.reduce((a, x) => a + x.n, 0);
  const segs = [...top.map((x, i) => ({ k: x.t, n: x.n, c: MIX[i], name: shotName(x.t, l) })), ...(rest > 0 ? [{ k: "other", n: rest, c: "#5b6672", name: t({ en: "Other", zh: "其他" }) }] : [])];
  const pc = (n) => Math.round((100 * n) / tot);
  return (
    <section className="dcard dash-mix" aria-labelledby="dm-h">
      <header className="dcard-head">
        <h2 className="dcard-h" id="dm-h">{t({ en: "Shot mix", zh: "球種分布" })}</h2>
        <span className="dcard-meta">{t({ en: `${tot} shots`, zh: `${tot} 拍` })}</span>
      </header>
      <div className="mix-bar" role="img" aria-label={segs.map((x) => `${x.name} ${pc(x.n)}%`).join(", ")}>
        {segs.map((x) => <i key={x.k} style={{ flexGrow: x.n, background: x.c }} title={`${x.name} ${pc(x.n)}%`} />)}
      </div>
      <ul className="mix-key">
        {segs.map((x) => <li key={x.k}><i style={{ background: x.c }} aria-hidden="true" /><span>{x.name}</span><b>{pc(x.n)}%</b></li>)}
      </ul>
    </section>
  );
}

// ---- how points were won and lost: lost to the left in red, won to the right in green, the top four each ---------------
function PointsCard({ t, l, agg }) {
  if (!agg?.nPoints) return null;
  const lost = agg.loseBy.slice(0, 4), won = agg.winBy.slice(0, 4);
  const max = Math.max(1, ...lost.map((x) => x.n), ...won.map((x) => x.n));
  const rows = Array.from({ length: Math.max(lost.length, won.length) }, (_, i) => [lost[i], won[i]]);
  const side = (x, cls) => {
    const label = t(wayShort(x, l));
    return (
      <a className={`pts-side ${cls}`} href={wayHref(x)} title={`${label} ${x.n}`}>
        <span className="pts-name">{label}</span><span className="pts-bar"><i style={{ width: `${(100 * x.n) / max}%` }} /></span><b>{x.n}</b>
      </a>
    );
  };
  return (
    <section className="dcard dash-pts" aria-labelledby="dp-h">
      <header className="dcard-head">
        <h2 className="dcard-h" id="dp-h">{t({ en: "How points went", zh: "得失分來源" })}</h2>
        <span className="dcard-meta"><b className="bad">{agg.lost}</b> {t({ en: "lost", zh: "失" })} · <b className="good">{agg.won}</b> {t({ en: "won", zh: "得" })}</span>
      </header>
      {agg.missing > 0 && <p className="pts-miss"><MissNote n={agg.missing} /></p>}
      <div className="pts-head" aria-hidden="true"><span>{t({ en: "Lost", zh: "失分" })}</span><span>{t({ en: "Won", zh: "得分" })}</span></div>
      <ul className="pts">
        {rows.map(([a, b], i) => <li key={i}>{a ? side(a, "lost") : <span />}{b ? side(b, "won") : <span />}</li>)}
      </ul>
    </section>
  );
}

// ---- 精華: the player's best moments, each told apart by its game, the score and the rally (five smashes by the same
// player otherwise read the same); the same posters as the Matches page, playing on hover --------------------------------
const hlCache = new Map();
const loadHl = (m) => { if (!hlCache.has(m)) hlCache.set(m, fetch(siteUrl(`data/highlights/${m}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null)); return hlCache.get(m); };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
function DashHighlights({ rows, only, t }) {
  const [items, setItems] = useState([]);
  const key = rows.map((r) => `${r.ref.m}/${r.ref.i || 0}`).join(",");
  useEffect(() => {
    let live = true;
    const refs = [], seen = new Set();
    for (const r of rows) if (!seen.has(r.ref.m)) { seen.add(r.ref.m); refs.push({ ref: r.ref, opp: r.sum?.opp }); }
    Promise.all(refs.map(({ ref, opp }) => loadHl(ref.m).then((d) => (d?.highlights || []).filter((h) => h.poster && h.video).map((h) => ({ h, ref, opp })))))
      .then((all) => { if (!live) return; const f = all.flat(); setItems([...f.filter((x) => x.h.shot?.name === only), ...f.filter((x) => x.h.shot?.name !== only)].slice(0, 6)); });
    return () => { live = false; };
  }, [key, only]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items.length) return null;
  const many = new Set(items.map((x) => x.ref.m)).size > 1;
  return (
    <section className="mh-row" aria-label={t({ en: "Highlights", zh: "精華" })}>
      <h2 className="play-h">{t({ en: "Highlights", zh: "精華" })}</h2>
      <ul className="mh-track">
        {items.map(({ h, ref, opp }) => (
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
              <span className="mh-at">{[many && opp ? t({ en: `vs ${opp}`, zh: `對 ${opp}` }) : null, hlWhere(h, t, ref.side || "A")].filter(Boolean).join(" · ")}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---- the trend: the rating once it has two points, else points won per match ------------------------------------------
function Trend({ t, l, sums, hist, rating }) {
  const rated = rating && hist.filter((h) => Number.isFinite(shown(h))).length >= 2;
  const fmtDate = (ms) => fmtDay(ms, l);
  const short = (name) => String(name || "").split(" ")[0];
  const points = rated
    // each rated game by who and when it was played (matchDate, event: the match, not when the rating was computed)
    ? [...hist].reverse().filter((h) => Number.isFinite(shown(h))).map((h) => {
      const opp = (h.opponents || []).map(short).join(" / "), yr = h.matchDate ? String(h.matchDate) : "";
      const x = opp ? `${t({ en: "vs", zh: "對" })} ${opp}${yr ? ` · ${yr}` : ""}` : h.matchDate || (h.at ? fmtDate(h.at) : "");
      return { v: +shown(h).toFixed(1), x, tip: [`${t({ en: "vs", zh: "對" })} ${(h.opponents || []).join(", ")}`, h.event, h.matchDate || (h.at ? fmtDate(h.at) : null)].filter(Boolean).join(" · ") };
    })
    : sums.filter((s) => s.points).map((s) => ({ v: s.winPct, x: /^\d{4}-/.test(s.date) ? fmtDay(s.date, l) : `${t({ en: "vs", zh: "對" })} ${short(s.opp)} ${s.date || ""}`.trim(), tip: `${t({ en: "vs", zh: "對" })} ${s.opp} · ${s.event || s.date}` }));
  const title = rated ? t({ en: "Rating", zh: "評分走勢" }) : t({ en: "Points won by match", zh: "每場得分率" });
  return (
    <section className="dcard dash-trend" aria-labelledby="dt-h">
      <header className="dcard-head"><h2 className="dcard-h" id="dt-h">{title}</h2>{rated && rating.provisional && <span className="dh-prov" title={t(PROV)}>{provisional(t, rating.games)}</span>}</header>
      {points.length >= 2
        ? <TrendChart points={points} unit={rated ? "" : "%"} label={title} span={rated ? 4 : 30} fmt={(v) => (rated ? v.toFixed(1) : String(Math.round(v)))} />
        : <p className="dash-none">{t({ en: "Two matches make a trend", zh: "兩場比賽後顯示趨勢" })}</p>}
    </section>
  );
}

// ---- the week: the next game, the plan with today marked, one coach's line --------------------------------------------
function Week({ t, l, plan, pending, agg, seeded }) {
  return (
    <section className="dcard dash-week" aria-label={t({ en: "This week", zh: "本週" })}>
      <NextGame t={t} l={l} seeded={seeded} />
      <Plan t={t} l={l} plan={plan} pending={pending} />
      <CoachLine t={t} l={l} agg={agg} />
    </section>
  );
}

function NextGame({ t, l, seeded }) {
  const [games, setGames] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(false);
  const load = () => playGames().then((g) => { setGames(g); setErr(false); }).catch(() => { setGames([]); setErr(true); });
  useEffect(() => { load(); }, [seeded]);
  // a game the dock's agent just held (or confirmed) shows here without a reload
  const { jobs } = useJobs();
  const stamp = jobs.filter((j) => j.kind === "play" || j.kind === "result").map((j) => `${j.id}:${j.updated}:${j.game?.status || ""}`).join(",");
  useEffect(() => { if (stamp) load(); }, [stamp]);
  const list = games || [];
  const held = list.find((g) => g.status === "held");
  const next = held || list.filter((g) => g.status === "confirmed" && !g.result && (g.date || "") >= today()).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`))[0];
  const toScore = list.filter((g) => g.status === "confirmed" && !g.result && (g.awaitingResult || (g.date || "") < today()));
  const doIt = async (g, what, body) => { setBusy(true); try { await playDo(g.id, what, body); await load(); } catch { setErr(true); } finally { setBusy(false); } };
  // the same flow as #/play's 新約球 and the dock: the agent's job card, not the chat sheet
  const start = () => askAgent(t({ en: "Find me a game", zh: "幫我約球" }));
  return (
    <div className="wk-sec">
      <header className="dcard-head"><h2 className="dcard-h">{t({ en: "Next game", zh: "下一場約球" })}</h2><a className="link sm" href="#/play">{t({ en: "All games", zh: "全部球局" })} ›</a></header>
      {games === null ? <div className="skel wk-skel" aria-hidden="true" /> : next ? (
        <div className={`wk-game ${next.status}`}>
          <GameBody g={next} l={l} />
          {held && (
            <div className="wk-btns">
              <button className="btn sm primary" disabled={busy} onClick={() => doIt(held, "confirm")}>{t({ en: "Confirm", zh: "確認" })}</button>
              <button className="btn sm ghost" disabled={busy} onClick={() => doIt(held, "decline")}>{t({ en: "Not this week", zh: "這週不要" })}</button>
            </div>
          )}
        </div>
      ) : (
        <p className="dash-none">{err ? <>{t({ en: "Games unavailable", zh: "約球暫時無法連線" })} <button type="button" className="link" onClick={load}>{t({ en: "Retry", zh: "重試" })}</button></>
          : <>{t({ en: "No game booked", zh: "還沒有約球" })} · <button type="button" className="link" onClick={start}>{t({ en: "Find me a game", zh: "幫我約球" })}</button></>}</p>
      )}
      {toScore.slice(0, 1).map((g) => <ScoreIt key={g.id} g={g} t={t} l={l} busy={busy} onDone={(won, score) => doIt(g, "result", { won, ...(score ? { score } : {}) })} />)}
    </div>
  );
}

// a played game waiting for its score: who played, then the score and who won, in one row
function ScoreIt({ g, t, l, busy, onDone }) {
  const [open, setOpen] = useState(false), [sc, setSc] = useState("");
  const when = l === "zh-TW" && g.local ? g.local : g.venue;
  return (
    <div className="wk-score">
      <div className="wk-score-h">
        <span className="dot" aria-hidden="true" />
        <span><b>{t({ en: "Waiting for your score", zh: "等你輸入比分" })}</b><em>{[fmtDayTime(g.date, l, g.start), when].filter(Boolean).join(" · ")}</em></span>
        {!open && <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>{t({ en: "Enter score", zh: "輸入比分" })}</button>}
      </div>
      {open && (
        <div className="wk-score-f">
          <input className="cc-score-in" value={sc} onChange={(e) => setSc(e.target.value)} placeholder="21-18 21-15" aria-label={t({ en: "Score", zh: "比分" })} inputMode="numeric" />
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => onDone(true, sc.trim())}>{t({ en: "We won", zh: "我們贏了" })}</button>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onDone(false, sc.trim())}>{t({ en: "We lost", zh: "我們輸了" })}</button>
        </div>
      )}
    </div>
  );
}

function Plan({ t, l, plan, pending }) {
  const days = plan?.days || [], d0 = (new Date().getDay() + 6) % 7, names = l === "zh-TW" ? DAYS.zh : DAYS.en, todays = days[d0];
  return (
    <div className="wk-sec">
      <header className="dcard-head"><h2 className="dcard-h">{t({ en: "This week", zh: "本週課表" })}</h2>{days.length > 0 && <a className="link sm" href="#/roundtable">{t({ en: "Round table", zh: "圓桌會議" })} ›</a>}</header>
      {!days.length && pending ? <div className="skel wk-skel" aria-label={t({ en: "The coaches are planning your week", zh: "教練正在排這週課表" })} /> : days.length ? (
        <>
          <ol className="wk">
            {names.map((n, k) => {
              const d = days[k], kind = d?.kind && KIND[d.kind] ? d.kind : d?.blocks?.length ? "court" : "rest";
              return <li key={k} className={`${kind}${k === d0 ? " today" : ""}`} aria-current={k === d0 ? "date" : undefined} title={t(KIND[kind])}><b>{n}</b><i aria-hidden="true" /><span>{t(KIND[kind])}</span></li>;
            })}
          </ol>
          {todays?.blocks?.length > 0 && (
            <ul className="wk-today" aria-label={t({ en: "Today", zh: "今天" })}>
              {todays.blocks.slice(0, 3).map((b, k) => <li key={k}><span>{b[2] || b[0]}</span>{b[1] > 0 && <em>{b[1]}′</em>}</li>)}
            </ul>
          )}
        </>
      ) : <p className="dash-none">{t({ en: "No plan this week", zh: "這週還沒有課表" })} · <a className="link" href="#/roundtable">{t({ en: "Plan it with the coaches", zh: "請教練排這週" })}</a></p>}
    </div>
  );
}

function CoachLine({ t, l, agg }) {
  const L0 = agg?.nPoints ? agg.loseBy[0] : null;
  if (!L0) return null;
  const co = coachById("tactics");
  const what = L0.kind === "error" ? reasonName(L0.k, l) : shotName(L0.k, l);
  const line = L0.kind === "error"
    ? t({ en: `Cut the ${what.toLowerCase()}: ${L0.n} points lost that way.`, zh: `先減少${what}：已經因此丟了 ${L0.n} 分。` })
    : t({ en: `Cover the ${String(L0.k).toLowerCase()}: it beat you ${L0.n} times.`, zh: `注意對手的${what}：被打穿 ${L0.n} 次。` });
  const ask = L0.kind === "error"
    ? t({ en: `How do I make fewer errors that go ${reasonName(L0.k, "en").toLowerCase()}?`, zh: `怎麼減少${what}的失誤？` })
    : t({ en: `How do I defend the ${String(L0.k).toLowerCase()}?`, zh: `怎麼防守${what}？` });
  return (
    <div className="wk-sec wk-coach">
      {co && <Avatar coach={co} size={40} />}
      <div>
        <span className="wk-who">{co ? `${co.name} · ${coachText(co, "kicker", l)}` : ""}</span>
        <p>{line}</p>
        <button type="button" className="link" onClick={() => openAssistant(ask)}>{t({ en: "Ask the coach", zh: "問教練" })} ›</button>
      </div>
    </div>
  );
}
