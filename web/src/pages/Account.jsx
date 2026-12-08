import { useEffect, useState } from "react";
import { call, useAccount, signIn, signUp, signOut, saveProfile, telegramCode, telegramUnlink, deleteAccount, unlinkLogin, oauthStart } from "../account.js";
import { agentStatus, AGENT_URL } from "../agent.js";
import { loadMatches } from "../match/analytics.js";
import { memory } from "../memory.js";
import { useLang, pick, setLang, LANGS } from "../i18n.js";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { StartPanel } from "../player/Start.jsx";
import SocialLogin, { useProviders, FbLogo, IgGlyph, PROVIDER_NAME, OAUTH_ERRORS } from "../components/SocialLogin.jsx";

// The account area: Account, Try demo and How to use, one strip of sub-pages like the match views
export function AccountNav({ page }) {
  const l = useLang(), { user } = useAccount();
  const items = [["account", user ? { en: "Account", zh: "帳號" } : { en: "Sign in", zh: "登入" }], ["demo", { en: "Try demo", zh: "試用範例" }], ["help", { en: "How to use", zh: "使用說明" }]];
  return (
    <nav className="subnav" aria-label={pick({ en: "Account area", zh: "帳號區" }, l)}>
      {items.map(([k, t]) => <a key={k} href={`#/${k}`} aria-current={page === k ? "page" : undefined}>{pick(t, l)}</a>)}
    </nav>
  );
}

// one-shot message for the next render of this page (after delete or sign out)
let flash = null;

export default function Account() {
  const { user, offline } = useAccount();
  const l = useLang();
  const [oerr] = useState(() => OAUTH_ERRORS[new URLSearchParams(location.hash.split("?")[1] || "").get("oauth_error")] ?? null);
  return (
    <div className="page acct" lang={l}>
      <AccountNav page="account" />
      {oerr && <p className="notice" role="alert">{pick(oerr, l)}</p>}
      {user === undefined ? <p className="muted">{pick({ en: "Checking your session…", zh: "正在確認登入狀態…" }, l)}</p>
        : user ? <Signed user={user} /> : <SignedOut offline={offline} />}
    </div>
  );
}

function Field({ id, label, hint, error, ...p }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hint ? id + "-h" : undefined} aria-invalid={error ? true : undefined} {...p} />
      {hint && <span id={id + "-h"} className="field-hint">{hint}</span>}
    </div>
  );
}

function Password({ id, label, hint, ...p }) {
  const [show, setShow] = useState(false), l = useLang();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="pw">
        <input id={id} type={show ? "text" : "password"} aria-describedby={hint ? id + "-h" : undefined} {...p} />
        <button type="button" className="pw-toggle" aria-pressed={show} aria-controls={id} onClick={() => setShow(!show)}>
          {show ? pick({ en: "Hide", zh: "隱藏" }, l) : pick({ en: "Show", zh: "顯示" }, l)}</button>
      </div>
      {hint && <span id={id + "-h"} className="field-hint">{hint}</span>}
    </div>
  );
}

