// Pieces the personal pages share: loading a player's matches, a match row, a rally drawn on a small court, and the
// labels for how much of a match was analysed.
import { useEffect, useState } from "react";
import { loadRef, keyOf, isUpload, openHref, thumbOf, dateOf } from "./catalog.js";
import { summarize } from "./stats.js";
import { AGENT_URL } from "../agent.js";
import { useLang, pick } from "../i18n.js";
import Icon from "../components/Icon.jsx";
import { fmtDate } from "../dates.js";

export const useT = () => { const l = useLang(); return [(o) => pick(o, l), l]; };

// every match in the list: its data and summary, or why it is not there yet (an upload still running, a failed job)
export function usePlayerData(matches) {
  const [out, setOut] = useState({ loading: true, rows: [] });
  const sig = (matches || []).map((r) => `${keyOf(r)}:${r.side ?? ""}`).join("|");
  useEffect(() => {
    let alive = true;
    if (!matches) return;
    Promise.all(matches.map(async (r) => {
      try { const d = await loadRef(r); return { ref: r, data: d, sum: r.side ? summarize(d) : null }; }
      catch (e) { return { ref: r, missing: true, status: e.status ?? null }; }
    })).then((rows) => alive && setOut({ loading: false, rows }));
    return () => { alive = false; };
  }, [sig]);
  return out;
}

