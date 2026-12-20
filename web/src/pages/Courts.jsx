import { useEffect, useMemo, useRef, useState } from "react";
import { agentVenue } from "../agent.js";
import { tr, isZh } from "../lang.js";
import { askAgent } from "../chat/do.js";
import { playGames } from "../chat/api.js";
import { DemoPill } from "../chat/cards.jsx";
import { getLang } from "../i18n.js";
import { fmtDay, fmtDayTime } from "../dates.js";
import { useJobs, openJobs } from "../components/Dock.jsx";
import "./lab.css";

// Find a court: the booking agent's search, replayed on a map. Where the players start (each player's area, rounded
// to about 1 km), the middle, every sports centre it checked (dim when nothing was free), the three fairest, and the
// trip each player would make to the one it booked. Every sports centre is always pinned; the one the dock's agent held
// (a 約球 or court job's game) is ringed and linked to its job. The map fills its column: it is drawn at the frame's
// own size, and never narrower than MIN_W (a phone sees the middle of that, centred). Map tiles © OpenStreetMap contributors.
// The sports centres are real; the players, their games and the courts held for them are the demo club's, simulated in
// the station's own store, so each of those panels carries the 示範資料 pill.
const T = 256, MIN_W = 640;
const px = (lat, lon, z) => { const n = T * 2 ** z, s = Math.sin((lat * Math.PI) / 180); return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
const COLORS = ["#F2E6C9", "#6FB6FF", "#FF8A6B", "#5FD39A", "#B9A2FF"];
const STATE = { choosing: "choosing", inviting: "inviting friends", confirming: "waiting for the OK", booked: "booked", cancelled: "cancelled", expired: "expired" };

// the closest zoom that frames the points with room for the labels; the widest one when nothing fits, never none
function useView(points, W, H) {
  return useMemo(() => {
    if (!points.length) return null;
    const at = (z) => {
      const xy = points.map((p) => px(p.lat, p.lon, z)), xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
      const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
      return { z, x0: cx - W / 2, y0: cy - H / 2, fits: Math.max(...xs) - Math.min(...xs) < W - Math.min(300, W * 0.3) && Math.max(...ys) - Math.min(...ys) < H - Math.min(220, H * 0.3) };
    };
    for (let z = 15; z > 9; z--) { const v = at(z); if (v.fits) return v; }
    return at(10);
  }, [points, W, H]);
}
// the frame's size, kept as it changes (a rotated phone, a resized window)
function useSize(ref) {
  const [size, setSize] = useState({ w: 1120, h: 620 });
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const on = () => { const r = el.getBoundingClientRect(); if (r.width) setSize((o) => (Math.abs(o.w - r.width) < 1 && Math.abs(o.h - r.height) < 1 ? o : { w: Math.round(r.width), h: Math.round(r.height) })); };
    on();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(on) : null; ro?.observe(el);
    addEventListener("resize", on);
    return () => { ro?.disconnect(); removeEventListener("resize", on); };
  }, []);
  return size;
}
// a sports centre's name without its city ("臺北市大安運動中心" and "大安運動中心" are the same centre)
const bare = (s) => String(s || "").replace(/^(臺北市|台北市|新北市)/, "").replace(/\s+/g, " ").trim().toLowerCase();

