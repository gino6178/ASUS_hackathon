import { useEffect, useMemo, useState } from "react";
import { useMe } from "../player/me.js";
import { call } from "../account.js";
import { keyOf, rallyHref, openHref } from "../player/catalog.js";
import { aggregate, ralliesFor } from "../player/stats.js";
import { usePlayerData, MatchRow, MiniCourt, useT, initial, ResultTag, scoreFor, MissNote } from "../player/ui.jsx";
import { shotName, reasonName, flagText } from "../player/terms.js";
import { LineChart } from "../match/charts.jsx";
import { StartPanel } from "../player/Start.jsx";
import { MatchesNav } from "./Matches.jsx";
import Icon from "../components/Icon.jsx";
import { Stats, Stat } from "../components/Stat.jsx";
import { scrollBehavior } from "../hooks.js";
import { fmtDate } from "../dates.js";

// My data: one player's numbers over all their matches (or one match), from the same analyses as the match pages.
// Every count opens the rallies it counts (?list=<kind>&k=<key>), and each rally opens in its match.
const qp = () => new URLSearchParams(location.hash.split("?")[1] || "");
const LIST = {
  won: { en: "Your winners", zh: "你的致勝球" }, gift: { en: "Opponent errors", zh: "對手失誤" },
  error: { en: "Your own errors", zh: "你的失誤" }, beaten: { en: "Opponent winners", zh: "對手致勝球" },
  longest: { en: "Longest rallies", zh: "最長的回合" }, load: { en: "Hardest rallies", zh: "負荷最大的回合" },
};
const LEVELS = { club: { en: "Club", zh: "業餘" }, school: { en: "School team", zh: "校隊" }, elite: { en: "Elite", zh: "菁英" } };
const HANDS = { right: { en: "Right-handed", zh: "右手持拍" }, left: { en: "Left-handed", zh: "左手持拍" } };