// the perception job of an upload that has no data yet: queued, running (stage, progress) or failed
export function useJob(id, on = true) {
  const [s, setS] = useState(null);
  useEffect(() => {
    if (!on || !id) return;
    let alive = true, timer;
    const poll = async () => {
      try { const j = await fetch(`${AGENT_URL}/api/perception/${id}`).then((r) => (r.ok ? r.json() : { state: r.status === 404 ? "unknown" : "error" })); if (!alive) return; setS(j); if (["done", "failed", "unknown"].includes(j.state)) return; }
      catch { if (alive) setS({ state: "error" }); }
      timer = setTimeout(poll, 4000);
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, on]);
  return s;
}

export const LEVEL = {
  full: { en: "Full analysis", zh: "完整分析" }, "3d": { en: "Full analysis + 3D", zh: "完整分析＋3D" }, labels: { en: "Shot labels, no video", zh: "只有標註，無影片" },
  auto: { en: "Automatic · estimates", zh: "自動分析 · 估計值" }, auto2d: { en: "Automatic · 2D only", zh: "自動分析 · 僅 2D" },
};

export function ResultTag({ s }) {
  const [t] = useT();
  if (!s) return null;
  const score = s.games.map((g) => `${g.me}–${g.them}`).join(" · ");
  if (!s.result) return <span className={`res${s.points ? " open" : ""}`}>{s.points ? score : t({ en: `${s.rallies} rallies`, zh: `${s.rallies} 個回合` })}</span>;
  return <span className={`res ${s.result}`}><b>{s.result === "won" ? t({ en: "W", zh: "勝" }) : t({ en: "L", zh: "負" })}</b>{score}</span>;
}

// one line per match: thumbnail, opponent, event and date, result; the whole row opens the match on the player's side
export function MatchRow({ row, compact = false }) {
  const [t, l] = useT();
  const { ref, sum, missing } = row;
  const title = sum ? <>{t({ en: "vs", zh: "對" })} {sum.opp}</> : ref.title || ref.m;
  const thumb = thumbOf(ref);
  const body = (
    <>
      <span className="mrow-thumb" aria-hidden="true">
        {thumb ? <img src={thumb} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}
        <Icon name="film" size={20} />
      </span>
      <span className="mrow-main">
        <b className="mrow-title">{title}</b>
        <span className="mrow-meta">{[sum?.event, fmtDate(dateOf(ref), l)].filter(Boolean).join(" · ")}</span>
        {!compact && sum && <span className={`badge ${sum.level}`}>{t(LEVEL[sum.level] || LEVEL.full)}</span>}
      </span>
      {sum ? <ResultTag s={sum} /> : missing ? <UploadState id={isUpload(ref) ? ref.m : null} /> : <span className="res">{t({ en: "Which one is you?", zh: "哪一位是你？" })}</span>}
      <Icon name="next" size={18} className="mrow-go" />
    </>
  );
  return sum || !missing ? <a className="mrow" href={`#/${openHref(ref)}`}>{body}</a> : <div className="mrow">{body}</div>;
}

// the footnote wherever points are counted: the official score has points the video has not (a broadcast cut), so
// won + lost is that much less than the games add up to (the sample: 51 won, 50 lost, games 51–51). The same words as
// the match page's score flow.
export function MissNote({ n, className = "" }) {
  const [t] = useT();
  if (!(n > 0)) return null;
  return (
    <span className={`miss-note ${className}`.trim()} title={t({ en: `The official score has ${n} more ${n === 1 ? "point" : "points"} than the rallies in the video (cut from the broadcast), so won and lost add up to ${n} less.`, zh: `正式比分比影片裡的回合多 ${n} 分（轉播剪掉了），所以得分加失分少 ${n} 分。` })}>
      {t({ en: n === 1 ? "1 point missing from the video" : `${n} points missing from the video`, zh: `影片缺 ${n} 分` })}
    </span>
  );
}

export function UploadState({ id }) {
  const [t] = useT(), j = useJob(id, !!id);
  if (!id) return <span className="res muted">{t({ en: "Not available", zh: "無法載入" })}</span>;
  const st = j?.state;
  const txt = st === "queued" ? t({ en: `In the queue${j.position ? ` · #${j.position}` : ""}`, zh: `排隊中${j.position ? ` · 第 ${j.position} 位` : ""}` })
    : st === "running" ? t({ en: `Analysing · ${Math.round((j.p || 0) * 100)}%`, zh: `分析中 · ${Math.round((j.p || 0) * 100)}%` })
      : st === "failed" ? t({ en: "Analysis failed", zh: "分析失敗" })
        : st === "done" ? t({ en: "Ready, reload", zh: "完成，請重新整理" })
          : t({ en: "Waiting…", zh: "等待中…" });
  return <span className={`res state ${st || ""}`}>{st === "running" && <i className="spin" aria-hidden="true" />}{txt}</span>;
}

// a rally on a court lying on its side (net in the middle): where each shot landed, joined in order; the player's
// shots are filled dots, the opponent's are rings, so colour is not the only cue
export function MiniCourt({ rally, p, className = "" }) {
  const pts = rally.shots.filter((s) => s.land).map((s) => ({ x: s.land[1], y: s.land[0], me: s.p === p }));
  return (
    <svg className={`mini-court ${className}`} viewBox="-0.8 -0.6 15 7.3" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect x="0" y="0" width="13.4" height="6.1" className="c-floor" />
      <path className="c-line" d="M0 0h13.4v6.1H0zM0 .46h13.4M0 5.64h13.4M4.72 0v6.1M8.68 0v6.1M.76 0v6.1M12.64 0v6.1M0 3.05h4.72M8.68 3.05h4.72" />
      <path className="c-net" d="M6.7 -.35v6.8" />
      {pts.length > 1 && <polyline className="c-path" points={pts.map((q) => `${q.x},${q.y}`).join(" ")} />}
      {pts.map((q, k) => q.me ? <circle key={k} cx={q.x} cy={q.y} r=".2" className="c-me" /> : <circle key={k} cx={q.x} cy={q.y} r=".17" className="c-opp" />)}
    </svg>
  );
}

// a small line over the player's matches, for a number's trend
export function Spark({ values, good = "up", label }) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return null;
  const lo = Math.min(...v), hi = Math.max(...v), W = 72, H = 24;
  const x = (i) => 2 + (i / (values.length - 1)) * (W - 4), y = (n) => H - 3 - ((n - lo) / (hi - lo || 1)) * (H - 6);
  const d = values.map((n, i) => (n == null ? "" : `${i ? "L" : "M"}${x(i).toFixed(1)},${y(n).toFixed(1)}`)).join("");
  const last = v[v.length - 1], prev = v[v.length - 2], better = good === "up" ? last >= prev : last <= prev;
  return (
    <svg className={`spark ${better ? "better" : "worse"}`} viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
      <path d={d} />
      <circle cx={x(values.length - 1)} cy={y(last)} r="2.6" />
    </svg>
  );
}

export const initial = (name) => [...String(name || "?")][0]?.toUpperCase();

// a rally's score after it, the player's points first
export const scoreFor = (r, p) => { const [a, b] = r.score || [0, 0]; return p === "B" ? `${b}–${a}` : `${a}–${b}`; };
