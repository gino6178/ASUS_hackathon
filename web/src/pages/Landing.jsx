import Court3D from "../components/Court3D.jsx";
import { go } from "../App.jsx";
import { COACHES, coachText } from "../coaches/personas.js";
import Avatar from "../coaches/Avatar.jsx";
import { useReducedMotion } from "../hooks.js";
import { StartPanel } from "../player/Start.jsx";
import { useT } from "../player/ui.jsx";

// The welcome page (first visit, nobody signed in) and About: what ShuttleCoach is, and three ways in.
const STEPS = [
  ["1", { en: "Record", zh: "錄影" }, { en: "Any fixed camera behind the court. A phone on a tripod is enough.", zh: "任何固定在球場後方的攝影機，手機架在腳架上就夠了。" }],
  ["2", { en: "Analyse", zh: "分析" }, { en: "The shuttle's flight in 3D, every hit, both players' positions, on our own GPU server.", zh: "在我們自己架設的 GPU 伺服器上，重建羽球 3D 飛行、每一次擊球和雙方站位。" }],
  ["3", { en: "Your data", zh: "你的數據" }, { en: "Every match adds to your own numbers: how you win and lose points, movement, speed, load.", zh: "每場比賽都累積到你的數據：怎麼得分與失分、移動、速度、負荷。" }],
  ["4", { en: "Coached", zh: "教練指導" }, { en: "Four coach agents and a head coach explain it, then agree your week at a round table.", zh: "四位教練＋總教練解讀數據，並在圓桌會議上訂出你這一週的計畫。" }],
];