function SignedOut({ offline }) {
  const l = useLang(), t = (o) => pick(o, l);
  const [mode, setMode] = useState(() => (new URLSearchParams(location.hash.split("?")[1] || "").get("mode") === "up" ? "up" : "in"));
  const [f, setF] = useState({ username: "", password: "", name: "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const [note] = useState(() => { const n = flash; flash = null; return n; });
  const up = mode === "up";
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await (up ? signUp(f) : signIn(f)); go(""); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <>
      <header className="report-head">
        <div>
          <h1 className="h1">{up ? t({ en: "Create an account", zh: "建立帳號" }) : t({ en: "Sign in", zh: "登入" })}</h1>
        </div>
      </header>
      {note && <p className="notice ok-note" role="status">{t(note)}</p>}
      {offline && <div className="notice" role="alert"><b>{t({ en: "The account service is not reachable", zh: "無法連到帳號服務" })}</b> {t({ en: `at ${AGENT_URL}. You can still try the demo as a guest.`, zh: `（${AGENT_URL}）。你仍可以訪客身分試用範例。` })}</div>}
      <div className="acct-split">
        <form className="panel acct-form" onSubmit={submit} noValidate>
          <div className="seg" role="radiogroup" aria-label={t({ en: "Sign in or create an account", zh: "登入或建立帳號" })}>
            <button type="button" role="radio" aria-checked={!up} onClick={() => { setMode("in"); setErr(null); }}>{t({ en: "Sign in", zh: "登入" })}</button>
            <button type="button" role="radio" aria-checked={up} onClick={() => { setMode("up"); setErr(null); }}>{t({ en: "Create account", zh: "建立帳號" })}</button>
          </div>
          <Field id="acct-user" label={t({ en: "Username", zh: "使用者名稱" })} autoComplete="username" autoCapitalize="none" spellCheck={false} required
            value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} error={!!err}
            hint={up ? t({ en: "3–32 letters or digits", zh: "3–32 個英數字元" }) : null} />
          {up && <Field id="acct-name" label={t({ en: "Display name (optional)", zh: "顯示名稱（選填）" })} autoComplete="nickname" maxLength={60}
            value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
          <Password id="acct-pw" label={t({ en: "Password", zh: "密碼" })} autoComplete={up ? "new-password" : "current-password"} required minLength={up ? 8 : undefined}
            value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} aria-invalid={err ? true : undefined}
            hint={up ? t({ en: "8+ characters", zh: "至少 8 個字元" }) : null} />
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn primary wide" disabled={busy || offline || !f.username.trim() || !f.password} aria-busy={busy}>
            {busy ? t({ en: "One moment…", zh: "請稍候…" }) : up ? t({ en: "Create account", zh: "建立帳號" }) : t({ en: "Sign in", zh: "登入" })}</button>
          <SocialLogin next="#/" divider={{ en: "or", zh: "或" }} />
        </form>
        <aside className="acct-guest">
          <h2>{t({ en: "Try demo", zh: "試用 Demo" })}</h2>
          <StartPanel compact guestOnly />
        </aside>
      </div>
    </>
  );
}

function Signed({ user }) {
  const l = useLang(), t = (o) => pick(o, l);
  const [out, setOut] = useState(false);
  return (
    <>
      <header className="report-head">
        <div>
          <span className="tag">{t({ en: "Account", zh: "帳號" })} · @{user.username}</span>
          <h1 className="h1">{user.name}</h1>
        </div>
        <div className="cta-row">
          <button className="btn ghost" disabled={out} aria-busy={out} onClick={() => { setOut(true); flash = { en: "Signed out.", zh: "已登出。" }; signOut().catch(() => setOut(false)); }}>{t({ en: "Sign out", zh: "登出" })}</button>
        </div>
      </header>
      <div className="acct-grid">
        <Profile user={user} />
        <Matches user={user} />
        <Telegram user={user} />
        <Messenger user={user} />
        <Logins user={user} />
        <Forget user={user} />
      </div>
    </>
  );
}

