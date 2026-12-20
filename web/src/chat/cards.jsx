import { useEffect, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { act, send, playClub } from "./api.js";
import { useMe } from "../player/me.js";
import { Spark } from "../player/ui.jsx";
import { coachById, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import Icon from "../components/Icon.jsx";
import { Num } from "../components/Stat.jsx";
import { thumbOf, stillOf } from "../player/catalog.js";
import { scoreLine } from "../player/result.js";
import { runDo } from "./do.js";
import { siteUrl } from "../matchdata.js";
import { fmtDayTime } from "../dates.js";

// One renderer per card type in the agent's contract (docs/agent_api.md). Every card: a title line, its numbers big,
// its buttons. Tapping a match, rally or highlight opens the full page; the page's back arrow returns to the chat.
// plain words the play engine sends in English: said in the interface language
const WORD = { badminton: { en: "Badminton", zh: "羽球" }, doubles: { en: "Doubles", zh: "雙打" }, singles: { en: "Singles", zh: "單打" }, mixed: { en: "Mixed", zh: "混雙" } };
const L = (o, l) => (o && typeof o === "object" ? pick(o, l) : typeof o === "string" && WORD[o.toLowerCase()] ? pick(WORD[o.toLowerCase()], l) : o);
// a club member's name in the interface language: the Chinese one (zh: 阿傑, 莉莉) in Chinese when there is one. A
// player without its own zh is looked up in the club's members (GET /api/play/club, read once per visit), by name.
const ZH_NAMES = new Map();
let clubAsked = null;
function useClubNames(on) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on || ZH_NAMES.size) return;
    clubAsked ||= playClub().then((c) => { for (const m of c?.members || []) if (m.name && m.zh) ZH_NAMES.set(m.name, m.zh); }).catch(() => { clubAsked = null; });
    let live = true; clubAsked.then(() => live && tick((n) => n + 1));
    return () => { live = false; };
  }, [on]);
}
export const personName = (p, l) => {
  const name = p && typeof p === "object" ? L(p.name, l) : p;
  if (l !== "zh-TW") return name;
  return (p && typeof p === "object" && p.zh) || ZH_NAMES.get(name) || name;
};
// Simulated things (the demo club's members, their 約球 games, the courts held for them) say so wherever they show: one
// pill, the same on the courts page, the 約球 cards, the club list and the agent's replies (payloads carry demo: true).
export const DEMO = { en: "Demo data", zh: "示範資料" };
const DEMO_TIP = { en: "Simulated club members and courts: nothing is really booked.", zh: "模擬的球友和球場，不會真的訂場。" };
export function DemoPill({ l }) {
  return <span className="badge demo-pill" title={pick(DEMO_TIP, l)}>{pick(DEMO, l)}</span>;
}
export const fromChat = () => { try { sessionStorage.setItem("sc.back", "chat"); } catch { /* private mode */ } };
// the player's side in that match, so the analysis opens on their side
function useSide() {
  const me = useMe();
  return (m, mi = 0) => (me.matches || []).find((r) => r.m === m && (r.i || 0) === (mi || 0))?.side || null;
}
const matchHref = (m, mi, side, extra = "") => {
  const q = new URLSearchParams({ m }); if (mi) q.set("i", mi); if (side) q.set("p", side);
  return `#/match?${q}${extra ? "&" + extra : ""}`;
};

// a picture of the match with its chips laid on it: date top-left, score top-right
export function MatchMedia({ m, mi, date, score, won, open, href, tag }) {
  const src = m ? thumbOf({ m, i: mi || 0 }) : null;
  if (!src) return null;
  return (
    <a className="media cc-media" href={href} onClick={fromChat} tabIndex={-1} aria-hidden="true">
      <img src={src} alt="" loading="lazy" onError={(e) => { e.currentTarget.closest(".cc-media")?.remove(); }} />
      {date && <span className="ov tl">{date}</span>}
      {score && <span className={`ov br score ${open ? "open" : won === true ? "won" : won === false ? "lost" : ""}`}>{score}</span>}
      {tag && <span className="ov bl accent">{tag}</span>}
    </a>
  );
}

function Actions({ card, skip = [] }) {
  const l = useLang();
  const list = (card.actions || []).filter((a) => !skip.includes(a.id));
  if (!list.length) return null;
  return (
    <div className="cc-actions">
      {list.map((a) => <button key={a.id} type="button" className={`btn sm ${a.style === "primary" ? "primary" : "ghost"}`} onClick={() => act(card.id, a.id)}>{L(a.label, l)}</button>)}
    </div>
  );
}

