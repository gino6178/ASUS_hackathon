import { useState } from "react";
import { AccountNav } from "./Account.jsx";
import { STEPS } from "../tour/steps.js";
import { startTour } from "../tour/Tour.jsx";
import { useLang, pick } from "../i18n.js";
import { go } from "../App.jsx";
import Icon from "../components/Icon.jsx";
import { useMe } from "../player/me.js";

// How to use: the tour's steps on one page, each with a picture from the running app and a link to the page itself.
export default function Help() {
  const l = useLang(), t = (o) => pick(o, l), me = useMe();
  const steps = STEPS.filter((s) => s.route != null);
  return (
    <div className="page help" lang={l}>
      {me.mode === "guest" ? <GuestNav t={t} /> : <AccountNav page="help" />}
      <header className="report-head">
        <div>
          <h1 className="h1">{t({ en: "How to use", zh: "使用說明" })}</h1>
        </div>
        <div className="cta-row">
          <button className="btn primary" onClick={startTour}><Icon name="help" size={18} />{t({ en: "Guided tour", zh: "導覽" })}</button>
          <a className="btn ghost" href="#/demo" onClick={(e) => { e.preventDefault(); go("demo"); }}>{t({ en: "Example matches", zh: "範例比賽" })}</a>
        </div>
      </header>
      <ol className="howto">
        {steps.map((s, k) => <Step key={s.id} s={s} n={k + 1} t={t} />)}
      </ol>
      <section className="howto-more">
        <h2 className="panel-h">{t({ en: "Live camera", zh: "即時鏡頭" })}</h2>
        <ol className="howto-live">
          <li>{t({ en: "Open Live and turn on the camera (on a phone, the back camera).", zh: "打開「Live」並開啟鏡頭（手機會用後鏡頭）。" })}</li>
          <li>{t({ en: "Put the phone on a stand, high up behind a baseline, so the whole court is in view. If the lines miss, press Adjust corners and drag the four dots onto the corners.", zh: "把手機放在腳架上，架在底線後方高處，讓整個球場入鏡。如果邊線對不準，按「調整四個角」，把四個點拖到球場的四個角。" })}</li>
          <li>{t({ en: "Press Start live analysis. One person at a time, up to 10 minutes.", zh: "按「開始即時分析」。一次一人，最多 10 分鐘。" })}</li>
        </ol>
        <a className="link" href="#/live">{t({ en: "Go to Live", zh: "前往 Live" })}</a>
      </section>
      <section className="howto-more">
        <h2 className="panel-h">{t({ en: "Account", zh: "帳號" })}</h2>
        <a className="link" href="#/account">{t({ en: "Go to Account", zh: "前往帳號頁" })}</a>
      </section>
    </div>
  );
}

// The account area's strip for a demo guest: no "Try demo", the guest is in the demo already (AccountNav's look)
function GuestNav({ t }) {
  return (
    <nav className="subnav" aria-label={t({ en: "Account area", zh: "帳號區" })}>
      <a href="#/account">{t({ en: "Sign in", zh: "登入" })}</a>
      <a href="#/help" aria-current="page">{t({ en: "How to use", zh: "使用說明" })}</a>
    </nav>
  );
}

function Step({ s, n, t }) {
  const [broken, setBroken] = useState(false);
  return (
    <li className="howto-step">
      {s.media && !broken && (
        <figure><img src={import.meta.env.BASE_URL + s.media} alt={t(s.title)} loading="lazy" decoding="async" onError={() => setBroken(true)} /></figure>
      )}
      <div>
        <span className="step-n mono">{String(n).padStart(2, "0")}</span>
        <h2>{t(s.title)}</h2>
        <p>{t(s.body)}</p>
        <a className="link" href={`#/${s.route}`} onClick={(e) => { e.preventDefault(); go(s.route); }}>{t({ en: "Go there", zh: "前往這一頁" })}</a>
      </div>
    </li>
  );
}
