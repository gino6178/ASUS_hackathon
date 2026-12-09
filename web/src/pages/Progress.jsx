import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pick } from "../i18n.js";
import { other, onto, ownWinner } from "../match/analytics.js";
import { zoneOf } from "../coaches/analysis.js";
import { zoneName } from "../player/terms.js";
import { Spark } from "../player/ui.jsx";
import { playGames } from "../chat/api.js";
import { DemoPill, STATUS } from "../chat/cards.jsx";
import { memory } from "../memory.js";
import { matchFileUrl } from "../matchdata.js";
import Icon from "../components/Icon.jsx";
import "./dash.css";

// What brings a player back, shared by the dashboard (首頁) and 我 (#/you): one verified finding from the player's own
// latest match with a one-tap way to watch it, the week's progress (rating, errors per game, plan adherence, the week's
// goal), a one-tap training log, a reminder for the next 約球 game, and a share picture of a match result. Every number
// is computed here in the browser from data the app already has (the match files, the rating history, the week's plan,
// the memory store); nothing calls a language model.
const pad = (n) => String(n).padStart(2, "0");
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Monday 00:00 of this week, local time (the plan's days run Monday to Sunday)
const weekStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };

// ---- the first finding: where the player lost points in their latest match --------------------------------------------
// Each lost rally is placed on the player's own half: an opponent's winner where it landed, an own error where the
// player stood for that last shot. The centre of the court (mid middle) is left out: it says little a player can train.
const ROW = { rear: 0, front: 1, mid: 2 };
export function lossSpot(s) {
  if (!s?.points || !s.m?.rallies?.length) return null;
  const p = s.p, o = other(p), by = new Map();
  let lost = 0;
  s.m.rallies.forEach((r, k) => {
    if (r.winner !== o) return;
    lost++;
    let xy = null;
    if (ownWinner(r, o)) { const e = r.shots[r.shots.length - 1]; xy = e?.land ? onto(e.land, "near") : null; }
    else { const e = [...r.shots].reverse().find((x) => x.p === p && x.pos); xy = e ? onto(e.pos, "near") : null; }
    if (!xy) return;
    const z = zoneOf(xy, "near");
    if (z === "mid middle") return;
    if (!by.has(z)) by.set(z, []);
    by.get(z).push(k);
  });
  const best = [...by.entries()].sort((a, b) => b[1].length - a[1].length || ROW[a[0].split(" ")[0]] - ROW[b[0].split(" ")[0]])[0];
  return best && best[1].length >= 2 ? { zone: best[0], n: best[1].length, lost, rallies: best[1] } : null;
}
// the rally that has a 3D reconstruction in this match file (sample.json's rally, by its clip), or null
const clip3d = new Map();
const load3d = (m) => {
  if (!clip3d.has(m)) clip3d.set(m, fetch(matchFileUrl(m, "sample.json"), { cache: "force-cache" }).then((r) => (r.ok ? r.json() : null)).then((j) => j?.rallyId || j?.rally?.clip || null).catch(() => null));
  return clip3d.get(m);
};

export function TopInsight({ s, t, l }) {
  const spot = useMemo(() => lossSpot(s), [s?.key]);
  const [k3d, setK3d] = useState(null);
  useEffect(() => {
    setK3d(null);
    if (!spot || (s.ref.i || 0) !== 0) return;
    let live = true;
    load3d(s.ref.m).then((c) => {
      if (!live || !c) return;
      const id = String(c).replace(/\.mp4$/, "");
      const k = spot.rallies.find((i) => String(s.m.rallies[i]?.clip || "").replace(/\.mp4$/, "") === id);
      if (k != null) setK3d(k);
    });
    return () => { live = false; };
  }, [spot, s?.key]);
  if (!spot) return null;
  const k = k3d ?? spot.rallies[0];
  const q = new URLSearchParams({ m: s.ref.m, i: String(s.ref.i || 0), r: String(k), p: s.p });
  const zone = zoneName(spot.zone, l);
  return (
    <section className="dash-top" aria-labelledby="dtop-h">
      <span className="dh-tag" id="dtop-h">{t({ en: "From your latest match", zh: "從你最近一場比賽" })}</span>
      <p className="dtop-line">
        {t({ en: `You lost ${spot.n} of ${spot.lost} points in the ${zone}`, zh: `${zone}丟了 ${spot.n}/${spot.lost} 分` })}
      </p>
      <span className="dtop-sub">{t({ en: `vs ${s.opp} · counted rally by rally`, zh: `對 ${s.opp} · 逐球統計` })}</span>
      <a className="btn primary dtop-go" href={`#/report?${q}`}>
        <Icon name={k3d != null ? "play" : "film"} size={18} />
        {k3d != null ? t({ en: "Watch it in 3D", zh: "看 3D" }) : t({ en: "Watch the first one", zh: "看第一分回放" })}
      </a>
    </section>
  );
}