function MatchCard({ c }) {
  const l = useLang(), side = useSide(), href = matchHref(c.m, c.mi, side(c.m, c.mi));
  // the gateway's result (the viewing player's side, final or not); older cards only carry score and won
  const r = c.result, score = r ? scoreLine(r.games) : c.score, won = r ? (r.final ? r.won : null) : c.won;
  return (
    <article className="cc cc-match">
      <MatchMedia m={c.m} mi={c.mi} date={c.date} score={score} won={won} open={r ? !r.final : false} href={href} />
      <a className="cc-head" href={href} onClick={fromChat}>
        <span className="cc-title"><b>{L(c.title, l)}</b></span>
        <Icon name="next" size={18} />
      </a>
      {c.tiles?.length > 0 && (
        <div className="cc-tiles">{c.tiles.slice(0, 4).map((x, k) => <div key={k}><b><Num v={x.value} u={x.unit} /></b><span>{L(x.label, l)}</span></div>)}</div>
      )}
      <Actions card={c} />
    </article>
  );
}

function StatCard({ c }) {
  const l = useLang();
  return (
    <article className="cc cc-stat">
      <span className="cc-l">{L(c.label, l)}</span>
      <div className="cc-big"><b><Num v={c.value} u={c.unit} /></b>{c.trend?.length > 1 && <Spark values={c.trend} label={L(c.label, l)} />}</div>
    </article>
  );
}

// A rally: its video on the match's rally list; in3d: its 3D replay (#/report, the gateway's `to`); video: said to be
// the video, when it is offered next to the match's one 3D rally ("the longest rally has no 3D yet")
function RallyCard({ c }) {
  const l = useLang(), side = useSide();
  const ref = { m: c.m, i: c.mi || 0 }, src = c.m ? stillOf(ref, c.i) || thumbOf(ref) : null;
  const href = c.in3d && typeof c.to === "string" && c.to.startsWith("#/report?") ? c.to : matchHref(c.m, c.mi, side(c.m, c.mi), `tab=rallies&rally=${c.i}`);
  const tag = c.in3d ? pick({ en: "3D replay", zh: "3D 回放" }, l) : c.video ? pick({ en: "Video", zh: "影片" }, l) : pick({ en: "Rally", zh: "回合" }, l);
  return (
    <a className="cc cc-rally" href={href} onClick={fromChat}>
      {src ? (
        <span className="media"><img src={src} alt="" loading="lazy" /><span className="ov-play" aria-hidden="true"><Icon name="play" size={24} /></span>
          <span className="ov tl accent">{tag}</span></span>
      ) : <span className="cc-play" aria-hidden="true"><Icon name="play" size={22} /></span>}
      <span className="cc-row"><span className="cc-title"><b>{L(c.title, l)}</b></span><Icon name="next" size={18} /></span>
    </a>
  );
}

function UploadCard() {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <article className="cc cc-upload">
      <a className="btn primary" href="#/analyze" onClick={fromChat}><Icon name="upload" size={18} />{t({ en: "Upload video", zh: "上傳影片" })}</a>
      <a className="btn ghost" href="#/live" onClick={fromChat}><Icon name="live" size={18} />{t({ en: "Live camera", zh: "即時鏡頭" })}</a>
    </article>
  );
}

// The week (the same one the dashboard's 本週課表 shows): each day with its kind (球場, 重訓, 休息, 比賽) and the blocks
// each coach asked for; then why, one line per coach, its match facts as citation chips (Cited, below). Older cards
// carry items only.
function PlanCard({ c }) {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <article className="cc cc-plan">
      <ol className="cc-days">{(c.days || []).map((d, k) => (
        <li key={k} className={d.kind ? `k-${d.kind}` : undefined}>
          <b>{L(d.day, l)}</b>
          {Array.isArray(d.blocks) ? (
            <span className="cc-day">
              {d.label && <span className="cc-kind">{d.label}</span>}
              {d.blocks.map((b, j) => <span key={j} className="cc-blk">{b.who && <em>{b.who}</em>}<span>{b.text}</span>{b.min > 0 && <i>{b.min}′</i>}</span>)}
            </span>
          ) : <span>{(d.items || []).map((x) => L(x, l)).join(" · ")}</span>}
        </li>
      ))}</ol>
      {c.why?.length > 0 && (
        <div className="cc-plan-why">
          <span className="cc-l">{t({ en: "Why this week", zh: "為什麼這樣排" })}</span>
          <ol>{c.why.map((w, k) => (
            <li key={k}>
              <span className="cc-why-who"><b>{w.who}</b>{w.goal && <em>{t({ en: "Goal", zh: "目標" })}{l === "zh-TW" ? "：" : ": "}{w.goal}</em>}</span>
              <p><Cited text={w.text} l={l} sources={(w.facts || []).map((f) => ({ id: f.id, kind: "fact", name: f.text }))} /></p>
            </li>
          ))}</ol>
        </div>
      )}
      {c.saved && <a className="link sm cc-plan-src" href="#/roundtable" onClick={fromChat}>{t({ en: "The same week as This week on your home page · Round table", zh: "和首頁的本週課表相同 · 圓桌會議" })} ›</a>}
      <Actions card={c} />
    </article>
  );
}