export default function Landing({ data }) {
  const [t, l] = useT();
  const rally = data?.rally;
  const top = rally ? Math.max(...rally.strokes.map((s) => s.v0)) : 200;
  const apex = rally ? Math.max(...rally.strokes.map((s) => s.apex)) : 4.65;
  const still = useReducedMotion();
  return (
    <div className="landing" lang={l}>
      <section className="hero welcome">
        <Court3D rally={rally} loop={!still} frame={rally ? rally.n - 1 : 0} autoRotate={!still} variant="hero" className="hero-court" />
        <div className="hero-shade" aria-hidden="true" />
        <div className="hero-copy">
          <p className="eyebrow">{t({ en: "Your badminton, measured and coached", zh: "你的羽球，有數據、有教練" })}</p>
          <h1 className="display">Shuttle<br />Coach</h1>
          <p className="lead">{t({ en: "Film a match, get your own data platform: every rally, your trends across matches, and four coaches and a head coach who plan your week.", zh: "拍一場比賽，就有你自己的數據平台：每一個回合、跨比賽的趨勢，還有四位教練＋總教練幫你排好這一週。" })}</p>
          <StartPanel />
        </div>
        <dl className="hud hud-right" aria-label={t({ en: "Sample rally telemetry", zh: "範例回合數據" })}>
          <div><dt>{t({ en: "Peak launch", zh: "最高初速" })}</dt><dd>{Math.round(top)} <small>km/h</small></dd></div>
          <div><dt>{t({ en: "Highest apex", zh: "最高點" })}</dt><dd>{apex.toFixed(2)} <small>m</small></dd></div>
          <div><dt>{t({ en: "Shots", zh: "拍數" })}</dt><dd>{rally?.strokes.length ?? 9}</dd></div>
          <div><dt>{t({ en: "Third-party AI", zh: "第三方 AI" })}</dt><dd className="ok">{t({ en: "none", zh: "無" })}</dd></div>
        </dl>
        <p className="hud hud-left">{t({ en: "Live 3D reconstruction · sample rally", zh: "即時 3D 重建 · 範例回合" })} · {data?.event ?? ""}</p>
      </section>

      <section className="band">
        <header className="sec-head"><h2>{t({ en: "From a phone video to your own data", zh: "從一段手機影片，到你自己的數據" })}</h2></header>
        <ol className="steps">
          {STEPS.map(([n, h, b]) => (
            <li key={n}><span className="mono step-n">{n}</span><h3>{t(h)}</h3><p>{t(b)}</p></li>
          ))}
        </ol>
      </section>

      <section className="band">
        <header className="sec-head"><h2>{t({ en: "Four coaches, a head coach and a round table, on our own server", zh: "四位教練＋總教練和一場圓桌會議，跑在我們自己的伺服器" })}</h2></header>
        <div className="staff-row">
          {COACHES.map((c) => (
            <button key={c.id} className="staff-card" style={{ "--cc": c.color }} onClick={() => go(`coach/${c.id}`)}>
              <Avatar coach={c} size={72} />
              <span className="tag">{coachText(c, "kicker")}</span>
              <h3>{c.name}</h3>
              <p>{coachText(c, "blurb")}</p>
            </button>
          ))}
          <button className="staff-card rt" onClick={() => go("roundtable")}>
            <span className="rt-faces">{COACHES.map((c) => <Avatar key={c.id} coach={c} size={40} />)}</span>
            <span className="tag">{t({ en: "Round table", zh: "圓桌會議" })}</span>
            <h3>{t({ en: "Agree the week", zh: "訂出這一週" })}</h3>
            <p>{t({ en: "The four coaches debate the match against your memory, the head coach rules, and agree four goals and a 7-day schedule.", zh: "四位教練依你的比賽和記憶討論，總教練裁決，訂出四個目標和七天的課表。" })}</p>
          </button>
        </div>
        <p className="ai-cap">{t({ en: "Portraits are AI-generated; the coaches are fictional.", zh: "頭像由 AI 生成，教練皆為虛構人物。" })}</p>
      </section>

      <section className="band split">
        <header className="sec-head"><h2>{t({ en: "Advice is tested before it is given", zh: "建議先經過驗證才給你" })}</h2>
          <p className="muted">{t({ en: "Opponent styles are learned from professional rallies. Move your base, replay thousands of rallies, keep the change only if fewer points are lost.", zh: "對手風格從職業比賽的回合學來。調整你的回位點、重播上千個回合，只有失分變少才保留這個改變。" })}</p>
          <button className="btn ghost" onClick={() => go("report")}>{t({ en: "Try it on the sample match", zh: "在範例比賽上試試" })}</button></header>
        <div className="privacy">
          <h3>{t({ en: "Private by design", zh: "從設計開始就保護隱私" })}</h3>
          <ul>
            <li><b>{t({ en: "Self-hosted.", zh: "自己架設。" })}</b> {t({ en: "Everything runs on one GPU server we run ourselves. No third-party AI APIs: your account and your matches stay on that server.", zh: "全部跑在我們自己架設的一台 GPU 伺服器上，不使用第三方 AI API：你的帳號和比賽只存在那台伺服器。" })}</li>
            <li><b>{t({ en: "Your video stays on that server.", zh: "影片留在那台伺服器。" })}</b> {t({ en: "Videos are analysed on that server's own GPU and are not sent to any other service.", zh: "影片在那台伺服器自己的 GPU 上分析，不會送到任何其他服務。" })}</li>
            <li><b>{t({ en: "One button deletes it.", zh: "一個按鈕就能刪除。" })}</b> {t({ en: "Delete my data removes your account and everything stored about you.", zh: "「刪除我的資料」會清除你的帳號和所有關於你的資料。" })}</li>
          </ul>
        </div>
      </section>

      <footer className="foot">
        <span>ShuttleCoach · ASUS UGen AI League 2026 · Battlefield Thunderstorm (Intel Arc Pro B70 32GB)</span>
        <span className="muted">{t({ en: "Prototype: coach briefings are generated from the analysed match data; coach chat runs on a self-hosted language model.", zh: "原型：教練簡報由分析好的比賽數據產生；教練對話使用我們自己架設的語言模型。" })}</span>
        <a className="link" href="#/privacy">{t({ en: "Privacy policy", zh: "隱私權政策" })}</a>
      </footer>
    </div>
  );
}
