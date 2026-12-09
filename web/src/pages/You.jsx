import { useEffect, useMemo, useState } from "react";
import { useLang, pick, setLang, LANGS } from "../i18n.js";
import { useMe, leaveGuest } from "../player/me.js";
import { call, signOut, saveProfile } from "../account.js";
import { Spark, initial, usePlayerData } from "../player/ui.jsx";
import { forgetThread } from "../chat/api.js";
import { NEW } from "../chat/cards.jsx";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { WeekProgress, NextGameReminder, provisional } from "./Progress.jsx";
import "../chat/chat.css";

// 我: who you are, your rating and its trend (agent/src/skill.js), the matches still waiting for a result, this week's
// progress with its one-tap training log, the next 約球 game, and the rest of the app one tap away (my data, coaches,
// round table, courts, settings, help, language). A demo guest sees the seeded rating the same way, without the buttons.
export default function You() {
  const l = useLang(), t = (o) => pick(o, l), me = useMe();
  const user = me.mode === "user";
  const [sk, setSk] = useState(null), [busy, setBusy] = useState(false), [msgr, setMsgr] = useState(false);
  const load = () => (user ? call("/api/account/skill").then(setSk).catch(() => setSk(false)) : null);
  useEffect(() => { load(); call("/api/messenger").then((j) => setMsgr(!!j.enabled)).catch(() => {}); }, [user]);
  const result = async (w, won) => { setBusy(true); try { setSk(await call("/api/account/skill/result", { m: w.m, i: w.i, won })); } catch { /* the list stays */ } finally { setBusy(false); } };
  // the rating as shown everywhere: the station's display value (mu, one decimal); 暫定 while it is provisional
  const shown = (x) => (Number.isFinite(x?.display) ? x.display : x?.ordinal);
  const r = sk?.rating || (!user ? me.skill?.rating : null), hist = sk?.history || (!user ? me.skill?.history : null) || [], trend = hist.slice().reverse().map(shown);
  // the player's matches, for the errors per game in the week's progress
  const { rows } = usePlayerData(me.loading ? null : me.matches);
  const sums = useMemo(() => rows.map((x) => x.sum).filter(Boolean).sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.ref.i || 0) - (b.ref.i || 0)), [rows]);
  const LINKS = [
    ["me", "chart", { en: "My data", zh: "我的數據" }], ["coaches", "coaches", { en: "Coaches", zh: "教練" }], ["roundtable", "table", { en: "Round table", zh: "圓桌會議" }],
    ["courts", "court", { en: "Find a court", zh: "找球場" }], ["demo", "film", { en: "Example matches", zh: "範例比賽" }],
    ...(msgr ? [["account", "chat", { en: "Messenger", zh: "Messenger" }]] : []),
    ["account", "user", { en: user ? "Account" : "Sign in", zh: user ? "帳號設定" : "登入" }], ["help", "help", { en: "How to use", zh: "使用說明" }],
  ];
  return (
    <div className="page you" lang={l}>
      <header className="you-head">
        <span className="me-badge big" aria-hidden="true">{initial(me.name)}</span>
        <div><h1 className="h1">{me.name}</h1><p className="home-who">{user ? `@${me.user.username}` : t({ en: "Guest", zh: "訪客" })}</p></div>
      </header>
      {user || r ? (
        <section className="you-skill" aria-label={t({ en: "Rating", zh: "評分" })}>
          {user && sk === null ? <div className="home-skel" aria-hidden="true" /> : r ? (
            <>
              <div className="cc-big"><b className="you-rating">{r.games > 0 && Number.isFinite(shown(r)) ? shown(r).toFixed(1) : t(NEW)}</b>{r.provisional && r.games > 0 && <span className="dh-prov">{provisional(t, r.games)}</span>}{trend.length > 1 && <Spark values={trend} label={t({ en: "Rating trend", zh: "評分趨勢" })} />}</div>
              <p className="you-sub">{t({ en: "Rating", zh: "評分" })}</p>
              <div className="cc-facts">
                <span><b>{r.games}</b><em>{t({ en: "Games", zh: "場數" })}</em></span>
                <span><b className="good">{r.wins}</b><em>{t({ en: "Won", zh: "勝" })}</em></span>
                <span><b className="bad">{r.losses}</b><em>{t({ en: "Lost", zh: "負" })}</em></span>
              </div>
            </>
          ) : <p className="empty-line">{t({ en: "No rating yet", zh: "還沒有評分" })}</p>}
          {sk?.waiting?.length > 0 && (
            <ul className="you-wait">
              {sk.waiting.map((w) => (
                <li key={`${w.m}~${w.i}`}>
                  <span><b>{w.title || w.m}</b><em>{t({ en: "Who won?", zh: "誰贏了？" })}</em></span>
                  <button className="btn sm primary" disabled={busy} onClick={() => result(w, true)}>{t({ en: "I won", zh: "我贏" })}</button>
                  <button className="btn sm ghost" disabled={busy} onClick={() => result(w, false)}>{t({ en: "I lost", zh: "我輸" })}</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {!user && <a className="btn primary wide" href="#/account?mode=up">{t({ en: "Create account", zh: "建立帳號" })}</a>}
      <NextGameReminder t={t} l={l} />
      <WeekProgress t={t} l={l} sums={sums} hist={hist} rating={r} plan={me.plan} />
      <nav className="you-links" aria-label={t({ en: "More", zh: "更多" })}>
        {LINKS.map(([k, ic, lab]) => <a key={k + lab.en} href={`#/${k}`}><Icon name={ic} size={20} /><span>{t(lab)}</span><Icon name="next" size={18} /></a>)}
      </nav>
      <div className="seg you-lang" role="radiogroup" aria-label={t({ en: "Language", zh: "語言" })}>
        {LANGS.map(([k, n]) => <button key={k} type="button" role="radio" lang={k} aria-checked={l === k} onClick={() => { setLang(k); if (user) saveProfile({ lang: k }).catch(() => {}); }}>{n}</button>)}
      </div>
      {user ? <button className="btn ghost wide" onClick={() => { forgetThread(); signOut().then(() => go("")); }}>{t({ en: "Sign out", zh: "登出" })}</button>
        : <button className="btn ghost wide" onClick={() => { forgetThread(); leaveGuest(); go(""); }}>{t({ en: "Leave demo", zh: "離開 Demo" })}</button>}
    </div>
  );
}