function CoachCard({ c }) {
  const l = useLang(), co = coachById(c.coachId) || coachById("tactics");
  if (!co) return null;
  return (
    <a className="cc cc-coach" href={`#/coach/${co.id}`} onClick={fromChat} style={{ "--cc": co.color }}>
      <Avatar coach={co} size={44} />
      <span className="cc-title"><b>{co.name}</b><em>{coachText(co, "role", l)}</em></span>
      <Icon name="next" size={18} />
    </a>
  );
}

function BookingCard({ c }) {
  const l = useLang();
  return (
    <article className="cc cc-booking">
      <span className="cc-title"><b>{L(c.venue, l)}</b></span>
      <ul className="cc-slots">
        {(c.slots || []).map((s, k) => (
          <li key={k}>
            <span><b>{s.start}–{s.end}</b><em>{[s.date?.slice(5), s.court != null ? pick({ en: `court ${s.court}`, zh: `${s.court} 號場` }, l) : null].filter(Boolean).join(" · ")}</em></span>
            {s.price != null && <span className="cc-price"><Num v={s.price} u="NT$" /></span>}
            {(c.actions || []).some((a) => a.id === `hold:${k}`) && <button type="button" className="btn sm primary" onClick={() => act(c.id, `hold:${k}`)}>{pick({ en: "Hold", zh: "保留" }, l)}</button>}
          </li>
        ))}
      </ul>
      <Actions card={c} skip={(c.actions || []).filter((a) => /^hold:/.test(a.id)).map((a) => a.id)} />
    </article>
  );
}

// a rating still settling (too few games) reads "New", never a number
export const NEW = { en: "New", zh: "新" };

function SkillCard({ c }) {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <a className="cc cc-skill" href="#/you" onClick={fromChat}>
      <span className="cc-l">{t({ en: "Rating", zh: "評分" })}</span>
      <div className="cc-big"><b>{typeof c.rating === "number" ? c.rating.toFixed(1) : c.rating ?? t(NEW)}</b>{c.provisional && typeof c.rating === "number" && <span className="dh-prov">{t({ en: "Provisional", zh: "暫定" })}</span>}{c.trend?.length > 1 && <Spark values={c.trend} label={t({ en: "Rating trend", zh: "評分趨勢" })} />}</div>
      {c.wins != null && <span className="cc-wl"><b className="good">{c.wins}</b> {t({ en: "W", zh: "勝" })} · <b className="bad">{c.losses}</b> {t({ en: "L", zh: "負" })}</span>}
    </a>
  );
}

function HighlightCard({ c }) {
  const l = useLang(), [dur, setDur] = useState(null);
  return (
    <article className="cc cc-highlight">
      <div className="media">
        <video src={siteUrl(c.url)} poster={c.poster ? siteUrl(c.poster) : undefined} controls playsInline preload="metadata" onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
        <span className="ov tl accent">{pick({ en: "Highlights", zh: "精華" }, l)}</span>
        {dur > 0 && <span className="ov tr">{`${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, "0")}`}</span>}
      </div>
    </article>
  );
}

