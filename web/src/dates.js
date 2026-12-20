// One date format for every page: a day as month/day with its weekday, never an ISO date in visible text.
// zh: 「12/12（六）」 and 「12/12（六）19:00」; en: "Sat 12/12" and "Sat 12/12 19:00". The agent's cards and Lab use
// the same shape (see the NOTES of this round).
const WD = { en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], zh: ["日", "一", "二", "三", "四", "五", "六"] };
const pad = (n) => String(n).padStart(2, "0");
const isZh = (lang) => /^zh/i.test(String(lang || ""));

// a Date from what the app has: a Date, epoch ms, "2026-12-12" (a local day, not UTC midnight) or an ISO datetime
export function toDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "number") return Number.isFinite(v) ? new Date(v) : null;
  const s = String(v ?? "").trim();
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

// the day: zh 「12/12（六）」, en "Sat 12/12"; "" when there is no date
export function fmtDay(v, lang) {
  const d = toDate(v);
  if (!d) return "";
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return isZh(lang) ? `${md}（${WD.zh[d.getDay()]}）` : `${WD.en[d.getDay()]} ${md}`;
}

// the day and the time: zh 「12/12（六）19:00」, en "Sat 12/12 19:00". time ("19:00") overrides the clock of the date,
// for the game cards whose day and start come apart; a bare day without a time stays a day.
export function fmtDayTime(v, lang, time) {
  const d = toDate(v), day = fmtDay(d, lang);
  if (!day) return "";
  const hm = time ? String(time).slice(0, 5) : /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "").trim()) ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return hm ? `${day}${isZh(lang) ? "" : " "}${hm}` : day;
}

// a match's date as the lists show it: a year alone stays a year ("2025", a tournament's), a full day becomes fmtDay;
// anything else is shown as it came
export function fmtDate(v, lang) {
  const s = String(v ?? "").trim();
  if (!s || /^\d{4}$/.test(s)) return s;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? fmtDay(s.slice(0, 10), lang) || s : s;
}