export default function Courts() {
  const [v, setV] = useState(null), [err, setErr] = useState(null), [phase, setPhase] = useState(0), [sel, setSel] = useState(null);
  const box = useRef(null), size = useSize(box), W = Math.max(size.w, MIN_W), H = size.h;
  const { jobs } = useJobs();
  // the player's own 約球 games (a held one has its centre and court), read again whenever a job moves
  const [games, setGames] = useState([]);
  const stamp = jobs.map((j) => `${j.id}:${j.updated}`).join(",");
  useEffect(() => { playGames().then(setGames).catch(() => {}); }, [stamp]);
  useEffect(() => { const f = () => agentVenue().then((x) => { setV(x); setErr(null); }).catch((e) => setErr(e.message)); f(); const id = setInterval(f, 6000); return () => clearInterval(id); }, []);
  const party = v?.parties.find((p) => p.id === sel) ?? v?.parties.find((p) => p.map?.people?.length > 1) ?? v?.parties.find((p) => p.map?.people?.length) ?? v?.parties[0];
  // replay the search step by step whenever a game is selected
  useEffect(() => { setPhase(0); let k = 0; const id = setInterval(() => { k++; setPhase(k); if (k >= 6) clearInterval(id); }, 1100); return () => clearInterval(id); }, [party?.id]);
  const venues = v?.venues ?? [], people = party?.map?.people ?? [], top = party?.slots ?? [], considered = party?.map?.considered ?? venues.map((x) => ({ ...x, free: true }));
  const booking = party?.booking ? v.upcoming.find((b) => b.id === party.booking) : null;
  const chosen = top.find((s) => s.venue === booking?.venue) ?? top[0];
  // frame the players and the three fairest venues; other venues show where they fall inside that view
  const frame = useMemo(() => (people.length ? [...people, ...top] : venues), [party?.id, venues.length]);
  const view = useView(frame, W, H);
  // the court the dock's agent held or booked for the player: the newest job with a game at a centre on this map, else
  // a 約球 game waiting for the player's OK (or confirmed and still to come)
  const mine = useMemo(() => {
    const at = (...names) => venues.find((x) => [x.local, x.name].some((n) => n && names.some((m) => m && bare(n) === bare(m))));
    for (const j of jobs) {
      const g = j.game; if (!g?.venue || !["held", "confirmed"].includes(g.status)) continue;
      const v0 = at(g.venue); if (v0) return { job: j, game: g, venue: v0 };
    }
    const today = new Date().toISOString().slice(0, 10);
    const g = games.find((x) => x.status === "held") ?? games.find((x) => x.status === "confirmed" && !x.result && (x.date || "") >= today);
    const v0 = g && at(g.local, g.venue);
    return v0 ? { job: null, game: { status: g.status, court: g.court, when: g.date ? `${fmtDayTime(g.date, getLang(), g.start)}${g.start && g.end ? `–${g.end}` : ""}` : [g.start, g.end].filter(Boolean).join("–") }, venue: v0 } : null;
  }, [jobs, venues, games]);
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
        <div className="cr-map" ref={box} aria-label={tr("Map of the search")}><div className="cr-layer" style={{ width: W, height: H }}>
          {view && tiles.map(([tx, ty, wx]) => <img key={`${tx}/${ty}`} alt="" src={`https://tile.openstreetmap.org/${view.z}/${wx}/${ty}.png`} style={{ left: tx * T - view.x0, top: ty * T - view.y0 }} />)}
          {view && (
            <svg width={W} height={H}>
              {/* every sports centre on the map, always; the search below draws over them */}
              {venues.map((c) => { const [x, y] = P(c.lat, c.lon); return <circle key={`b-${c.id}`} cx={x} cy={y} r={7} className="cr-base"><title>{vname(c)}</title></circle>; })}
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
              {/* the court the agent held for the player: ringed, named, and a tap opens its job */}
              {mine && (() => { const [x, y] = P(mine.venue.lat, mine.venue.lon); return (
                <g className={`cr-mine ${mine.game.status}`} role="button" tabIndex={0} aria-label={tr("{venue}: your agent's job", { venue: vname(mine.venue) })}
                  onClick={openJobs} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), openJobs())}>
                  <circle className="halo" cx={x} cy={y} r={24} /><circle cx={x} cy={y} r={12} />
                  <text className="lbl" x={x + 22} y={y + 5}>{vname(mine.venue)} · {tr(mine.game.status === "held" ? "held for you" : "booked")}</text>
                </g>); })()}
            </svg>
          )}
        </div><span className="cr-attr">© OpenStreetMap contributors</span>
        </div>
        <aside className="cr-side">
          {mine && (
            <section className="panel cr-held">
              <h2 className="panel-h">{tr(mine.game.status === "held" ? "Held for you" : "Booked for you")}<DemoPill l={getLang()} /></h2>
              <p><b>{vname(mine.venue)}</b>{mine.game.court != null ? <span className="row-sub"> · {tr("court {n}", { n: mine.game.court })}</span> : null}</p>
              {mine.game.when && <p className="row-sub">{mine.game.when}</p>}
              <button type="button" className="btn sm primary" onClick={openJobs}>{tr("See the job")}</button>
            </section>
          )}
          {party && (
            <section className="panel">
              <h2 className="panel-h">{tr("{host}'s {format}", { host: party.hostName, format: tr(party.format) })} · {tr(STATE[party.status] ?? party.status)}<DemoPill l={getLang()} /></h2>
              <ol className="cr-top-list">{top.map((s) => (
                <li key={s.venue} className={s === chosen ? "win" : ""}><b>{vname(s)}</b><span className="row-sub"> · {fmtDay(s.date, getLang())} {s.start}–{s.end}</span>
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
