import { useLang, pick } from "../i18n.js";
import { TITLE, INTRO, SECTIONS, UPDATED } from "../privacy.js";

// #/privacy: the privacy policy in the interface language (the same text as public/privacy.html, which has both)
export default function Privacy() {
  const l = useLang(), t = (o) => pick(o, l);
  return (
    <article className="page privacy-page" lang={l}>
      <header className="report-head">
        <div>
          <span className="tag">ShuttleCoach · {t({ en: `Updated ${UPDATED}`, zh: `更新日期 ${UPDATED}` })}</span>
          <h1 className="h1">{t(TITLE)}</h1>
          <p className="muted">{t(INTRO)}</p>
        </div>
      </header>
      {SECTIONS.map((s) => (
        <section key={s.h.en}>
          <h2>{t(s.h)}</h2>
          {s.p?.map((x) => <p key={x.en}>{t(x)}</p>)}
          {s.li && <ul>{s.li.map((x) => <li key={x.en}>{x.b && <b>{t(x.b)} </b>}{t(x)}</li>)}</ul>}
        </section>
      ))}
      <p className="tiny muted"><a className="link" href="/privacy.html">{t({ en: "This policy as a plain page, in both languages", zh: "本政策的純文字頁面（中英對照）" })}</a></p>
    </article>
  );
}