function Profile({ user }) {
  const l = useLang(), t = (o) => pick(o, l), { athletes } = useAccount();
  const [name, setName] = useState(user.name), [ath, setAth] = useState(user.athlete ?? "");
  const [hand, setHand] = useState(user.hand ?? ""), [level, setLevel] = useState(user.level ?? ""), [club, setClub] = useState(user.club ?? "");
  const [state, setState] = useState(null);
  const dirty = name.trim() !== user.name || (ath || null) !== user.athlete || (hand || null) !== (user.hand ?? null) || (level || null) !== (user.level ?? null) || club.trim() !== (user.club ?? "");
  const save = async (b) => { setState("busy"); try { await saveProfile(b); setState("saved"); } catch (x) { setState(x.message); } };
  return (
    <section className="panel acct-profile" aria-labelledby="pf-h">
      <h2 className="panel-h" id="pf-h">{t({ en: "Profile", zh: "個人資料" })}</h2>
      <form onSubmit={(e) => { e.preventDefault(); save({ name, athlete: ath || null, hand: hand || null, level: level || null, club }); }}>
        <Field id="pf-name" label={t({ en: "Display name", zh: "顯示名稱" })} maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setState(null); }} />
        <div className="pf-row">
          <label className="field"><span className="label">{t({ en: "Plays", zh: "持拍手" })}</span>
            <select value={hand} onChange={(e) => { setHand(e.target.value); setState(null); }}>
              <option value="">{t({ en: "Not set", zh: "未設定" })}</option><option value="right">{t({ en: "Right-handed", zh: "右手" })}</option><option value="left">{t({ en: "Left-handed", zh: "左手" })}</option>
            </select></label>
          <label className="field"><span className="label">{t({ en: "Level", zh: "程度" })}</span>
            <select value={level} onChange={(e) => { setLevel(e.target.value); setState(null); }}>
              <option value="">{t({ en: "Not set", zh: "未設定" })}</option><option value="club">{t({ en: "Club", zh: "業餘" })}</option><option value="school">{t({ en: "School team", zh: "校隊" })}</option><option value="elite">{t({ en: "Elite", zh: "菁英" })}</option>
            </select></label>
        </div>
        <Field id="pf-club" label={t({ en: "Club or team (optional)", zh: "球隊或俱樂部（選填）" })} maxLength={60} value={club} onChange={(e) => { setClub(e.target.value); setState(null); }} />
        <fieldset className="field">
          <legend>{t({ en: "Your athlete", zh: "你的選手" })}</legend>
          <div className="choice" role="radiogroup">
            {[...Object.entries(athletes), ["", t({ en: "Neither", zh: "都不是" })]].map(([k, n]) => (
              <label key={k || "none"}><input type="radio" name="athlete" value={k} checked={ath === k} onChange={() => { setAth(k); setState(null); }} /><span>{n}</span></label>
            ))}
          </div>
        </fieldset>
        <div className="row-end">
          {state === "saved" && !dirty && <span className="ok" role="status">{t({ en: "Saved", zh: "已儲存" })}</span>}
          {state && !["saved", "busy"].includes(state) && <span className="err" role="alert">{state}</span>}
          <button className="btn primary sm" disabled={!dirty || !name.trim() || state === "busy"} aria-busy={state === "busy"}>{t({ en: "Save", zh: "儲存" })}</button>
        </div>
      </form>
      <div className="field">
        <span className="label" id="pf-lang">{t({ en: "Language", zh: "語言" })}</span>
        <div className="seg" role="radiogroup" aria-labelledby="pf-lang">
          {LANGS.map(([k, n]) => <button key={k} type="button" role="radio" lang={k} aria-checked={l === k} onClick={() => { setLang(k); saveProfile({ lang: k }).catch(() => {}); }}>{n}</button>)}
        </div>
      </div>
    </section>
  );
}

function Matches({ user }) {
  const l = useLang(), t = (o) => pick(o, l), { athletes } = useAccount();
  const [ms, setMs] = useState(null);
  useEffect(() => { loadMatches().then((d) => setMs(d.matches)).catch(() => setMs([])); }, []);
  const name = athletes[user.athlete];
  const mine = (ms || []).map((m, k) => ({ m, k })).filter(({ m }) => name && Object.values(m.names).includes(name));
  return (
    <section className="panel acct-matches" aria-labelledby="mt-h">
      <h2 className="panel-h" id="mt-h">{t({ en: "Your matches", zh: "你的比賽" })}</h2>
      {!name ? <p className="empty-line">{t({ en: "No athlete chosen", zh: "尚未選擇選手" })}</p>
        : ms === null ? <p className="empty-line">{t({ en: "Loading…", zh: "載入中…" })}</p>
          : (
            <ul className="acct-list">
              {mine.map(({ m, k }) => (
                <li key={m.video}>
                  <a href={`#/${k ? "match?tab=compare" : "match"}`} onClick={(e) => { e.preventDefault(); go(k ? "match?tab=compare" : "match"); }}>
                    <b>{m.names.A} <span className="vs">vs</span> {m.names.B}</b>
                    <span className="row-sub">{m.rallies.length} {t({ en: "rallies", zh: "個回合" })}</span>
                  </a>
                  <span className={`badge ${k ? "" : "full"}`}>{k ? t({ en: "Shot labels, no video", zh: "只有標註，無影片" }) : t({ en: "Full analysis", zh: "完整分析" })}</span>
                </li>
              ))}
            </ul>
          )}
      <p className="small"><a className="link" href="#/matches">{t({ en: `My matches (${user.matches ?? 0})`, zh: `我的比賽（${user.matches ?? 0}）` })}</a> · <a className="link" href="#/me">{t({ en: "My data", zh: "我的數據" })}</a></p>
    </section>
  );
}