// ---- the training log: one tap writes a session to the memory store (the coaches read it) ----------------------------
const useMemory = () => useSyncExternalStore(memory.subscribe, memory.all);
export const sessionsThisWeek = (list) => { const t0 = weekStart().getTime(); return list.filter((m) => m.kind === "training" && new Date(m.at).getTime() >= t0); };

export function LogSession({ t, l }) {
  const [done, setDone] = useState(null);
  const log = () => {
    const d = new Date();
    memory.add(pick({ en: `Training session on ${localDay(d)}`, zh: `${localDay(d)} 練球一次` }, l), "training", "log");
    setDone(memory.all()[0]?.id || null);
  };
  useEffect(() => { if (!done) return; const id = setTimeout(() => setDone(null), 6000); return () => clearTimeout(id); }, [done]);
  return (
    <span className="wp-log">
      <button type="button" className="btn ghost sm" onClick={log}><Icon name="plus" size={16} />{t({ en: "Log a session", zh: "記錄一次練球" })}</button>
      {done && <span role="status" className="wp-logged">{t({ en: "Logged", zh: "已記錄" })} · <button type="button" className="link" onClick={() => { memory.remove(done); setDone(null); }}>{t({ en: "Undo", zh: "復原" })}</button></span>}
    </span>
  );
}

// ---- the week's progress ------------------------------------------------------------------------------------------------
// rating: the latest value and its change over the last result; errors per game: the latest match against the one before;
// plan adherence: sessions logged this week against the plan's training days so far; the goal: every training day of the
// week's plan logged (three sessions when there is no plan)
const shownR = (r) => (r == null ? NaN : Number.isFinite(r.display) ? r.display : Number.isFinite(r.mu) ? r.mu : r.ordinal);
const errPerGame = (s) => { const g = (s?.games || []).filter((x) => x.me + x.them > 0).length; return s?.points && g ? s.nErrors / g : null; };

