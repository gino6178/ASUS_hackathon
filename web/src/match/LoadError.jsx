import { tr } from "../lang.js";

// A match whose files could not be loaded (a mistyped or expired ?m= link, or the network): what happened and a way
// back to the sample match. A missing match has already been forgotten on this device (matchdata.js forgetMatch), so
// it does not come back on the next visit. `to` is the page to reopen on the sample (match, report, scout…).
export default function LoadError({ err, to = "match" }) {
  const missing = err?.status === 404;
  return (
    <div className="notice load-err" role="alert">
      <b>{missing ? tr("This match could not be found ({id}).", { id: err.match || "?" }) : tr("The match data did not load.")}</b>
      <p>{missing ? tr("The link may be mistyped or the analysis was removed.") : tr("Check the connection and try again.")}</p>
      <p className="load-err-act">
        <a className="btn primary sm" href={`#/${to}?m=sample`}>{tr("Open the sample match")}</a>
        {!missing && <button type="button" className="btn ghost sm" onClick={() => location.reload()}>{tr("Try again")}</button>}
      </p>
    </div>
  );
}
