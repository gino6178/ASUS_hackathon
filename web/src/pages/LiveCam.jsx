import { useEffect, useRef, useState } from "react";
import { AGENT_URL } from "../agent.js";
import { useLang, pick } from "../i18n.js";
import Icon from "../components/Icon.jsx";
import { backToChat, leaveBack } from "../App.jsx";
import "../livecam.css";

// Live analysis from this device's camera. The station decides when it may start: the camera has to show a badminton
// court (the server fits the painted lines and checks that they stay put) before it hands out a session, and only
// one session runs at a time. Protocol and gate: perception/live.py.
const LIVE_URL = import.meta.env.VITE_LIVE_URL ||
  (AGENT_URL.startsWith("/") || AGENT_URL.includes(location.host)
    ? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live/ws`
    : `ws://${new URL(AGENT_URL).hostname}:8790/ws`);
const DEV = import.meta.env.DEV;          // "use a video file as the camera": development builds only
const W = 640, AIM_MS = 500, LIVE_FPS = 12, PAUSED_FPS = 2;
const CW = 6.1, CL = 13.4;
// the 17 joints of perception/players.py KEEP and their bones
const EDGES = [[1, 2], [1, 3], [3, 5], [2, 4], [4, 6], [1, 7], [2, 8], [7, 8], [7, 9], [9, 11], [8, 10], [10, 12], [11, 13], [12, 14], [11, 15], [12, 16]];
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const T = {
  tag: { en: "Live analysis · your camera", zh: "即時分析 · 你的鏡頭" },
  h1: { en: "Analyse a rally as it happens", zh: "邊打邊分析" },
  s1: { en: "Allow the camera", zh: "允許使用鏡頭" },
  s2: { en: "Point at the court", zh: "對準球場" },
  s3: { en: "Start live analysis", zh: "開始即時分析" },
  camBtn: { en: "Turn on the camera", zh: "開啟鏡頭" },
  fileBtn: { en: "Use a video file as the camera (dev)", zh: "用影片檔當鏡頭（開發用）" },
  corners: { en: "Adjust corners", zh: "調整四個角" }, cornersDone: { en: "Done", zh: "完成" },
  cornersHint: { en: "Drag the four dots onto the court's corners.", zh: "把四個點拖到球場的四個角。" },
  steps: { en: "Steps", zh: "步驟" }, courtMap: { en: "Court map", zh: "球場圖" },
  perfTitle: { en: "round trip / frames analysed per second / server time", zh: "往返時間 / 每秒分析畫面數 / 伺服器處理時間" },
  live: { en: "LIVE", zh: "直播中" }, pausedTag: { en: "PAUSED", zh: "已暫停" },
  start: { en: "Start live analysis", zh: "開始即時分析" },
  stop: { en: "Stop", zh: "停止" },
  again: { en: "Start again", zh: "重新開始" },
  quality: { en: "Court fit", zh: "球場吻合度" },
  need: { en: "needed", zh: "門檻" },
  steady: { en: "Steady", zh: "穩定" },
  ready: { en: "Court found. You can start.", zh: "已找到球場，可以開始了。" },
  searching: { en: "Looking for the court lines…", zh: "正在尋找球場邊線…" },
  holding: { en: "Court found. Hold still…", zh: "找到球場了，請保持不動…" },
  noCourt: { en: "No court found. Put the camera on a stand behind a baseline with all four corners in view.", zh: "找不到球場。請把鏡頭架在底線後方，讓四個角都入鏡。" },
  weak: { en: "Not the whole court yet. Move back or higher, or adjust the corners.", zh: "還不是完整球場。請往後或往高處移，或調整四個角。" },
  moving: { en: "The camera is moving. Put it on a stand and hold it still.", zh: "鏡頭在晃動。請放在腳架上保持不動。" },
  noCamera: { en: "No camera found on this device.", zh: "這台裝置找不到鏡頭。" },
  denied: { en: "Camera permission was denied. Allow the camera for this site in your browser settings, then try again.", zh: "鏡頭權限被拒絕。請在瀏覽器設定中允許此網站使用鏡頭，再試一次。" },
  insecure: { en: "This browser cannot open the camera here (it needs a secure https page).", zh: "此瀏覽器無法在這裡開啟鏡頭（需要安全的 https 網頁）。" },
  busy: { en: "Live analysis is in use by someone else. Try again later.", zh: "目前有其他人正在使用即時分析，請稍後再試。" },
  busyLeft: { en: (m) => `It frees up in at most ${m} min.`, zh: (m) => `最多 ${m} 分鐘後空出。` },
  free: { en: "Live analysis is free again.", zh: "即時分析已空出。" },
  paused: { en: "Paused: the court is out of view. Point the camera back at the court; it resumes by itself.", zh: "已暫停：球場離開畫面。把鏡頭轉回球場就會自動繼續。" },
  offline: { en: "Cannot reach the station's live service. Try again in a moment.", zh: "無法連線到工作站的即時服務，請稍後再試。" },
  ended: {
    time_up: { en: "Time is up: a live session lasts at most 10 minutes.", zh: "時間到：每次即時分析最多 10 分鐘。" },
    court_lost: { en: "Ended: the court was out of view for a minute.", zh: "已結束：球場離開畫面超過一分鐘。" },
    stopped: { en: "Session ended.", zh: "分析已結束。" },
    no_frames: { en: "Ended: no frames arrived from the camera.", zh: "已結束：沒有收到鏡頭畫面。" },
    disconnected: { en: "Ended: the connection dropped.", zh: "已結束：連線中斷。" },
  },
  rallies: { en: "Rallies", zh: "回合" }, hits: { en: "Hits", zh: "擊球" },
  dist: { en: "Distance near / far", zh: "跑動距離 近端／遠端" }, top: { en: "Top speed (est.)", zh: "最高球速（估計）" },
  left: { en: "left", zh: "剩餘" },
  play: { en: "Rally on", zh: "回合進行中" }, idle: { en: "Between rallies", zh: "回合間" },
  map: { en: "Players on court", zh: "球員位置" },
  hit: { en: "Hit", zh: "擊球" },
};

export default function LiveCam() {
  const l = useLang(), t = (o) => pick(o, l);
  const video = useRef(null), overlay = useRef(null), grab = useRef(null);
  const ws = useRef(null), stream = useRef(null), loop = useRef(null), sess = useRef(null);
  const trail = useRef([]), flash = useRef(null), last = useRef(null), lines = useRef([]);
  const sent = useRef(new Map()), net = useRef({ rtt: [], got: [] }), seq = useRef(0), courtRef = useRef(null), srvState = useRef("connecting");
  const [cam, setCam] = useState("off");            // off | opening | on | error
  const [camErr, setCamErr] = useState(null);
  const [srv, setSrv] = useState({ state: "connecting" });
  const [court, setCourt] = useState(null);
  const [frame, setFrame] = useState(null);
  const [notice, setNotice] = useState(null);
  const [perf, setPerf] = useState(null);
  const [adjust, setAdjust] = useState(false);       // dragging the court corners by hand
  const handles = useRef(null), dragging = useRef(-1), adjustRef = useRef(false);

  // -- connection ------------------------------------------------------------------------------------------------
  useEffect(() => {
    let closed = false, retry;
    const open = () => {
      const s = new WebSocket(LIVE_URL);
      s.binaryType = "arraybuffer";
      ws.current = s;
      s.onopen = () => s.send(JSON.stringify({ t: "hello" }));
      s.onmessage = (e) => onMsg(JSON.parse(e.data));
      s.onclose = () => {
        if (closed) return;
        if (sess.current) { sess.current = null; setSrv({ state: "ended", reason: "disconnected" }); }
        else setSrv((p) => (p.state === "ended" ? p : { state: "offline" }));
        srvState.current = "offline";
        retry = setTimeout(open, 4000);
      };
    };
    open();
    return () => { closed = true; clearTimeout(retry); ws.current?.close(); stopLoop(); stopCam(); };
  }, []);

  const send = (o) => ws.current?.readyState === 1 && ws.current.send(o instanceof ArrayBuffer || ArrayBuffer.isView(o) ? o : JSON.stringify(o));

  function onMsg(m) {
    if (DEV) (window.__live ||= { url: LIVE_URL, log: [] }).log.push(m.t === "frame" ? { t: "frame", seq: m.seq, ms: m.ms } : m);
    if (m.t === "court") {
      sent.current.delete(m.seq);
      lines.current = m.lines || [];
      courtRef.current = m;
      setCourt(m);
      draw();
    } else if (m.t === "drop") {
      sent.current.delete(m.seq);
    } else if (m.t === "session") {
      sess.current = { token: hex(m.token), max: m.max_s, t0: performance.now() };
      lines.current = m.lines || lines.current;
      trail.current = []; net.current = { rtt: [], got: [] };
      setFrame(null); setNotice(null);
      startLive();
    } else if (m.t === "frame") {
      const at = sent.current.get(m.seq);
      sent.current.delete(m.seq);
      const now = performance.now(), n = net.current;
      if (at != null) n.rtt = [...n.rtt.slice(-59), now - at];
      n.got = [...n.got.filter((x) => now - x < 2000), now];
      setPerf({ rtt: median(n.rtt), fps: n.got.length / 2, srv: m.ms });
      if (m.shuttle) trail.current = [...trail.current.slice(-13), { p: m.shuttle, at: now }];
      if (m.hit && m.shuttle) flash.current = { p: m.shuttle, side: m.hit.side, at: now };
      last.current = m;
      setFrame(m);
      draw();
    } else if (m.t === "state") {
      if (m.state === "ended") { sess.current = null; stopLoop(); setFrame((f) => f && { ...f, stats: m.stats || f.stats }); }
      if (m.state === "aim" && m.reason === "free") setNotice("free");
      if (m.state === "busy") sess.current = null;
      srvState.current = m.state;
      setSrv(m);
    } else if (m.t === "error") {
      setSrv((p) => ({ ...p, err: m.reason }));
    }
  }

  // -- camera ----------------------------------------------------------------------------------------------------
  async function startCam() {
    setCamErr(null);
    if (!navigator.mediaDevices?.getUserMedia) { setCam("error"); setCamErr("insecure"); return; }
    setCam("opening");
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      stream.current = st;
      const v = video.current;
      v.removeAttribute("src"); v.srcObject = st;
      await v.play().catch(() => {});
      setCam("on");
      startAim();
    } catch (e) {
      setCam("error");
      setCamErr(e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "denied" : e?.name === "NotFoundError" || e?.name === "OverconstrainedError" ? "noCamera" : "noCamera");
    }
  }
  function fileCam(f) {
    if (!DEV || !f) return;
    stopCam();
    const v = video.current;
    v.srcObject = null; v.src = typeof f === "string" ? f : URL.createObjectURL(f);
    v.loop = true; v.muted = true;
    v.play().then(() => { setCam("on"); startAim(); }).catch(() => { setCam("error"); setCamErr("noCamera"); });
  }
  function stopCam() { stream.current?.getTracks().forEach((k) => k.stop()); stream.current = null; }
  // dev builds: #/live?src=media/sample_rally.mp4 opens that file as the camera (for tests without a court)
  useEffect(() => {
    if (!DEV) return;
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    if (q.get("src")) setTimeout(() => fileCam(import.meta.env.BASE_URL + q.get("src")), 300);
  }, []);

  // -- frames up ---------------------------------------------------------------------------------------------------
  const nextSeq = () => (seq.current = (seq.current + 1) >>> 0);
  async function jpeg() {
    const v = video.current;
    if (!v || !v.videoWidth) return null;
    const c = grab.current || (grab.current = document.createElement("canvas"));
    c.width = W; c.height = Math.round(W * v.videoHeight / v.videoWidth / 2) * 2;
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.72));
    return b ? new Uint8Array(await b.arrayBuffer()) : null;
  }
  function packet(kind, s, body, token) {
    const head = kind === "L" ? 29 : 13, buf = new Uint8Array(head + body.length), dv = new DataView(buf.buffer);
    buf[0] = kind.charCodeAt(0);
    let o = 1;
    if (token) { buf.set(token, 1); o = 17; }
    dv.setUint32(o, s); dv.setFloat64(o + 4, performance.timeOrigin + performance.now());
    buf.set(body, head);
    return buf;
  }
  function stopLoop() { clearInterval(loop.current); loop.current = null; }
  function startAim() {
    stopLoop();
    loop.current = setInterval(async () => {
      if (sess.current || !["aim", "ended"].includes(srvState.current)) return;
      const now = performance.now();
      for (const [k, at] of sent.current) if (now - at > 6000) sent.current.delete(k);
      if (sent.current.size) return;             // one aim frame at a time: the fit takes up to a few seconds
      const j = await jpeg();
      if (!j) return;
      const s = nextSeq();
      sent.current.set(s, now);
      send(packet("A", s, j));
    }, AIM_MS);
  }
  function startLive() {
    stopLoop();
    let lastSend = 0;
    loop.current = setInterval(async () => {
      const se = sess.current;
      if (!se) return;
      const now = performance.now(), gap = 1000 / (srvState.current === "paused" ? PAUSED_FPS : LIVE_FPS);
      for (const [k, at] of sent.current) if (now - at > 3000) sent.current.delete(k);
      if (now - lastSend < gap - 4 || sent.current.size >= 2) return;
      lastSend = now;
      const j = await jpeg();
      if (!j || !sess.current) return;
      const s = nextSeq();
      sent.current.set(s, performance.now());
      send(packet("L", s, j, se.token));
    }, 1000 / 60);
  }

  const begin = () => { sent.current.clear(); send({ t: "start" }); };
  const stop = () => send({ t: "stop" });
  // the visitor's own corners (far-left, far-right, near-right, near-left, 0..1): the server fits them like any other
  // candidate and they pass only when the painted lines are really there
  function toggleAdjust() {
    const on = !adjustRef.current;
    if (on) handles.current = courtRef.current?.corners?.map((p) => [...p]) || [[0.32, 0.45], [0.68, 0.45], [0.95, 0.9], [0.05, 0.9]];
    adjustRef.current = on; setAdjust(on); draw();
  }
  const at = (e) => { const r = overlay.current.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r]; };
  function down(e) {
    if (!adjustRef.current || !handles.current) return;
    const [x, y, r] = at(e);
    let k = -1, best = 30;
    handles.current.forEach((p, i) => { const d = Math.hypot((p[0] - x) * r.width, (p[1] - y) * r.height); if (d < best) { best = d; k = i; } });
    if (k >= 0) { dragging.current = k; e.currentTarget.setPointerCapture(e.pointerId); }
  }
  function move(e) {
    if (dragging.current < 0) return;
    const [x, y] = at(e);
    handles.current[dragging.current] = [Math.min(1.2, Math.max(-0.2, x)), Math.min(1.2, Math.max(-0.2, y))];
    draw();
  }
  function up() {
    if (dragging.current < 0) return;
    dragging.current = -1;
    send({ t: "corners", c: handles.current.map((p) => p.map((v) => Math.round(v * 1e4) / 1e4)) });
  }

  const again = () => { setFrame(null); setCourt(null); courtRef.current = null; lines.current = []; trail.current = []; srvState.current = "aim"; setSrv({ state: "aim" }); send({ t: "hello" }); startAim(); };

  // -- overlay -----------------------------------------------------------------------------------------------------
  function draw() {
    const c = overlay.current, v = video.current;
    if (!c || !v) return;
    const r = v.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const g = c.getContext("2d"), w = c.width, h = c.height, now = performance.now();
    g.clearRect(0, 0, w, h);
    const running = !!sess.current;
    g.lineWidth = 3 * dpr;
    g.strokeStyle = running ? "rgb(242 230 201 / .55)" : courtRef.current?.ok ? "#7dffb8" : "rgb(255 196 64 / .95)";
    for (const [x1, y1, x2, y2] of lines.current) { g.beginPath(); g.moveTo(x1 * w, y1 * h); g.lineTo(x2 * w, y2 * h); g.stroke(); }
    if (adjustRef.current && handles.current && !running) {
      const P = handles.current.map(([x, y]) => [x * w, y * h]);
      g.strokeStyle = css("--accent"); g.lineWidth = 2 * dpr; g.setLineDash([6 * dpr, 5 * dpr]);
      g.beginPath(); P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke(); g.setLineDash([]);
      for (const [x, y] of P) { g.fillStyle = css("--accent"); g.beginPath(); g.arc(x, y, 9 * dpr, 0, 7); g.fill(); g.strokeStyle = "#000"; g.lineWidth = 2 * dpr; g.stroke(); }
    }
    const m = last.current;
    if (!running || !m) return;
    for (const p of m.players || []) {
      g.strokeStyle = p.side === "near" ? css("--near") : css("--far");
      g.lineWidth = 2.5 * dpr;
      for (const [a, b] of EDGES) {
        const A = p.kp[a], B = p.kp[b];
        if (A[2] < 0.3 || B[2] < 0.3) continue;
        g.beginPath(); g.moveTo(A[0] * w, A[1] * h); g.lineTo(B[0] * w, B[1] * h); g.stroke();
      }
    }
    const tr = trail.current.filter((q) => now - q.at < 900);
    tr.forEach((q, i) => {
      g.fillStyle = `rgb(242 230 201 / ${((i + 1) / tr.length).toFixed(2)})`;
      g.beginPath(); g.arc(q.p[0] * w, q.p[1] * h, (i === tr.length - 1 ? 5 : 3) * dpr, 0, 7); g.fill();
    });
    const f = flash.current;
    if (f && now - f.at < 700) {
      const k = (now - f.at) / 700;
      g.strokeStyle = `rgb(255 255 255 / ${(1 - k).toFixed(2)})`; g.lineWidth = 3 * dpr;
      g.beginPath(); g.arc(f.p[0] * w, f.p[1] * h, (10 + 30 * k) * dpr, 0, 7); g.stroke();
    }
  }
  useEffect(() => { const id = setInterval(draw, 100); addEventListener("resize", draw); return () => { clearInterval(id); removeEventListener("resize", draw); }; });

  // -- view --------------------------------------------------------------------------------------------------------
  const st = srv.state, running = st === "running" || st === "paused";
  const step = running ? 3 : cam === "on" ? 2 : 1;
  const s = frame?.stats;
  const why = court ? (court.ready ? "ready" : court.why || (court.ok ? "holding" : "searching")) : "searching";
  return (
    <div className="page livecam" lang={l}>
      {backToChat() ? <a className="back-link" href="#/chat" onClick={leaveBack}><Icon name="back" size={18} />{pick({ en: "Chat", zh: "聊天" }, l)}</a>
        : <a className="back-link" href="#/matches"><Icon name="back" size={18} />{pick({ en: "Matches", zh: "比賽" }, l)}</a>}
      <header className="report-head">
        <div>
          <h1 className="h1">{t(T.h1)}</h1>
        </div>
      </header>
      <ol className="lc-steps" aria-label={t(T.steps)}>
        {[T.s1, T.s2, T.s3].map((x, i) => <li key={i} aria-current={step === i + 1 ? "step" : undefined} className={step > i + 1 ? "done" : ""}><span className="mono">{i + 1}</span>{t(x)}</li>)}
      </ol>

      {st === "busy" && <div className="notice" role="status"><b>{t(T.busy)}</b> {srv.left ? pick({ en: T.busyLeft.en(Math.ceil(srv.left / 60)), zh: T.busyLeft.zh(Math.ceil(srv.left / 60)) }, l) : null}</div>}
      {st === "offline" && <div className="notice" role="alert"><b>{t(T.offline)}</b></div>}
      {notice === "free" && st === "aim" && <div className="notice ok" role="status"><b>{t(T.free)}</b></div>}
      {camErr && <div className="notice" role="alert"><b>{t(T[camErr])}</b></div>}
      {st === "paused" && <div className="notice" role="status"><b>{t(T.paused)}</b></div>}
      {st === "ended" && srv.reason && <div className="notice ok" role="status"><b>{t(T.ended[srv.reason] || T.ended.stopped)}</b></div>}

      <div className="lc-grid">
        <section className="lc-stage" aria-label={t(T.s2)}>
          <div className={`lc-media ${cam === "on" ? "" : "empty"}`}>
            <video ref={video} playsInline muted autoPlay onLoadedMetadata={draw} />
            <canvas ref={overlay} aria-hidden="true" className={adjust && !running ? "adjust" : ""}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            {cam !== "on" && (
              <div className="lc-cta">
                <Icon name="live" size={40} />
                <button className="btn primary lg" onClick={startCam} disabled={cam === "opening" || st === "busy"}>{t(T.camBtn)}</button>
                {DEV && <label className="btn ghost sm lc-file">{t(T.fileBtn)}<input type="file" accept="video/*" onChange={(e) => fileCam(e.target.files[0])} /></label>}
              </div>
            )}
            {running && (
              <div className="lc-hud">
                <span className={`lc-live ${st}`}><i aria-hidden="true" />{st === "paused" ? t(T.pausedTag) : t(T.live)}</span>
                <span className="mono">{fmt(s?.left)} {t(T.left)}</span>
                <span>{frame?.rally === "play" ? t(T.play) : t(T.idle)}</span>
              </div>
            )}
          </div>
          {cam === "on" && !running && st !== "busy" && st !== "offline" && (
            <div className="lc-gate panel">
              <Meter q={court?.meter ?? court?.q ?? 0} ok={!!court?.ok} need={court?.need?.q ?? 0.7} label={t(T.quality)} needLabel={t(T.need)} />
              <div className="lc-streak" aria-label={t(T.steady)}>
                <span className="small muted">{t(T.steady)}</span>
                {Array.from({ length: court?.need?.n ?? 4 }, (_, i) => <i key={i} className={i < (court?.streak ?? 0) ? "on" : ""} />)}
              </div>
              <p className={`lc-why ${why}`} role="status">{t({ ready: T.ready, holding: T.holding, searching: T.searching, no_court: T.noCourt, weak: T.weak, moving: T.moving }[why] || T.searching)}</p>
              {adjust ? <p className="lc-why searching">{t(T.cornersHint)}</p> : null}
              <button className="btn ghost" onClick={toggleAdjust}>{adjust ? t(T.cornersDone) : t(T.corners)}</button>
              <button className="btn primary lg wide" disabled={!court?.ready || st === "busy"} onClick={begin}><Icon name="play" size={18} />{t(T.start)}</button>
            </div>
          )}
          {running && <div className="cta-row lc-ctl"><button className="btn ghost" onClick={stop}><Icon name="pause" size={18} />{t(T.stop)}</button>
            {perf && <span className="small muted mono lc-perf" title={t(T.perfTitle)}>{Math.round(perf.rtt)} ms · {perf.fps.toFixed(1)} fps · {perf.srv} ms</span>}</div>}
          {st === "ended" && <div className="cta-row lc-ctl"><button className="btn primary" onClick={again}>{t(T.again)}</button>
            {perf && <span className="small muted mono lc-perf">{Math.round(perf.rtt)} ms · {perf.fps.toFixed(1)} fps</span>}</div>}
        </section>

        <aside className="lc-side">
          <div className="kpis lc-kpis">
            <div><span>{t(T.rallies)}</span><b className="mono">{s?.rallies ?? 0}</b></div>
            <div><span>{t(T.hits)}</span><b className="mono">{s?.hits ?? 0}</b></div>
            <div><span>{t(T.dist)}</span><b className="mono">{s ? `${Math.round(s.dist.near)} / ${Math.round(s.dist.far)} m` : "–"}</b></div>
            <div><span>{t(T.top)}</span><b className="mono">{s?.top ? `${s.top} km/h` : "–"}</b></div>
          </div>
          <div className="panel lc-map">
            <h2 className="panel-h">{t(T.map)}</h2>
            <MiniCourt players={frame?.players || []} hit={frame?.hit} label={t(T.courtMap)} />
          </div>
        </aside>
      </div>
    </div>
  );
}