export function WeekProgress({ t, l, sums = [], hist = [], rating = null, plan = null, compact = false }) {
  const mem = useMemory();
  const logged = sessionsThisWeek(mem).length;
  const days = plan?.days || [], d0 = (new Date().getDay() + 6) % 7;
  const trainDay = (d) => d && (d.kind ? ["court", "gym", "match"].includes(d.kind) : d.blocks?.length > 0);
  const planned = days.length ? days.filter(trainDay).length : 0, soFar = days.length ? days.slice(0, d0 + 1).filter(trainDay).length : 0;
  const goal = planned || 3, met = logged >= goal;
  const trend = [...hist].reverse().map(shownR).filter(Number.isFinite);
  const now = rating && rating.games > 0 ? shownR(rating) : trend[trend.length - 1];
  const change = trend.length > 1 ? trend[trend.length - 1] - trend[trend.length - 2] : null;
  const withPts = sums.filter((s) => errPerGame(s) != null), e1 = errPerGame(withPts[withPts.length - 1]), e0 = errPerGame(withPts[withPts.length - 2]);
  const sign = (v, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`;
  return (
    <section className={`dcard wp${compact ? " compact" : ""}`} aria-labelledby="wp-h">
      <header className="dcard-head">
        <h2 className="dcard-h" id="wp-h">{t({ en: "This week's progress", zh: "本週進度" })}</h2>
        <LogSession t={t} l={l} />
      </header>
      <dl className="wp-grid">
        <div>
          <dt>{t({ en: "Rating", zh: "評分" })}</dt>
          <dd>
            <b>{Number.isFinite(now) ? now.toFixed(1) : "–"}</b>
            {change != null && <span className={change >= 0 ? "good" : "bad"}>{sign(change)}</span>}
            {!compact && trend.length > 1 && <Spark values={trend} label={t({ en: "Rating trend", zh: "評分趨勢" })} />}
          </dd>
          <span className="wp-sub">{rating?.provisional ? provisional(t, rating.games) : change != null ? t({ en: "since the last result", zh: "跟上一場結果比" }) : t({ en: "one result so far", zh: "目前只有一場結果" })}</span>
        </div>
        <div>
          <dt>{t({ en: "Errors per game", zh: "每局失誤" })}</dt>
          <dd>
            <b>{e1 != null ? e1.toFixed(1) : "–"}</b>
            {e1 != null && e0 != null && <span className={e1 <= e0 ? "good" : "bad"}>{sign(e1 - e0)}</span>}
          </dd>
          <span className="wp-sub">{e1 == null ? t({ en: "no scored match yet", zh: "還沒有計分的比賽" }) : e0 != null ? t({ en: "latest match vs the one before", zh: "最近一場比前一場" }) : t({ en: "latest match", zh: "最近一場" })}</span>
        </div>
        <div>
          <dt>{t({ en: "Plan adherence", zh: "課表完成度" })}</dt>
          <dd><b>{days.length ? `${Math.min(logged, soFar)}/${soFar}` : "–"}</b></dd>
          <span className="wp-sub">{days.length ? t({ en: "sessions logged vs planned so far", zh: "已記錄／到今天為止排定的練習" }) : t({ en: "no plan this week", zh: "這週還沒有課表" })}</span>
          {days.length > 0 && soFar > 0 && <span className="wp-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (100 * logged) / soFar)}%` }} /></span>}
        </div>
        <div>
          <dt>{t({ en: "Week's goal", zh: "本週目標" })}</dt>
          <dd><b className={met ? "good" : undefined}>{met ? t({ en: "Met", zh: "已達成" }) : t({ en: `${goal - logged} to go`, zh: `還差 ${goal - logged} 次` })}</b></dd>
          <span className="wp-sub">{planned ? t({ en: `Train ${goal} times, as the plan says`, zh: `照課表練 ${goal} 次` }) : t({ en: `Train ${goal} times`, zh: `練 ${goal} 次` })} · {t({ en: `${logged} logged`, zh: `已記錄 ${logged} 次` })}</span>
        </div>
      </dl>
    </section>
  );
}

// a rating that rests on few results says so, with how many: a tour pro at 20 after two losses is not weaker than a
// hobbyist at 28 with forty games behind them
export const provisional = (t, games) => t({ en: `Provisional, from ${games} ${games === 1 ? "match" : "matches"}`, zh: `暫定，依 ${games} 場比賽` });