export default function MyData() {
  const [t, l] = useT(), me = useMe();
  const [q, setQ] = useState(qp);
  useEffect(() => { const on = () => setQ(qp()); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  const { rows, loading } = usePlayerData(me.mode === "guest" || me.mode === "user" ? (me.loading ? null : me.matches) : null);
  const all = useMemo(() => rows.map((r) => r.sum).filter(Boolean), [rows]);
  const only = q.get("only"), list = q.get("list");
  const sums = only ? all.filter((s) => s.key === only) : all;
  const agg = useMemo(() => (sums.length ? aggregate(sums) : null), [sums]);
  // ?at=points|move|load: the sections the home page links to
  const at = q.get("at");
  // the skill rating (signed in): shown with the season numbers, its history on 我
  const [skill, setSkill] = useState(null);
  useEffect(() => { if (me.mode === "user") call("/api/account/skill").then(setSkill).catch(() => {}); }, [me.mode]);
  useEffect(() => { if (at && agg) setTimeout(() => document.getElementById(at)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" }), 50); }, [!!agg, at]);

  if (me.mode === "loading") return <div className="page mydata"><div className="home-skel" aria-hidden="true" /></div>;
  if (me.mode === "none") return (
    <div className="page mydata" lang={l}>
      <header className="report-head"><div><h1 className="h1">{t({ en: "My data", zh: "我的數據" })}</h1></div></header>
      <StartPanel />
    </div>
  );
  const href = (o) => { const p = new URLSearchParams(q); Object.entries(o).forEach(([k, v]) => (v == null ? p.delete(k) : p.set(k, v))); const s = p.toString(); return `#/me${s ? "?" + s : ""}`; };
  if (list && LIST[list]) return <Playlist sums={sums} kind={list} k={q.get("k")} back={href({ list: null, k: null })} />;
  const p = me.mode === "user" ? me.user : {};
  const style = agg ? playStyle(agg) : null;
  return (
    <div className="page mydata" lang={l}>
      <MatchesNav page="me" />
      <header className="profile">
        <span className="me-badge big" aria-hidden="true">{initial(me.name)}</span>
        <div>
          <span className="tag">{t({ en: "My data", zh: "我的數據" })}</span>
          <h1 className="h1">{me.name}</h1>
          <ul className="chips">
            {style && <li className="chip-static" title={t(style.hint)}>{t(style)}</li>}
            {p.hand && <li className="chip-static">{t(HANDS[p.hand])}</li>}
            {p.level && <li className="chip-static">{t(LEVELS[p.level])}</li>}
            {p.club && <li className="chip-static">{p.club}</li>}
            {me.mode === "user" && <li><a className="link small" href="#/account">{t({ en: "Edit profile", zh: "編輯個人資料" })}</a></li>}
          </ul>
          {style && <p className="style-note">{t(style.hint)}</p>}
        </div>
      </header>
      {agg && (
        <Stats className="season-stats" label={t({ en: "Season", zh: "賽季" })}>
          <Stat v={agg.n} l={t({ en: "Matches", zh: "比賽" })} />
          {agg.matchesWon + agg.matchesLost > 0 && <Stat v={agg.matchesWon} l={t({ en: "Won", zh: "勝" })} tone="good" />}
          {agg.matchesWon + agg.matchesLost > 0 && <Stat v={agg.matchesLost} l={t({ en: "Lost", zh: "負" })} tone="bad" />}
          <Stat v={agg.allRallies} l={t({ en: "Rallies", zh: "回合" })} />
          {skill?.rating && <Stat v={(Number.isFinite(skill.rating.display) ? skill.rating.display : skill.rating.ordinal).toFixed(1)} l={skill.rating.provisional ? t({ en: "Rating · provisional", zh: "評分 · 暫定" }) : t({ en: "Rating", zh: "評分" })} href="#/you" />}
        </Stats>
      )}

      {all.length > 1 && (
        <nav className="scope" aria-label={t({ en: "Which matches", zh: "要看哪些比賽" })}>
          <a href={href({ only: null })} aria-current={!only ? "true" : undefined}>{t({ en: "All matches", zh: "全部比賽" })}</a>
          {all.map((s) => <a key={s.key} href={href({ only: s.key })} aria-current={only === s.key ? "true" : undefined}>{t({ en: "vs", zh: "對" })} {s.opp} <span className="muted">{fmtDate(s.date, l)}</span></a>)}
        </nav>
      )}

      {loading || me.loading ? <div className="home-skel" aria-hidden="true" />
        : !agg ? <Empty t={t} me={me} rows={rows} />
          : (
            <div className="data-grid">
              {agg.trend.length > 1 && <Trends agg={agg} t={t} l={l} />}
              {agg.nPoints > 0 && (
                <>
                  <section className="panel" id="points" aria-labelledby="win-h">
                    <h2 className="panel-h" id="win-h">{t({ en: "How you win points", zh: "你怎麼得分" })} <span className="muted">· {agg.won}</span></h2>
                    <Reasons rows={agg.winBy.slice(0, 7)} total={agg.won} tone="good" href={href} t={t} l={l} />
                  </section>
                  <section className="panel" aria-labelledby="lose-h">
                    <h2 className="panel-h" id="lose-h">{t({ en: "How you lose points", zh: "你怎麼失分" })} <span className="muted">· {agg.lost}</span></h2>
                    <Reasons rows={agg.loseBy.slice(0, 7)} total={agg.lost} tone="bad" href={href} t={t} l={l} />
                    {agg.missing > 0 && <p className="pts-miss"><MissNote n={agg.missing} /></p>}
                  </section>
                </>
              )}
              <section className="panel" id="move" aria-labelledby="mv-h">
                <h2 className="panel-h" id="mv-h">{t({ en: "Movement and speed", zh: "移動與速度" })}</h2>
                <Stats>
                  <Fact v={agg.reqSpeed?.toFixed(2)} u="m/s" l={{ en: "Speed needed", zh: "追球速度" }} t={t} />
                  <Fact v={agg.recovery?.toFixed(2)} u="m" l={{ en: "Off base", zh: "離回位點" }} t={t} />
                  <Fact v={agg.stretched} u="%" l={{ en: "Full stretch", zh: "全力衝刺" }} t={t} />
                  <Fact v={agg.metresPerRally?.toFixed(1)} u="m" l={{ en: "Per rally", zh: "每回合移動" }} t={t} />
                  <Fact v={agg.smash != null ? Math.round(agg.smash) : null} u="km/h" l={{ en: "Smash", zh: "殺球" }} t={t} />
                  <Fact v={agg.top != null ? Math.round(agg.top) : null} u="km/h" l={{ en: "Fastest", zh: "最快" }} t={t} />
                </Stats>
              </section>
              <section className="panel" id="load" aria-labelledby="ld-h">
                <h2 className="panel-h" id="ld-h">{t({ en: "Fitness load", zh: "體能負荷" })}</h2>
                <Stats>
                  <Fact v={agg.loadPerRally?.toFixed(1)} l={{ en: "Load / rally", zh: "負荷 / 回合" }} t={t} />
                  <Fact v={agg.lungesPerRally?.toFixed(2)} l={{ en: "Lunges / rally", zh: "弓箭步 / 回合" }} t={t} />
                </Stats>
                {agg.flags.length > 0 && (
                  <ul className="flags">
                    {agg.flags.slice(0, 4).map((f, k) => <li key={k} className={f.lvl}><Icon name="warn" size={16} /><span>{flagText(f.t, l)} <a className="link" href={`#/${openHref(f.s.ref, "tab=fatigue")}`}>{t({ en: `vs ${f.s.opp}`, zh: `對 ${f.s.opp}` })}</a></span></li>)}
                  </ul>
                )}
                <a className="link small" href={href({ list: "load" })}>{t({ en: "Hardest rallies", zh: "負荷最大的回合" })}</a>
              </section>
              {agg.mix.length > 0 && (
                <section className="panel" aria-labelledby="mix-h">
                  <h2 className="panel-h" id="mix-h">{t({ en: "Shot mix", zh: "球種分布" })} <span className="muted">· {agg.nShots} {t({ en: "shots", zh: "拍" })}</span></h2>
                  <ul className="sbars">
                    {agg.mix.slice(0, 8).map((m) => <li key={m.t}><span>{shotName(m.t, l)}</span><i style={{ "--w": `${(m.p / agg.mix[0].p) * 100}%` }} /><b className="mono">{m.p}%</b></li>)}
                  </ul>
                </section>
              )}
              <section className="panel" aria-labelledby="ms-h">
                <h2 className="panel-h" id="ms-h">{t({ en: "Matches", zh: "比賽" })}</h2>
                <div className="mlist">{rows.filter((r) => !only || keyOf(r.ref) === only).map((r) => <MatchRow key={keyOf(r.ref)} row={r} />)}</div>
                <a className="link small" href={href({ list: "longest" })}>{t({ en: "Longest rallies", zh: "最長的回合" })}</a>
              </section>
            </div>
          )}
    </div>
  );
}

// a style from the numbers, said plainly (attack share and how points are won), with a line on what the label means
function playStyle(a) {
  const att = a.mix.filter((m) => /Smash|Rush|Drive|Push|Drop/.test(m.t)).reduce((x, m) => x + m.p, 0);
  const net = a.mix.filter((m) => /Net|Block/.test(m.t)).reduce((x, m) => x + m.p, 0);
  if (att >= 40) return { en: "Attacking player", zh: "進攻型", hint: { en: "Smashes, drops and drives make up 40% or more of your shots", zh: "殺球、吊球、平抽等進攻球占你擊球的 40% 以上" } };
  if (net >= 30) return { en: "Net controller", zh: "控網型", hint: { en: "Net shots and blocks make up 30% or more of your shots: you play short, to the front court", zh: "網前小球和擋網占你擊球的 30% 以上：多放短球，打前場" } };
  return { en: "All-round, rally builder", zh: "全面型・慢慢組織", hint: { en: "No one kind of shot dominates: you build the rally and wait for the opening", zh: "沒有特別偏重哪一種球：慢慢組織回合，等機會" } };
}

function Fact({ v, u, l, t }) {
  if (v == null) return null;
  return <Stat v={v} u={u} l={t(l)} />;
}

// one tappable bar per reason: the bar opens the rallies it counts
function Reasons({ rows, total, tone, href, t, l }) {
  if (!rows.length) return <p className="empty-line">{t({ en: "None", zh: "沒有" })}</p>;
  const max = Math.max(...rows.map((r) => r.n));
  const label = (r) => r.kind === "won" ? t({ en: `Your ${shotName(r.k, "en").toLowerCase()} winner`, zh: `你的${shotName(r.k, "zh-TW")}致勝` })
    : r.kind === "gift" ? t({ en: `Opponent error: ${reasonName(r.k, "en").toLowerCase()}`, zh: `對手失誤：${reasonName(r.k, "zh-TW")}` })
      : r.kind === "error" ? t({ en: `Your error: ${reasonName(r.k, "en").toLowerCase()}`, zh: `你的失誤：${reasonName(r.k, "zh-TW")}` })
        : t({ en: `Opponent's ${shotName(r.k, "en").toLowerCase()} winner`, zh: `對手${shotName(r.k, "zh-TW")}致勝` });
  return (
    <ul className={`sbars link-bars ${tone}`}>
      {rows.map((r) => (
        <li key={r.kind + r.k}>
          <a href={href({ list: r.kind, k: r.k })}>
            <span>{label(r)}</span><i style={{ "--w": `${(r.n / max) * 100}%` }} /><b>{r.n}</b><Icon name="next" size={16} />
          </a>
        </li>
      ))}
    </ul>
  );
}

function Trends({ agg, t, l }) {
  const S = agg.trend, n = S.length, xf = (i) => fmtDate(S[i]?.date, l);
  const charts = [
    { k: "win", l: { en: "Points won %", zh: "得分率 %" }, v: S.map((s) => (s.points ? s.winPct : null)), c: "var(--good)", f: (v) => v.toFixed(0) },
    { k: "err", l: { en: "Errors / 10 rallies", zh: "失誤 / 10 回合" }, v: S.map((s) => s.errPer10), c: "var(--bad-2)", f: (v) => v.toFixed(1) },
    { k: "spd", l: { en: "Speed needed m/s", zh: "追球速度 m/s" }, v: S.map((s) => (s.hasPositions ? s.reqSpeed : null)), c: "var(--near)", f: (v) => v.toFixed(2) },
    { k: "load", l: { en: "Load / rally", zh: "負荷 / 回合" }, v: S.map((s) => (s.hasPositions ? s.loadPerRally : null)), c: "var(--warn)", f: (v) => v.toFixed(1) },
  ].filter((c) => c.v.filter((x) => x != null).length > 1);
  if (!charts.length) return null;
  return (
    <section className="panel span2" aria-labelledby="tr-h">
      <h2 className="panel-h" id="tr-h">{t({ en: "Trends", zh: "趨勢" })}</h2>
      <div className="trend-grid">
        {charts.map((c) => (
          <figure key={c.k}>
            <figcaption>{t(c.l)}</figcaption>
            <LineChart n={n} height={150} series={[{ label: c.k, values: c.v, color: c.c, dots: true }]} yFmt={c.f} xLabel="" xFmt={xf} label={t(c.l)} />
          </figure>
        ))}
      </div>
    </section>
  );
}

function Empty({ t, me, rows }) {
  const unsided = rows.filter((r) => !r.sum && !r.missing);
  return (
    <section className="panel onboard">
      <h2>{unsided.length ? t({ en: "Which player are you?", zh: "哪一位是你？" }) : t({ en: "No matches yet", zh: "還沒有比賽" })}</h2>
      <div className="cta-row"><a className="btn primary" href={unsided.length ? "#/matches" : "#/analyze"}>{unsided.length ? t({ en: "My matches", zh: "我的比賽" }) : t({ en: "Upload a match video", zh: "上傳比賽影片" })}</a>{me.mode === "user" && !unsided.length && <a className="btn ghost" href="#/">{t({ en: "Home", zh: "首頁" })}</a>}</div>
    </section>
  );
}

// the rallies behind a number, match by match; each one opens at that rally
function Playlist({ sums, kind, k, back }) {
  const [t, l] = useT();
  const items = ralliesFor(sums, kind, k);
  const what = k ? (["won", "beaten"].includes(kind) ? shotName(k, l) : reasonName(k, l)) : null;
  const groups = [];
  items.forEach((x) => { const g = groups.find((y) => y.s === x.s); g ? g.items.push(x) : groups.push({ s: x.s, items: [x] }); });
  return (
    <div className="page mydata playlist" lang={l}>
      <a className="back-link" href={back}><Icon name="back" size={18} />{t({ en: "My data", zh: "我的數據" })}</a>
      <header className="report-head">
        <div>
          <span className="tag">{t({ en: "Playlist", zh: "播放清單" })}</span>
          <h1 className="h1">{t(LIST[kind])}{what ? ` · ${what}` : ""} <span className="h1-count">{items.length}</span></h1>
        </div>
      </header>
      {!items.length && <p className="empty-line">{t({ en: "No rallies", zh: "沒有回合" })}</p>}
      {groups.map((g) => (
        <section key={g.s.key} className="pl-group" aria-label={`${g.s.me} vs ${g.s.opp}`}>
          <header className="pl-head"><b>{t({ en: "vs", zh: "對" })} {g.s.opp}</b><span className="pl-sub">{fmtDate(g.s.date, l)}</span><ResultTag s={g.s} /></header>
          <ul className="pl-list">
            {g.items.map((x) => (
              <li key={x.idx}>
                <a href={`#/${rallyHref(g.s.ref, x.idx)}`}>
                  <MiniCourt rally={x.r} p={g.s.p} />
                  <span className="pl-main">
                    <b>{t({ en: `Game ${x.r.set} · ${scoreFor(x.r, g.s.p)}`, zh: `第 ${x.r.set} 局 · ${scoreFor(x.r, g.s.p)}` })}</b>
                    <em>{x.shots} {t({ en: "shots", zh: "拍" })} · {t({ en: "last", zh: "最後一拍" })} {shotName(x.r.lastType, l)}{x.r.reason && x.r.reason !== "winner" ? ` · ${reasonName(x.r.reason, l)}` : ""}</em>
                  </span>
                  <span className={`pl-res ${x.won ? "won" : "lost"}`}>{x.won ? t({ en: "Won", zh: "得分" }) : t({ en: "Lost", zh: "失分" })}</span>
                  <Icon name="play" size={16} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
