import { useEffect, useMemo, useState } from "react";
import { agentVenue } from "../agent.js";
import { tr, isZh } from "../lang.js";
import { askAgent } from "../chat/do.js";
import "./lab.css";

// Find a court: the booking agent's search, replayed on a map. Where the players start (each player's area, rounded
// to about 1 km), the middle, every sports centre it checked (dim when nothing was free), the three fairest, and the
// trip each player would make to the one it booked. Map tiles © OpenStreetMap contributors.
const W = 1120, H = 700, T = 256;
const px = (lat, lon, z) => { const n = T * 2 ** z, s = Math.sin((lat * Math.PI) / 180); return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
const COLORS = ["#F2E6C9", "#6FB6FF", "#FF8A6B", "#5FD39A", "#B9A2FF"];
const STATE = { choosing: "choosing", inviting: "inviting friends", confirming: "waiting for the OK", booked: "booked", cancelled: "cancelled", expired: "expired" };

function useView(points) {
  return useMemo(() => {
    if (!points.length) return null;
    let z = 15;
    for (; z > 9; z--) {
      const xy = points.map((p) => px(p.lat, p.lon, z)), xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
      if (Math.max(...xs) - Math.min(...xs) < W - 300 && Math.max(...ys) - Math.min(...ys) < H - 220) {
        const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
        return { z, x0: cx - W / 2, y0: cy - H / 2 };
      }
    }
    return null;
  }, [points]);
}

export default function Courts() {
  const [v, setV] = useState(null), [err, setErr] = useState(null), [phase, setPhase] = useState(0), [sel, setSel] = useState(null);
  useEffect(() => { const f = () => agentVenue().then((x) => { setV(x); setErr(null); }).catch((e) => setErr(e.message)); f(); const id = setInterval(f, 6000); return () => clearInterval(id); }, []);
  const party = v?.parties.find((p) => p.id === sel) ?? v?.parties.find((p) => p.map?.people?.length > 1) ?? v?.parties.find((p) => p.map?.people?.length) ?? v?.parties[0];
  // replay the search step by step whenever a game is selected
  useEffect(() => { setPhase(0); let k = 0; const id = setInterval(() => { k++; setPhase(k); if (k >= 6) clearInterval(id); }, 1100); return () => clearInterval(id); }, [party?.id]);
  const venues = v?.venues ?? [], people = party?.map?.people ?? [], top = party?.slots ?? [], considered = party?.map?.considered ?? venues.map((x) => ({ ...x, free: true }));
  const booking = party?.booking ? v.upcoming.find((b) => b.id === party.booking) : null;
  const chosen = top.find((s) => s.venue === booking?.venue) ?? top[0];
  // frame the players and the three fairest venues; other venues show where they fall inside that view
  const frame = useMemo(() => (people.length ? [...people, ...top] : venues), [party?.id, venues.length]);
  const view = useView(frame);
  const P = (lat, lon) => { const [x, y] = px(lat, lon, view.z); return [x - view.x0, y - view.y0]; };
  const tiles = [];
  if (view) {
    const n = 2 ** view.z;
    for (let tx = Math.floor(view.x0 / T); tx <= Math.floor((view.x0 + W) / T); tx++) for (let ty = Math.floor(view.y0 / T); ty <= Math.floor((view.y0 + H) / T); ty++)
      if (ty >= 0 && ty < n) tiles.push([tx, ty, ((tx % n) + n) % n]);
  }
  // a sports centre by its Chinese name in Chinese (臺北市中正運動中心), its English one otherwise
  const vname = (x) => { const v0 = venues.find((y) => y.id === (x.venue ?? x.id)) ?? x; return isZh() && v0.local ? v0.local.replace(/^臺北市/, "") : (x.name ?? v0.name ?? ""); };
  const color = (name) => COLORS[Math.max(0, people.findIndex((p) => p.name === name)) % COLORS.length];

  return (
    <div className="page courts-page">
      <header className="report-head">
        <div>
          <h1 className="h1">{tr("Find a court")}</h1>
        </div>
      </header>
      {err && <div className="notice" role="alert"><b>{tr("Courts unavailable")}</b> <button className="link" onClick={() => location.reload()}>{tr("Retry")}</button></div>}
      <div className="cr-grid">
        {/* the map is drawn at a fixed size and centred in its frame, so a phone sees the middle of the search */}
        <div className="cr-map" aria-label={tr("Map of the search")}><div className="cr-layer" style={{ width: W, height: H }}>
          {view && tiles.map(([tx, ty, wx]) => <img key={`${tx}/${ty}`} alt="" src={`https://tile.openstreetmap.org/${view.z}/${wx}/${ty}.png`} style={{ left: tx * T - view.x0, top: ty * T - view.y0 }} />)}
          {view && (
            <svg width={W} height={H}>
              {/* every sports centre checked: dim when it had no free court */}
              {phase >= 3 && considered.map((c, i) => { const [x, y] = P(c.lat, c.lon); return <circle key={c.id} cx={x} cy={y} r={c.free ? 9 : 6} className={`cr-v ${c.free ? "free" : "full"}`} style={{ animationDelay: `${i * 40}ms` }} />; })}
              {phase >= 2 && party?.map?.center && people.length > 1 && (() => { const [x, y] = P(party.map.center.lat, party.map.center.lon); return <g className="cr-mid"><circle cx={x} cy={y} r={34} /><text x={x} y={y + 54} textAnchor="middle">{tr("the middle")}</text></g>; })()}
              {phase >= 5 && chosen && people.map((p) => { const [a, b] = P(p.lat, p.lon), [c, d] = P(chosen.lat, chosen.lon), dd = chosen.dists?.find((x) => x.name === p.name), km = dd ? (dd.min ? tr("~{n} min", { n: dd.min }) : `${dd.km} km`) : ""; return (
                <g key={p.id} className="cr-trip"><line x1={a} y1={b} x2={c} y2={d} stroke={color(p.name)} /><text x={(a + c) / 2} y={(b + d) / 2 - 8} textAnchor="middle" fill={color(p.name)}>{km}</text></g>); })}
              {phase >= 4 && top.map((s, i) => { const [x, y] = P(s.lat, s.lon), win = s === chosen && phase >= 5; return (
                <g key={s.venue} className={`cr-top${win ? " win" : ""}`}><circle cx={x} cy={y} r={win ? 16 : 12} /><text x={x} y={y + 5} textAnchor="middle">{i + 1}</text>
                  <text className="lbl" x={x + 22} y={y + 5}>{isZh() ? vname(s) : s.name.replace(/ (Civil )?Sports Center$/, "")}{win && booking ? ` · ${tr("booked")}` : ""}</text></g>); })}
              {phase >= 1 && people.map((p) => { const [x, y] = P(p.lat, p.lon); return (
                <g key={p.id} className="cr-p" style={{ "--c": color(p.name) }}><circle cx={x} cy={y} r={11} /><text x={x} y={y - 18} textAnchor="middle">{p.name}</text></g>); })}
            </svg>
          )}
        </div><span className="cr-attr">© OpenStreetMap contributors</span>
        </div>
        <aside className="cr-side">
          {party && (
            <section className="panel">
              <h2 className="panel-h">{tr("{host}'s {format}", { host: party.hostName, format: tr(party.format) })} · {tr(STATE[party.status] ?? party.status)}</h2>
              <ol className="cr-top-list">{top.map((s) => (
                <li key={s.venue} className={s === chosen ? "win" : ""}><b>{vname(s)}</b><span className="row-sub"> · {s.date.slice(5)} {s.start}-{s.end}</span>
                  <p className="row-sub">{s.dists?.map((d) => `${d.name} ${d.min ? tr("~{n} min", { n: d.min }) : `${d.km} km`}`).join(" · ")}<span className="muted"> · {tr("longest trip")} {s.maxMin ? tr("~{n} min", { n: s.maxMin }) : `${s.maxKm} km`}</span></p></li>))}</ol>
            </section>
          )}
          {v && v.parties.length > 1 && (
            <div className="cr-games">{v.parties.slice(0, 6).map((p) => <button key={p.id} className="chip" aria-pressed={p.id === party?.id} onClick={() => setSel(p.id)}>{p.hostName} · {tr(p.format)} · {tr(STATE[p.status] ?? p.status)}</button>)}</div>
          )}
          {!party && v && (
            <section className="panel cr-empty">
              <h2 className="panel-h">{tr("Ask your agent for a court")}</h2>
              <p className="muted">{tr("Tell your agent when you want to play. It checks these sports centres, compares everyone's trip and stops at the hold for your OK.")}</p>
              <div className="cr-ask">{[tr("Find a court for Friday evening"), tr("Find a court for Saturday afternoon")].map((q) => <button key={q} type="button" className="btn sm primary" onClick={() => askAgent(q)}>{q}</button>)}</div>
              {venues.length > 0 && <ul className="cr-venues">{venues.slice(0, 8).map((x) => <li key={x.id}><b>{vname(x)}</b>{x.courts ? <span className="row-sub"> · {tr("{n} courts", { n: x.courts })}{x.price ? ` · ${x.currency || "NT$"}${x.price}` : ""}</span> : null}</li>)}</ul>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