function InviteCard({ c, stale }) {
  const l = useLang(), t = (o) => pick(o, l);
  const max = /singles|單打/i.test(String(L(c.format, "en"))) ? 1 : 3;
  const [need, setNeed] = useState(c.need ?? max);
  const sent = stale || !(c.actions || []).some((a) => a.id === "send");
  return (
    <article className="cc cc-invite">
      <span className="cc-title"><b>{[L(c.sport, l), L(c.format, l)].filter(Boolean).join(" · ")}{c.demo && <DemoPill l={l} />}</b><em>{[L(c.when, l), L(c.area, l)].filter(Boolean).join(" · ")}</em></span>
      <div className="cc-need">
        <button type="button" className="icon-btn sm" aria-label={t({ en: "Fewer", zh: "減少" })} disabled={sent || need <= 1} onClick={() => setNeed(need - 1)}>−</button>
        <span><b>{need}</b> {t({ en: need === 1 ? "player needed" : "players needed", zh: "缺人數" })}</span>
        <button type="button" className="icon-btn sm" aria-label={t({ en: "More", zh: "增加" })} disabled={sent || need >= max} onClick={() => setNeed(need + 1)}>+</button>
      </div>
      {c.feeMax != null && <span className="cc-l">{t({ en: "Fee up to", zh: "場地費上限" })} <Num v={c.feeMax} u="NT$" /></span>}
      {!sent && (
        <div className="cc-actions">
          {(c.actions || []).map((a) => <button key={a.id} type="button" className={`btn sm ${a.style === "primary" ? "primary" : "ghost"}`} onClick={() => act(c.id, a.id, a.id === "send" ? { need } : undefined)}>{L(a.label, l)}</button>)}
        </div>
      )}
    </article>
  );
}

function TalkCard({ c }) {
  const l = useLang();
  return (
    <article className="cc cc-talk">
      {c.demo && <DemoPill l={l} />}
      <ul>{(c.lines || []).map((x, k) => <li key={k} className={x.ok ? "yes" : "no"}><span className="cc-av" aria-hidden="true">{[...String(x.who)][0]}</span><span><b>{x.who}</b>{x.text}</span><i aria-label={x.ok ? "yes" : "no"}>{x.ok ? "✓" : "✗"}</i></li>)}</ul>
    </article>
  );
}

