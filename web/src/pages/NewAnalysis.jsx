import { useT } from "../player/ui.jsx";
import Icon from "../components/Icon.jsx";

// New analysis: the two ways a match gets in (a recorded video, or the live camera), side by side.
export default function NewAnalysis() {
  const [t, l] = useT();
  return (
    <div className="page new" lang={l}>
      <header className="report-head">
        <div>
          <h1 className="h1">{t({ en: "Add a match", zh: "新增一場比賽" })}</h1>
        </div>
      </header>
      <div className="new-grid">
        <a className="new-card" href="#/analyze">
          <Icon name="upload" size={32} />
          <h2>{t({ en: "Upload video", zh: "上傳影片" })}</h2>
          <span className="btn primary">{t({ en: "Choose a video", zh: "選擇影片" })}</span>
        </a>
        <a className="new-card live" href="#/live">
          <Icon name="camera" size={32} />
          <h2>{t({ en: "Live camera", zh: "即時鏡頭" })}</h2>
          <span className="btn ghost">{t({ en: "Start the camera", zh: "開啟鏡頭" })}</span>
        </a>
      </div>
      <a className="btn ghost new-foot" href="#/demo"><Icon name="film" size={18} />{t({ en: "Example matches", zh: "範例比賽" })}</a>
    </div>
  );
}
