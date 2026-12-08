import { useState } from "react";
import { useAccount, signIn } from "../account.js";
import { useLang, pick, setLang } from "../i18n.js";
import { chooseGuest } from "../player/me.js";
import { SAMPLE_PLAYERS } from "../player/catalog.js";
import SocialLogin from "../components/SocialLogin.jsx";
import { go } from "../App.jsx";
import Loop from "../components/Loop.jsx";
import "./entry.css";

// The way in, and nothing else: sign in, Facebook / Instagram (only when the station has them), create an account,
// or Try demo, which opens the simulated account (the sample player with the most matches).
export default function Entry() {
  const l = useLang(), t = (o) => pick(o, l), zh = l === "zh-TW";
  const { offline } = useAccount();
  const [f, setF] = useState({ username: "", password: "" });
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false);
  const demo = SAMPLE_PLAYERS.find((p) => p.best) || SAMPLE_PLAYERS[0];
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await signIn(f); go(""); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="entry" lang={l}>
      <Loop eager src="media/entry/hero.mp4" poster="media/entry/hero.jpg" portrait={{ src: "media/entry/hero-portrait.mp4", poster: "media/entry/hero-portrait.jpg" }} className="entry-bg" />
      <a className="entry-brand" href="#/welcome">
        <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M10 48 C 22 8, 42 8, 54 30" /><circle cx="54" cy="30" r="5" /></svg>
        <h1>ShuttleCoach</h1>
      </a>
      <form className="entry-card" onSubmit={submit}>
        <input aria-label={t({ en: "Username", zh: "使用者名稱" })} placeholder={t({ en: "Username", zh: "使用者名稱" })} autoComplete="username"
          autoCapitalize="none" spellCheck={false} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} aria-invalid={err ? true : undefined} />
        <input type="password" aria-label={t({ en: "Password", zh: "密碼" })} placeholder={t({ en: "Password", zh: "密碼" })} autoComplete="current-password"
          value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} aria-invalid={err ? true : undefined} />
        {err && <p className="entry-err" role="alert">{err}</p>}
        <button className="btn primary entry-wide" disabled={busy || offline || !f.username.trim() || !f.password} aria-busy={busy}>
          {busy ? t({ en: "Logging in…", zh: "登入中…" }) : t({ en: "Log in", zh: "登入" })}
        </button>
        <SocialLogin next="#/" divider={{ en: "or", zh: "或" }} />
        <hr />
        <a className="btn ghost entry-wide" href="#/account?mode=up">{t({ en: "Create new account", zh: "建立新帳號" })}</a>
        <button type="button" className="btn entry-wide entry-demo" onClick={() => { chooseGuest(demo.name); go(""); }}>
          {t({ en: "Try demo", zh: "試用 Demo" })}
        </button>
      </form>
      <button type="button" className="entry-lang" onClick={() => setLang(zh ? "en" : "zh-TW")} lang={zh ? "en" : "zh-TW"}>
        {zh ? "English" : "中文"}
      </button>
    </div>
  );
}