function Meter({ q, ok, need, label, needLabel }) {
  const v = Math.max(0, Math.min(1, q));
  return (
    <div className="lc-meter">
      <div className="lc-meter-h"><span className="small">{label}</span><b className="mono">{Math.round(v * 100)}</b></div>
      <div className="lc-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
        <i style={{ transform: `scaleX(${v})` }} className={ok ? "ok" : ""} />
        <em style={{ left: `${need * 100}%` }} title={`${needLabel} ${Math.round(need * 100)}`} />
      </div>
    </div>
  );
}

// the court seen from above, the camera's half at the bottom
function MiniCourt({ players, hit, label }) {
  const pad = 0.8, vw = CW + 2 * pad, vh = CL + 2 * pad;
  const ln = { stroke: "var(--rule-strong)", strokeWidth: 0.05, fill: "none" };
  return (
    <svg className="lc-court" viewBox={`${-pad} ${-pad} ${vw} ${vh}`} role="img" aria-label={label}>
      <rect x={0} y={0} width={CW} height={CL} {...ln} fill="rgb(47 143 111 / .12)" />
      {[0.76, 6.7 - 1.98, 6.7 + 1.98, CL - 0.76].map((y) => <line key={y} x1={0} x2={CW} y1={y} y2={y} {...ln} />)}
      {[0.46, CW - 0.46].map((x) => <line key={x} x1={x} x2={x} y1={0} y2={CL} {...ln} />)}
      <line x1={CW / 2} x2={CW / 2} y1={0} y2={6.7 - 1.98} {...ln} /><line x1={CW / 2} x2={CW / 2} y1={6.7 + 1.98} y2={CL} {...ln} />
      <line x1={-0.3} x2={CW + 0.3} y1={6.7} y2={6.7} stroke="var(--ink-2)" strokeWidth={0.08} />
      {hit && <circle cx={hit.xy[0]} cy={hit.xy[1]} r={0.55} fill="none" stroke="var(--accent)" strokeWidth={0.08} />}
      {players.map((p, i) => <circle key={i} cx={p.xy[0]} cy={p.xy[1]} r={0.3} fill={p.side === "near" ? "var(--near)" : "var(--far)"} />)}
    </svg>
  );
}

const hex = (s) => new Uint8Array(s.match(/../g).map((b) => parseInt(b, 16)));
const median = (a) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const fmt = (s) => (s == null ? "–" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);