// ---- the next 約球 game: a reminder at the top while one is coming (or waits for the player's OK) -------------------
const DAY = { en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], zh: ["週日", "週一", "週二", "週三", "週四", "週五", "週六"] };
export function NextGameReminder({ t, l }) {
  const [games, setGames] = useState(null);
  useEffect(() => { playGames().then(setGames).catch(() => setGames([])); }, []);
  const today = localDay();
  const g = (games || []).find((x) => x.status === "held") || (games || []).filter((x) => x.status === "confirmed" && !x.result && (x.date || "") >= today)
    .sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`))[0];
  if (!g) return null;
  const d = g.date ? new Date(`${g.date}T00:00:00`) : null, days = d ? Math.round((d - new Date(`${today}T00:00:00`)) / 864e5) : null;
  const when = [d ? `${pick({ en: DAY.en[d.getDay()], zh: DAY.zh[d.getDay()] }, l)} ${g.date.slice(5).replace("-", "/")}` : null, g.start].filter(Boolean).join(" ");
  const venue = l === "zh-TW" && g.local ? g.local.replace(/^臺北市/, "") : g.venue;
  const soon = days === 0 ? t({ en: "today", zh: "今天" }) : days === 1 ? t({ en: "tomorrow", zh: "明天" }) : days > 1 ? t({ en: `in ${days} days`, zh: `還有 ${days} 天` }) : null;
  return (
    <a className={`ng-rem${g.status === "held" ? " held" : ""}`} href="#/play">
      <Icon name="calendar" size={20} />
      <span className="ng-t">
        <b>{g.status === "held" ? t(STATUS.held) : t({ en: "Next game", zh: "下一場約球" })}{soon ? ` · ${soon}` : ""}</b>
        <em>{[when, venue].filter(Boolean).join(" · ")}</em>
      </span>
      {g.demo && <DemoPill l={l} />}
      <Icon name="next" size={18} />
    </a>
  );
}

// ---- a share picture of a match result: drawn on a canvas, saved as a PNG (no upload, nothing leaves the browser) ------
export async function drawResult(s, l) {
  const W = 1200, H = 630, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  try { await document.fonts?.ready; } catch { /* draw with what is there */ }
  const F = (w, px, fam = "Barlow") => `${w} ${px}px ${fam}, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif`;
  const zh = l === "zh-TW", won = s.result === "won", lost = s.result === "lost";
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#1d242b"); g.addColorStop(1, "#0b0f12");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // the court, faint, on the right
  x.save(); x.globalAlpha = .08; x.strokeStyle = "#fff"; x.lineWidth = 3;
  const cx = 700, cy = 110, cw = 440, ch = 410;
  x.strokeRect(cx, cy, cw, ch); [[0, .5], [0, .07], [0, .93]].forEach(([, f]) => { x.beginPath(); x.moveTo(cx, cy + ch * f); x.lineTo(cx + cw, cy + ch * f); x.stroke(); });
  x.beginPath(); x.moveTo(cx + cw / 2, cy); x.lineTo(cx + cw / 2, cy + ch); x.stroke(); x.restore();
  x.fillStyle = "#c3cacd"; x.font = F(600, 28); x.textBaseline = "alphabetic"; x.fillText("ShuttleCoach", 64, 84);
  if (won || lost) {
    x.fillStyle = won ? "#5fd39a" : "#ff6b5e"; x.font = F(700, 30, "Barlow Condensed");
    const tag = won ? (zh ? "勝" : "WIN") : (zh ? "負" : "LOSS"), tw = x.measureText(tag).width + 28;
    x.strokeStyle = x.fillStyle; x.lineWidth = 3; x.strokeRect(64, 124, tw, 46); x.fillText(tag, 78, 158);
  }
  x.fillStyle = "#fff"; x.font = F(700, 64);
  x.fillText(s.me || "", 64, 250, W - 400);
  x.fillStyle = "#b9c2c7"; x.font = F(500, 34);
  x.fillText(`${zh ? "對" : "vs"} ${s.opp || ""}`, 64, 302, W - 400);
  x.fillStyle = "#8e989d"; x.font = F(500, 26);
  x.fillText([s.event, s.date].filter(Boolean).join(" · "), 64, 346, W - 400);
  // each game: your points first
  x.font = F(700, 72, "Barlow Condensed");
  let gx = 64;
  for (const gm of s.games || []) {
    const mine = gm.me > gm.them, txt = `${gm.me}–${gm.them}`;
    x.fillStyle = mine ? "#fff" : "#6b767f"; x.fillText(txt, gx, 452); gx += x.measureText(txt).width + 40;
  }
  if (s.points) {
    x.fillStyle = "#b9c2c7"; x.font = F(500, 28);
    x.fillText(zh ? `得分率 ${s.winPct}% · 致勝球 ${s.nWinners} · 失誤 ${s.nErrors}` : `${s.winPct}% points won · ${s.nWinners} winners · ${s.nErrors} errors`, 64, 512, W - 128);
  }
  x.fillStyle = "#6b767f"; x.font = F(500, 22);
  x.fillText(zh ? "由 ShuttleCoach 從比賽影片逐球分析" : "Analysed rally by rally from the match video by ShuttleCoach", 64, 580, W - 128);
  return c;
}
export function ShareResult({ s, t, l }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const c = await drawResult(s, l);
      const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
      if (!blob) return;
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `shuttlecoach-${String(s.me || "me").replace(/\W+/g, "-")}-vs-${String(s.opp || "").replace(/\W+/g, "-")}.png`.toLowerCase();
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally { setBusy(false); }
  };
  return <button type="button" className="link dh-share" onClick={save} disabled={busy}><Icon name="download" size={16} />{t({ en: "Share image", zh: "分享圖片" })}</button>;
}
