import { useEffect, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { playGames, playClub, playDo } from "../chat/api.js";
import { GameBody, NEW, DemoPill } from "../chat/cards.jsx";
import { askAgent } from "../chat/do.js";
import { useJobs } from "../components/Dock.jsx";
import Icon from "../components/Icon.jsx";
import "../chat/chat.css";

// 約球: my games (waiting for my yes, coming up, played), a button that starts a new one with the agent dock (the same
// job card as typing it there), and the club's players. The other players are the demo club's simulated members; a court is only held in the station's own store.
const today = () => new Date().toISOString().slice(0, 10);

export default function Play() {
  const l = useLang(), t = (o) => pick(o, l);
  const [games, setGames] = useState(null), [club, setClub] = useState(null), [err, setErr] = useState(null), [busy, setBusy] = useState(null);
  const load = () => playGames().then((g) => { setGames(g); setErr(null); }).catch(() => setErr(true));
  useEffect(() => { load(); playClub().then(setClub).catch(() => {}); }, []);
  // a 約球 job moving in the dock (held, confirmed, declined) changes this list: read it again when the jobs change
  const { jobs } = useJobs();
  const stamp = jobs.filter((j) => j.kind === "play" || j.kind === "result").map((j) => `${j.id}:${j.updated}:${j.game?.status || ""}`).join(",");
  useEffect(() => { if (stamp) load(); }, [stamp]);
  const doIt = async (g, what, body) => { setBusy(g.id + what); try { await playDo(g.id, what, body); await load(); } catch (e) { setErr(e.status === 409 ? "expired" : true); } finally { setBusy(null); } };
  // a new game starts in the agent dock, as if typed there: its job card shows the steps and stops at 等你確認
  const start = () => askAgent(t({ en: "Find me a game", zh: "幫我約球" }));
  const list = games || [];
  const held = list.filter((g) => g.status === "held");
  const coming = list.filter((g) => g.status === "confirmed" && !g.result && (g.date || "") >= today());
  const toScore = list.filter((g) => g.status === "confirmed" && !g.result && (g.date || "") < today());
  const past = list.filter((g) => !held.includes(g) && !coming.includes(g) && !toScore.includes(g));
  const Sec = ({ title, items, children }) => items.length ? <section className="play-sec"><h2 className="play-h">{t(title)} <span className="h-count">{items.length}</span></h2><div className="play-list">{items.map(children)}</div></section> : null;
  return (
    <div className="page play" lang={l}>
      <header className="play-top">
        <h1 className="h1">{t({ en: "Games", zh: "約球" })}</h1>
        <button type="button" className="btn primary" onClick={start}><Icon name="plus" size={18} />{t({ en: "New game", zh: "新約球" })}</button>
      </header>
      {err && <p className="notice" role="alert">{err === "expired" ? t({ en: "The hold ran out", zh: "保留時間已過" }) : t({ en: "Games unavailable", zh: "約球暫時無法連線" })} <button className="link" onClick={load}>{t({ en: "Retry", zh: "重試" })}</button></p>}
      {games === null && !err && <div className="home-skel" aria-hidden="true" />}
      {games && !list.length && <p className="empty-line">{t({ en: "No games yet", zh: "還沒有球局" })}</p>}
      <Sec title={{ en: "Waiting for your yes", zh: "等你確認" }} items={held}>
        {(g) => <article key={g.id} className="cc cc-game held"><GameBody g={g} l={l} /><div className="cc-actions">
          <button className="btn sm primary" disabled={!!busy} onClick={() => doIt(g, "confirm")}>{t({ en: "Confirm", zh: "確認" })}</button>
          <button className="btn sm ghost" disabled={!!busy} onClick={() => doIt(g, "decline")}>{t({ en: "Not this week", zh: "這週不要" })}</button></div></article>}
      </Sec>
      <Sec title={{ en: "Coming up", zh: "即將開打" }} items={coming}>{(g) => <article key={g.id} className="cc cc-game"><GameBody g={g} l={l} /></article>}</Sec>
      <Sec title={{ en: "Enter the result", zh: "輸入比賽結果" }} items={toScore}>
        {(g) => <Score key={g.id} g={g} l={l} busy={!!busy} onDone={(won, score) => doIt(g, "result", { won, score: score || undefined })} />}
      </Sec>
      <Sec title={{ en: "Past", zh: "過去" }} items={past}>{(g) => <article key={g.id} className="cc cc-game past"><GameBody g={g} l={l} /></article>}</Sec>
      {club?.members?.length > 0 && (
        <section className="play-sec">
          <h2 className="play-h">{t({ en: "Club", zh: "球友" })} <span className="h-count">{club.members.length}</span> <DemoPill l={l} /></h2>
          <p className="play-note">{t({ en: "Ratings start at 25 and move with each result. A rating from only a few games is provisional, so a strong player who has just joined can show a lower number than a regular.", zh: "評分從 25 起算，每場結果都會讓它變動。只有幾場的評分是暫定的，所以剛加入的強手，數字可能比常客還低。" })}</p>
          <ul className="club-row">{club.members.map((m) => <li key={m.id}><span className="cc-av" aria-hidden="true">{[...String(l === "zh-TW" ? m.zh || m.name : m.name)][0]}</span><b>{l === "zh-TW" ? m.zh || m.name : m.name}</b><em className={m.provisional ? "new" : undefined}>{m.provisional ? (l === "zh-TW" ? NEW.zh : NEW.en) : m.rating != null ? Number(m.rating).toFixed(0) : ""}</em></li>)}</ul>
        </section>
      )}
    </div>
  );
}

function Score({ g, l, busy, onDone }) {
  const t = (o) => pick(o, l); const [s, setS] = useState("");
  return (
    <article className="cc cc-game">
      <GameBody g={g} l={l} />
      <input className="cc-score-in" value={s} onChange={(e) => setS(e.target.value)} placeholder="21-18 21-15" aria-label={t({ en: "Score", zh: "比分" })} />
      <div className="cc-actions">
        <button className="btn sm primary" disabled={busy} onClick={() => onDone(true, s.trim())}>{t({ en: "We won", zh: "我們贏了" })}</button>
        <button className="btn sm ghost" disabled={busy} onClick={() => onDone(false, s.trim())}>{t({ en: "We lost", zh: "我們輸了" })}</button>
      </div>
    </article>
  );
}