// A coach's citation tags ([F3] a number from the player's match, [E2] a research finding, [D1] a coaching document)
// as small chips instead of raw text. Hover shows what the tag points to; a tap opens it in a small box, with a link
// when the source has one. sources: { id: { title, cite, text, url } } when the reply carried them (the coach page),
// else the chip says only what kind of source it is (the agent's thread keeps the words, not the sources).
const CITE_KIND = { F: { en: "A number from your match", zh: "你比賽中的數據" }, E: { en: "A research finding", zh: "研究文獻" }, D: { en: "A coaching document", zh: "教練資料" } };
// sources come as a map ({ D1: {…} }) or as the agent's list ([{ id, name, kind, url }], job.answer and the coach card)
export const sourceMap = (list) => (Array.isArray(list) ? Object.fromEntries(list.filter((x) => x?.id).map((x) => [x.id, x])) : list || null);
const CITE = /\[([FED]\d{1,3})\]/g;
export function Cited({ text, l, sources = null }) {
  const s = String(text ?? ""), map = sourceMap(sources);
  if (!CITE.test(s)) return s;
  CITE.lastIndex = 0;
  const out = []; let at = 0, m, k = 0;
  while ((m = CITE.exec(s))) {
    if (m.index > at) out.push(s.slice(at, m.index));
    out.push(<Cite key={k++} id={m[1]} src={map?.[m[1]] ?? null} l={l} />);
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}
function Cite({ id, src, l }) {
  const [open, setOpen] = useState(false);
  const kind = pick(CITE_KIND[id[0]] || CITE_KIND.F, l);
  // the source's name shows on hover and on keyboard focus (data-tip, chat.css), the rest in the box a tap opens
  const head = src?.name || src?.title || src?.cite || kind, body = src ? [src.cite && src.cite !== head ? src.cite : null, src.claim || src.text].filter(Boolean).join(" · ") : null;
  useEffect(() => { if (!open) return; const k = (e) => e.key === "Escape" && setOpen(false); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [open]);
  return (
    <span className="cite-w">
      <button type="button" className="cite" aria-expanded={open} data-tip={head} aria-label={`${pick({ en: "Source", zh: "來源" }, l)} ${id}: ${head}`}
        onClick={() => setOpen((o) => !o)} onBlur={(e) => { if (!e.currentTarget.parentElement.contains(e.relatedTarget)) setOpen(false); }}>{id}</button>
      {open && (
        <span className="cite-pop" role="note">
          <b>{head}</b>
          {body && <span>{body.length > 220 ? body.slice(0, 220) + "…" : body}</span>}
          {src?.url && <a href={src.url} target="_blank" rel="noreferrer">{pick({ en: "Open the source", zh: "看原文" }, l)} ›</a>}
        </span>
      )}
    </span>
  );
}

// A job's game (job.game from the agent, agent/src/agent/ops.js): when, where, who, what it costs, and the hold's
// countdown while it waits for the player's OK. Shown inside the job card in the dock; nothing while the job has none.
const CUR = { TWD: "NT$", "NT$": "NT$" };
export function JobGame({ g, l }) {
  const t = (o) => pick(o, l), left = useCountdown(g?.status === "held" ? g.holdUntil : null);
  useClubNames(l === "zh-TW");
  if (!g) return null;
  const court = g.court != null && g.court !== "" ? t({ en: `court ${g.court}`, zh: `${g.court} 號場` }) : null;
  const ps = (g.players || []).map((p) => personName(p, l)).filter(Boolean);
  const you = t({ en: "You", zh: "你" });
  const gone = left === "0:00";
  return (
    <div className={`cc-jg ${g.status || ""}`}>
      <span className="cc-title"><b>{g.when || [g.date, g.start && `${g.start}${g.end ? `–${g.end}` : ""}`].filter(Boolean).join(" ")}{g.demo && <DemoPill l={l} />}</b><em>{[g.venue, court].filter(Boolean).join(" · ")}</em></span>
      {ps.length > 0 && <ul className="cc-jg-who" aria-label={t({ en: "Players", zh: "球友" })}>{ps.map((p, k) => <li key={k} className={p === you ? "you" : ""}><span className="cc-av" aria-hidden="true">{[...p][0]}</span>{p}</li>)}</ul>}
      <div className="cc-facts">
        {g.price != null && <span><Num v={g.price} u={CUR[g.currency] || g.currency || "NT$"} /><em>{g.per === "person" ? t({ en: "each", zh: "每人" }) : t({ en: "the court", zh: "整個場地" })}</em></span>}
        {g.status === "held" && left && <span className={gone ? "gone" : ""}><b>{left}</b><em>{gone ? t({ en: "Hold ran out", zh: "保留已過期" }) : t({ en: "held for you", zh: "幫你保留" })}</em></span>}
        {g.status && g.status !== "held" && <span><b>{t(STATUS[g.status] || { en: g.status, zh: g.status })}</b></span>}
      </div>
    </div>
  );
}

function useCountdown(until) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!until) return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [until]);
  if (!until) return null;
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function GameBody({ g, l }) {
  const t = (o) => pick(o, l), left = useCountdown(g.status === "held" ? g.holdUntil : null);
  useClubNames(l === "zh-TW");
  const ps = g.players || [], teams = g.teams;
  const P = (p, k) => { const you = p.you || p.host, name = you ? t({ en: "You", zh: "你" }) : personName(p, l) || "?", r = p.rating ?? p.mu;
    return <li key={k} className={you ? "you" : ""}><span className="cc-av" aria-hidden="true">{[...String(name)][0]}</span><span>{name}</span>{r != null ? <em className={p.provisional ? "prov" : undefined} title={p.provisional ? t({ en: "Provisional: few results so far, so it can still move a lot", zh: "暫定：結果還少，數字還會大幅變動" }) : undefined}>{Number(r).toFixed(0)}</em> : p.provisional && <em className="new">{t(NEW)}</em>}</li>; };
  const venue = l === "zh-TW" && g.local ? g.local : L(g.venue, l);
  // the day as every page shows one (dates.js: 「12/12（六）19:00–21:00」, "Sat 12/12 19:00–21:00"), never an ISO date
  const when = g.date ? `${fmtDayTime(g.date, l, g.start)}${g.start && g.end ? `–${g.end}` : ""}` : L(g.when, l);
  return (
    <>
      <span className="cc-title"><b>{when}{g.demo && <DemoPill l={l} />}</b><em>{[venue, g.court != null ? t({ en: `court ${g.court}`, zh: `${g.court} 號場` }) : null].filter(Boolean).join(" · ")}</em></span>
      {teams ? (
        <div className="cc-teams">
          <ul>{teams[0].map((i) => P(ps[i] || {}, i))}</ul><span className="cc-vs">vs</span><ul>{teams[1].map((i) => P(ps[i] || {}, i))}</ul>
        </div>
      ) : <ul className="cc-players">{ps.map(P)}</ul>}
      <div className="cc-facts">
        {(g.feeEach ?? (g.per === "person" ? g.price : null)) != null && <span><Num v={g.feeEach ?? g.price} u="NT$" /><em>{t({ en: "each", zh: "每人" })}</em></span>}
        {left && <span><b>{left}</b><em>{t({ en: "held", zh: "保留中" })}</em></span>}
        {g.result && <span><b className={g.result.won ? "good" : "bad"}>{g.result.won ? t({ en: "Won", zh: "贏" }) : t({ en: "Lost", zh: "輸" })}</b><em>{g.result.score}</em></span>}
        {!g.result && g.status && g.status !== "held" && <span><b>{t(STATUS[g.status] || { en: g.status, zh: g.status })}</b></span>}
      </div>
    </>
  );
}
export const STATUS = {
  held: { en: "Waiting for you", zh: "等你確認" }, confirmed: { en: "Confirmed", zh: "已確認" }, played: { en: "Played", zh: "已打完" },
  declined: { en: "Declined", zh: "已婉拒" }, expired: { en: "Hold expired", zh: "保留已過期" }, short: { en: "Not enough players", zh: "人數不足" }, nocourt: { en: "No court", zh: "沒有空場" },
};

