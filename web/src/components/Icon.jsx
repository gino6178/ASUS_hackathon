// Line icons on a 24 grid, drawn with currentColor so they follow the text they sit in.
const P = {
  home: <path d="M4 11.5 12 4.5l8 7V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  match: <path d="M5 19v-7M11 19V5M17 19v-10M3 19.5h18" />,
  coaches: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c.4-3.4 2.8-5.3 6-5.3s5.6 1.9 6 5.3" /><circle cx="17" cy="9" r="2.4" /><path d="M16.4 14.3c2.6.2 4.3 1.9 4.6 4.6" /></>,
  table: <><circle cx="12" cy="12.5" r="4.8" /><circle cx="12" cy="3.6" r="1.6" /><circle cx="20.2" cy="9.6" r="1.6" /><circle cx="3.8" cy="9.6" r="1.6" /><circle cx="17" cy="20" r="1.6" /><circle cx="7" cy="20" r="1.6" /></>,
  live: <><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" /><path d="M8.1 7.9a5.8 5.8 0 0 0 0 8.2M15.9 7.9a5.8 5.8 0 0 1 0 8.2M5.2 5a9.8 9.8 0 0 0 0 14M18.8 5a9.8 9.8 0 0 1 0 14" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  chat: <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z" />,
  memory: <path d="M7 4.5h10a1.5 1.5 0 0 1 1.5 1.5v14l-6.5-3.8L5.5 20V6A1.5 1.5 0 0 1 7 4.5Z" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  down: <path d="m6 9 6 6 6-6" />,
  back: <path d="M15 5l-7 7 7 7" />,
  mic: <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm6-3a6 6 0 0 1-12 0m6 6v3" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.6v.2" /></>,
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  // a replay: a play triangle inside a circular arrow (Replay / 重播), not the live camera's broadcast waves
  replay: <><path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3" /><path d="M4.4 3.8v3.3h3.3" /><path d="M10.2 9.2v5.6l4.6-2.8z" fill="currentColor" /></>,
  // a flask: the Lab, where the coaches test what they learn
  lab: <path d="M9.5 3.5h5M10.3 3.5v5.6L5.2 18a1.6 1.6 0 0 0 1.4 2.4h10.8a1.6 1.6 0 0 0 1.4-2.4l-5.1-8.9V3.5M7.6 14h8.8" />,
  pause: <path d="M8 5.5v13M16 5.5v13" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  warn: <path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.2" />,
  download: <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.7a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5M12 16.8v.2" /></>,
  user: <><circle cx="12" cy="8.5" r="3.6" /><path d="M4.8 19.5c.6-3.6 3.3-5.6 7.2-5.6s6.6 2 7.2 5.6" /></>,
  film: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m10.3 9.3 4.4 2.7-4.4 2.7z" /></>,
  court: <><rect x="4.5" y="3.5" width="15" height="17" rx="1" /><path d="M4.5 12h15M12 3.5v4.2M12 16.3v4.2M4.5 7.7h15M4.5 16.3h15" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  upload: <path d="M12 15.5V4.5m0 0-4.5 4.5M12 4.5l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15" />,
  camera: <><path d="M4.5 7.5h3l1.6-2h5.8l1.6 2h3A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9a1.5 1.5 0 0 1 1.5-1.5Z" /><circle cx="12" cy="13.2" r="3.4" /></>,
  chart: <path d="M4 19.5h16M6.5 16l4-5 3.2 3 4.8-6.5" />,
  next: <path d="m9 5 7 7-7 7" />,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  shuttle: <><path d="M9.5 14.5 4 6.5l3-1.5 1.5 1.5L10 4h4l1.5 2.5L17 5l3 1.5-5.5 8" /><circle cx="12" cy="17.5" r="3" /></>,
};

export default function Icon({ name, size = 20, className = "" }) {
  return (
    <svg className={`icon ${className}`} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {P[name]}
    </svg>
  );
}
