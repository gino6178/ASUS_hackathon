import { useEffect, useState } from "react";
import { useLang, pick } from "../i18n.js";
import { tr } from "../lang.js";
import "./roundtable.css";

// The round table's source line. The page opens on the prepared meeting (written by code from this match's numbers,
// so there is something to read within a second) while the coach agents hold the live meeting on the local model, which
// takes 15–30 s. This line says which of the two is on screen, how long the live one has been running, and offers it
// when it is in ("See the live meeting"), or a new live run once it is over ("Meet again (live)"). The page shows it
// above the table and again above the plan while the prepared meeting is the one shown.
//   view   "prepared" | "live": the meeting on screen
//   run    { state: "asking" | "done" | "failed", t0 (when asking), ms (when done) }: the latest live run
//   live   the live meeting shown (its ms, its verified turns), when view is "live"
//   where  "top" | "plan": the plan's copy is shorter

// seconds since t0, ticking on its own so the page does not re-render every second
function Secs({ t0 }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  return <span className="rtl-secs">{Math.max(0, Math.round((now - t0) / 1000))}</span>;
}

export default function LiveBar({ view, run, live, onShow, onRun, where = "top" }) {
  const l = useLang(), t = (en, zh) => pick({ en, zh }, l);
  const onLive = view === "live" && !!live, asking = run.state === "asking", ready = !onLive && run.state === "done";
  const s = Math.max(1, Math.round((live?.ms ?? 0) / 1000)), v = live?.verified ?? 0, n = live?.talk?.length ?? 0;
  return (
    <div className={`rtl-bar noprint ${onLive ? "live" : "prep"} ${ready ? "ready" : ""} ${where}`} role="status" aria-live="polite">
      <span className="rtl-badge">{onLive ? t("Live meeting", "即時會議") : t("Prepared meeting", "預備版會議")}</span>
      <p className="rtl-text">
        {onLive
          ? t(`Held just now by the coach agents on the local model, in ${s} s.${v ? ` ${v} of ${n} turns passed the number check.` : ""}`,
            `教練代理人剛在本地模型上開完的會，花了 ${s} 秒。${v ? `${v}/${n} 則發言通過數字核對。` : ""}`)
          : where === "plan" ? t("This plan comes from the prepared meeting, written from the match's numbers.", "這份計畫來自預備版會議，依比賽數據整理。")
          : run.state === "asking" ? t("Written by code from this match's numbers, so you can read it right away. The live meeting appears here when it is in.",
            "依這場比賽的數據先整理好，現在就能讀；即時會議開完後會出現在這裡。")
          : t("Written by code from this match's numbers, not by the coach agents.", "依這場比賽的數據由程式整理，不是教練代理人即時開的會。")}
      </p>
      <div className="rtl-act">
        {asking && (
          <span className="rtl-wait" aria-live="off"><span className="dots" aria-hidden="true"><i /><i /><i /></span>
            {onLive ? t(<>Meeting again… <Secs t0={run.t0} /> s</>, <>重新開會中… <Secs t0={run.t0} /> 秒</>)
              : t(<>The coaches are meeting live… <Secs t0={run.t0} /> s</>, <>教練們正在即時開會… <Secs t0={run.t0} /> 秒</>)}
          </span>
        )}
        {ready && <>
          <span className="rtl-ok">{"✓"} {t(`The live meeting is in (${Math.max(1, Math.round(run.ms / 1000))} s)`, `即時會議開完了（${Math.max(1, Math.round(run.ms / 1000))} 秒）`)}</span>
          <button type="button" className="btn primary sm" onClick={onShow}>{t("See the live meeting", "看即時會議")} ›</button>
        </>}
        {run.state === "failed" && <span className="rtl-down" role="alert">{tr("Coaches unavailable")}</span>}
        {!asking && !ready && <button type="button" className="btn ghost sm" onClick={onRun}>{t("Meet again (live)", "重新開會（即時）")}</button>}
      </div>
    </div>
  );
}