// Messenger: the same link code as Telegram (agent/src/channels/messenger.js); shown only while the station has it on
function Messenger({ user }) {
  const l = useLang(), t = (o) => pick(o, l);
  const [on, setOn] = useState(false);
  useEffect(() => { call("/api/messenger").then((j) => setOn(!!j.enabled)).catch(() => {}); }, []);
  if (!on) return null;
  const tg = user.telegram;
  return (
    <section className="panel acct-tg" aria-labelledby="ms-h">
      <h2 className="panel-h" id="ms-h">Messenger</h2>
      <p className="acct-state"><i className={user.messenger?.linked ? "on" : ""} aria-hidden="true" />{user.messenger?.linked ? t({ en: "Linked", zh: "已連結" }) : t({ en: "Not linked", zh: "尚未連結" })}</p>
      {!user.messenger?.linked && tg.code && <p><code className="tg-code">/link {tg.code}</code></p>}
      {!user.messenger?.linked && !tg.code && <button className="btn primary sm" onClick={() => telegramCode()}>{t({ en: "Get a link code", zh: "取得連結碼" })}</button>}
    </section>
  );
}

function Telegram({ user }) {
  const l = useLang(), t = (o) => pick(o, l), tg = user.telegram;
  const [bot, setBot] = useState(undefined), [err, setErr] = useState(null), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  useEffect(() => { agentStatus().then((s) => setBot(s.telegram?.bot ?? null)).catch(() => setBot(null)); }, []);
  const act = async (p) => { setBusy(true); setErr(null); try { await p(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const until = tg.expires ? new Date(tg.expires).toLocaleTimeString(l, { hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <section className="panel acct-tg" aria-labelledby="tg-h">
      <h2 className="panel-h" id="tg-h">{t({ en: "Telegram coach", zh: "Telegram 教練" })}</h2>
      <p className="acct-state"><i className={tg.linked ? "on" : ""} aria-hidden="true" />{tg.linked ? t({ en: `Linked${tg.name ? ` to ${tg.name}` : ""}`, zh: `已連結${tg.name ? `：${tg.name}` : ""}` }) : t({ en: "Not linked", zh: "尚未連結" })}</p>
      {!tg.linked && (
        <ol className="setup">
          <li><span>{t({ en: "Telegram bot:", zh: "Telegram 機器人：" })} <b>{bot ? `@${bot}` : bot === null ? t({ en: "not set up", zh: "未啟用" }) : "…"}</b></span></li>
          <li><span>{t({ en: "Send", zh: "傳送" })} <code>/start</code></span></li>
          <li><span>{t({ en: "Send your link code:", zh: "傳送你的連結碼：" })}{tg.code ? <> <code className="tg-code">/link {tg.code}</code>
            <button type="button" className="link" onClick={() => navigator.clipboard?.writeText(`/link ${tg.code}`).then(() => setCopied(true))}>{copied ? t({ en: "Copied", zh: "已複製" }) : t({ en: "Copy", zh: "複製" })}</button>
            <span className="row-sub"> · {t({ en: `until ${until}`, zh: `至 ${until}` })}</span></> : null}</span></li>
        </ol>
      )}
      <div className="row-end">
        {err && <span className="err" role="alert">{err}</span>}
        {tg.linked
          ? <button className="btn ghost sm" disabled={busy} onClick={() => act(telegramUnlink)}>{t({ en: "Unlink Telegram", zh: "取消連結" })}</button>
          : <button className="btn primary sm" disabled={busy} aria-busy={busy} onClick={() => { setCopied(false); act(telegramCode); }}>{tg.code ? t({ en: "New code", zh: "產生新連結碼" }) : t({ en: "Get a link code", zh: "取得連結碼" })}</button>}
      </div>
    </section>
  );
}

// how this account signs in: its password, and Facebook or Instagram (oauth.js); shown when the station offers either
function Logins({ user }) {
  const l = useLang(), t = (o) => pick(o, l), pv = useProviders();
  const [busy, setBusy] = useState(null), [err, setErr] = useState(null);
  const linked = user.logins || {};
  const shown = ["facebook", "instagram"].filter((p) => pv?.[p] || linked[p]);
  if (!shown.length) return null;
  const ways = (user.password ? 1 : 0) + Object.keys(linked).length;
  const unlink = async (p) => { setBusy(p); setErr(null); try { await unlinkLogin(p); } catch (x) { setErr(x.message); } finally { setBusy(null); } };
  return (
    <section className="panel acct-logins" aria-labelledby="lg-h">
      <h2 className="panel-h" id="lg-h">{t({ en: "Sign-in methods", zh: "登入方式" })}</h2>
      <ul className="login-list">
        <li><span className="login-ic pw" aria-hidden="true"><Icon name="lock" size={16} /></span>
          <span><b>{t({ en: "Password", zh: "密碼" })}</b><em>{user.password ? `@${user.username}` : t({ en: "Not set", zh: "未設定" })}</em></span></li>
        {shown.map((p) => {
          const x = linked[p], only = x && ways < 2;
          return (
            <li key={p}><span className={`login-ic ${p}`} aria-hidden="true">{p === "facebook" ? <FbLogo size={18} /> : <IgGlyph size={22} />}</span>
              <span><b>{PROVIDER_NAME[p]}</b><em>{x ? t({ en: `Linked${x.name ? `: ${x.name}` : ""}`, zh: `已連結${x.name ? `：${x.name}` : ""}` }) : t({ en: "Not linked", zh: "尚未連結" })}</em></span>
              {x ? <button type="button" className="btn ghost sm" disabled={only || busy === p} aria-busy={busy === p} title={only ? t({ en: "This is the only way into this account", zh: "這是登入這個帳號的唯一方式" }) : undefined} onClick={() => unlink(p)}>{t({ en: "Unlink", zh: "取消連結" })}</button>
                : pv?.[p] ? <a className="btn ghost sm" href={oauthStart(p, "#/account")}>{t({ en: "Link", zh: "連結" })}</a> : null}
            </li>
          );
        })}
      </ul>
      {err && <p className="err" role="alert">{err}</p>}
      <a className="link" href="#/privacy">{t({ en: "Privacy policy", zh: "隱私權政策" })}</a>
    </section>
  );
}

function Forget({ user }) {
  const l = useLang(), t = (o) => pick(o, l), noPw = user.password === false;
  const [pw, setPw] = useState(""), [local, setLocal] = useState(true), [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const run = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      flash = { en: "Account deleted", zh: "帳號已刪除" };
      await deleteAccount(noPw ? { confirm: pw } : pw);
      if (local) memory.reset();
    } catch (x) { flash = null; setErr(x.message); setBusy(false); }
  };
  return (
    <section className="panel acct-forget" aria-labelledby="fg-h">
      <h2 className="panel-h" id="fg-h">{t({ en: "Delete my data", zh: "刪除我的資料" })}</h2>
      <p className="small">{t({ en: "Deletes your account and all your data. Cannot be undone.", zh: "刪除帳號和所有資料，無法復原。" })}</p>
      <form onSubmit={run}>
        {noPw ? <Field id="fg-pw" label={t({ en: `Type your username, ${user.username}, to confirm`, zh: `輸入你的使用者名稱 ${user.username} 以確認` })} autoComplete="off" autoCapitalize="none" spellCheck={false} value={pw} onChange={(e) => setPw(e.target.value)} />
          : <Password id="fg-pw" label={t({ en: "Your password, to confirm", zh: "輸入密碼以確認" })} autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />}
        <label className="check"><input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} />{t({ en: "Also reset the player memory kept in this browser", zh: "同時重設這個瀏覽器裡的球員記憶" })}</label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn danger" disabled={!pw || (noPw && pw.trim().toLowerCase() !== user.username) || busy} aria-busy={busy}>{busy ? t({ en: "Deleting…", zh: "刪除中…" }) : t({ en: `Delete everything about ${user.name}`, zh: `刪除 ${user.name} 的所有資料` })}</button>
      </form>
    </section>
  );
}
