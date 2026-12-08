import { useEffect, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { act, send } from "./api.js";
import { useMe } from "../player/me.js";
import { Spark } from "../player/ui.jsx";
import { coachById, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import Icon from "../components/Icon.jsx";
import { Num } from "../components/Stat.jsx";
import { thumbOf, stillOf } from "../player/catalog.js";
import { scoreLine } from "../player/result.js";

// One renderer per card type in the agent's contract (docs/agent_api.md). Every card: a title line, its numbers big,
// its buttons. Tapping a match, rally or highlight opens the full page; the page's back arrow returns to the chat.
// plain words the play engine sends in English: said in the interface language
const WORD = { badminton: { en: "Badminton", zh: "羽球" }, doubles: { en: "Doubles", zh: "雙打" }, singles: { en: "Singles", zh: "單打" }, mixed: { en: "Mixed", zh: "混雙" } };
const L = (o, l) => (o && typeof o === "object" ? pick(o, l) : typeof o === "string" && WORD[o.toLowerCase()] ? pick(WORD[o.toLowerCase()], l) : o);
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

function RallyCard({ c }) {
  const l = useLang(), side = useSide();
  const ref = { m: c.m, i: c.mi || 0 }, src = c.m ? stillOf(ref, c.i) || thumbOf(ref) : null;
  return (
    <a className="cc cc-rally" href={matchHref(c.m, c.mi, side(c.m, c.mi), `tab=rallies&rally=${c.i}`)} onClick={fromChat}>
      {src ? (
        <span className="media"><img src={src} alt="" loading="lazy" /><span className="ov-play" aria-hidden="true"><Icon name="play" size={24} /></span>
          <span className="ov tl accent">{pick({ en: "Rally", zh: "回合" }, l)}</span></span>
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

function PlanCard({ c }) {
  const l = useLang();
  return (
    <article className="cc cc-plan">
      <ol className="cc-days">{(c.days || []).map((d, k) => <li key={k}><b>{L(d.day, l)}</b><span>{(d.items || []).map((x) => L(x, l)).join(" · ")}</span></li>)}</ol>
      {c.saved && <span className="cc-ok"><Icon name="check" size={16} />{pick({ en: "Saved", zh: "已儲存" }, l)}</span>}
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
        <video src={c.url} poster={c.poster} controls playsInline preload="metadata" onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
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
      <span className="cc-title"><b>{[L(c.sport, l), L(c.format, l)].filter(Boolean).join(" · ")}</b><em>{[L(c.when, l), L(c.area, l)].filter(Boolean).join(" · ")}</em></span>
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
  return (
    <article className="cc cc-talk">
      <ul>{(c.lines || []).map((x, k) => <li key={k} className={x.ok ? "yes" : "no"}><span className="cc-av" aria-hidden="true">{[...String(x.who)][0]}</span><span><b>{x.who}</b>{x.text}</span><i aria-label={x.ok ? "yes" : "no"}>{x.ok ? "✓" : "✗"}</i></li>)}</ul>
    </article>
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
  const ps = g.players || [], teams = g.teams;
  const P = (p, k) => { const you = p.you || p.host, name = you ? t({ en: "You", zh: "你" }) : L(p.name, l) || "?", r = p.rating ?? p.mu;
    return <li key={k} className={you ? "you" : ""}><span className="cc-av" aria-hidden="true">{[...String(name)][0]}</span><span>{name}</span>{r != null ? <em className={p.provisional ? "prov" : undefined} title={p.provisional ? t({ en: "Provisional", zh: "暫定" }) : undefined}>{Number(r).toFixed(0)}</em> : p.provisional && <em className="new">{t(NEW)}</em>}</li>; };
  const venue = l === "zh-TW" && g.local ? g.local : L(g.venue, l);
  return (
    <>
      <span className="cc-title"><b>{L(g.when, l) || [g.date, g.start].filter(Boolean).join(" ")}</b><em>{[venue, g.court != null ? t({ en: `court ${g.court}`, zh: `${g.court} 號場` }) : null].filter(Boolean).join(" · ")}</em></span>
      {teams ? (
        <div className="cc-teams">
          <ul>{teams[0].map((i) => P(ps[i] || {}, i))}</ul><span className="cc-vs">vs</span><ul>{teams[1].map((i) => P(ps[i] || {}, i))}</ul>
        </div>
      ) : <ul className="cc-players">{ps.map(P)}</ul>}
      <div className="cc-facts">
        {g.feeEach != null && <span><Num v={g.feeEach} u="NT$" /><em>{t({ en: "each", zh: "每人" })}</em></span>}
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

function ChoicesCard({ c }) {
  const l = useLang();
  return (
    <div className="cc-choices">{(c.options || []).map((o, k) => <button key={k} type="button" className="chip" onClick={() => send(L(o, l))}>{L(o, l)}</button>)}</div>
  );
}

const BY = { match: MatchCard, stat: StatCard, rally: RallyCard, upload: UploadCard, plan: PlanCard, coach: CoachCard, booking: BookingCard, skill: SkillCard, highlight: HighlightCard, invite: InviteCard, talk: TalkCard, game: GameCard, choices: ChoicesCard };
export default function Card({ c, stale = false }) {
  const C = BY[c.type];
  return C ? <C c={c} stale={stale} /> : null;
}