function GameCard({ c }) {
  const l = useLang(), t = (o) => pick(o, l);
  const [score, setScore] = useState("");
  const result = (c.actions || []).some((a) => a.id === "won");
  return (
    <article className={`cc cc-game ${c.status}`}>
      <GameBody g={c} l={l} />
      {result && <input className="cc-score-in" value={score} onChange={(e) => setScore(e.target.value)} placeholder="21-18 21-15" aria-label={t({ en: "Score", zh: "比分" })} inputMode="numeric" />}
      {(c.actions || []).length > 0 && (
        <div className="cc-actions">
          {c.actions.map((a) => <button key={a.id} type="button" className={`btn sm ${a.style === "primary" ? "primary" : "ghost"}`} onClick={() => act(c.id, a.id, ["won", "lost"].includes(a.id) && score.trim() ? { score: score.trim() } : undefined)}>{L(a.label, l)}</button>)}
        </div>
      )}
    </article>
  );
}

// 「我輸在哪？」 / 「我贏在哪？」 (the agent's why card): the three biggest causes, largest first, each one tap that opens
// its rallies (a filtered list on 我的數據, the match's rally list, or the 3D rally when it is one of them), with the next
// two of each kind in small print. Labels come in the reply's language.
const DIM = { end: { en: "How it ended", zh: "怎麼結束" }, shot: { en: "Last shot", zh: "最後一拍" }, zone: { en: "Where", zh: "落點區域" } };
function WhyCard({ c }) {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <article className="cc cc-why">
      <span className="cc-title"><b>{c.won ? t({ en: "Where you won", zh: "你贏在哪" }) : t({ en: "Where you lost", zh: "你輸在哪" })}</b>
        {c.of != null && <em>{c.won ? t({ en: `${c.of} points won`, zh: `贏了 ${c.of} 分` }) : t({ en: `${c.of} points lost`, zh: `丟了 ${c.of} 分` })}{c.total ? t({ en: ` of ${c.total}`, zh: `（共 ${c.total} 分）` }) : ""}</em>}</span>
      <ol className="cc-why-l">
        {(c.causes || []).map((x, k) => (
          <li key={k}>
            <button type="button" className="cc-why-b" onClick={() => { fromChat(); runDo([x.do].filter(Boolean)); }}>
              <span className="cc-l">{t(DIM[x.dim] || { en: x.dim, zh: x.dim })}</span>
              <span className="cc-why-t">{x.label}</span>
              {x.in3d && <span className="badge">3D</span>}
              <Icon name="next" size={16} />
            </button>
            {c.more?.[x.dim]?.length > 0 && <span className="cc-why-more">{c.more[x.dim].map((y) => y.label).join(l === "zh-TW" ? "、" : " · ")}</span>}
          </li>
        ))}
      </ol>
    </article>
  );
}

function ChoicesCard({ c }) {
  const l = useLang();
  return (
    <div className="cc-choices">{(c.options || []).map((o, k) => <button key={k} type="button" className="chip" onClick={() => send(L(o, l))}>{L(o, l)}</button>)}</div>
  );
}

const BY = { match: MatchCard, stat: StatCard, rally: RallyCard, upload: UploadCard, plan: PlanCard, coach: CoachCard, booking: BookingCard, skill: SkillCard, highlight: HighlightCard, invite: InviteCard, talk: TalkCard, game: GameCard, choices: ChoicesCard, why: WhyCard };
export default function Card({ c, stale = false }) {
  const C = BY[c.type];
  return C ? <C c={c} stale={stale} /> : null;
}
