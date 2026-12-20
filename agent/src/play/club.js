// The demo club for 約球 (finding people for a game): 20 simulated badminton players around Taipei, each with a skill
// rating (mu, sigma on skill.js's scale), the days and times they usually play, the district they live in, the most
// they pay for a game, singles or doubles, and how readily they say yes. The guest and every signed-in player join it
// as themselves. Simulated members only: their "agents" are code (play/play.js), nobody real is ever messaged.
// After Serve's demo club (github.com/gino6178/serve-meta-hackathon, agent/src/club/population.js, MIT, the same author).

// Taipei districts: the centre each member's trip is measured from (rounded, about 1 km)
export const AREAS = {
  daan: { zh: "大安", en: "Da'an", lat: 25.026, lon: 121.543 }, xinyi: { zh: "信義", en: "Xinyi", lat: 25.033, lon: 121.567 },
  zhongzheng: { zh: "中正", en: "Zhongzheng", lat: 25.032, lon: 121.519 }, songshan: { zh: "松山", en: "Songshan", lat: 25.05, lon: 121.577 },
  zhongshan: { zh: "中山", en: "Zhongshan", lat: 25.064, lon: 121.533 }, neihu: { zh: "內湖", en: "Neihu", lat: 25.069, lon: 121.589 },
  nangang: { zh: "南港", en: "Nangang", lat: 25.055, lon: 121.607 }, shilin: { zh: "士林", en: "Shilin", lat: 25.093, lon: 121.52 },
  beitou: { zh: "北投", en: "Beitou", lat: 25.132, lon: 121.501 }, wanhua: { zh: "萬華", en: "Wanhua", lat: 25.035, lon: 121.497 },
  wenshan: { zh: "文山", en: "Wenshan", lat: 24.989, lon: 121.57 }, datong: { zh: "大同", en: "Datong", lat: 25.063, lon: 121.513 },
};
// usual windows: day of week (0 Sunday) and hours
const EVE = (d) => ({ d, from: "18:30", to: "22:00" }), MORN = (d) => ({ d, from: "08:00", to: "12:00" }), AFT = (d) => ({ d, from: "13:00", to: "18:00" });
// name, zh name, area, mu, sigma, format, fee limit (NT$ per person), yes rate, usual times. Every member has one name
// per language (name in English, zh in Chinese; nameOf picks it), and no member shares a name with a coach (Lin, Kai,
// Ren, Ada, Mei): a game card that said "Kai" read as the technique coach.
const ROWS = [
  ["Leo", "李奧", "daan", 27.5, 3.1, "doubles", 300, 0.85, [EVE(2), EVE(4), EVE(6), MORN(6), EVE(5)]],
  ["Amy", "艾咪", "xinyi", 24.8, 3.5, "doubles", 250, 0.8, [EVE(1), EVE(3), EVE(6), AFT(0), EVE(0)]],
  ["Ben", "阿斌", "zhongzheng", 26.1, 2.8, "any", 300, 0.75, [EVE(2), EVE(5), EVE(6), EVE(0), EVE(3)]],
  ["Hana", "花子", "songshan", 22.9, 4.0, "doubles", 200, 0.7, [EVE(4), MORN(6), MORN(0), EVE(0)]],
  ["Jay", "阿傑", "zhongshan", 29.3, 2.5, "singles", 400, 0.65, [EVE(1), EVE(3), EVE(5), EVE(0)]],
  ["Lily", "莉莉", "daan", 23.6, 3.8, "doubles", 250, 0.9, [EVE(3), EVE(6), AFT(6), AFT(0), EVE(0), EVE(1)]],
  ["Wei", "阿偉", "neihu", 25.4, 3.0, "any", 350, 0.7, [EVE(2), EVE(4), EVE(6), EVE(5), EVE(1), EVE(0)]],
  ["Chloe", "克蘿伊", "nangang", 21.8, 4.5, "doubles", 200, 0.75, [EVE(1), MORN(6), AFT(6), EVE(3)]],
  ["Jun", "阿俊", "shilin", 26.8, 3.2, "singles", 300, 0.6, [EVE(2), EVE(4), MORN(0), EVE(0)]],
  ["Sara", "莎拉", "wanhua", 24.1, 3.6, "doubles", 250, 0.8, [EVE(3), EVE(5), EVE(6), EVE(1), EVE(0)]],
  ["Yu-Ting", "郁婷", "wenshan", 23.2, 4.2, "doubles", 200, 0.85, [EVE(2), EVE(6), MORN(0), EVE(4), EVE(3)]],
  ["Max", "麥克斯", "datong", 28.4, 2.9, "any", 350, 0.7, [EVE(1), EVE(4), EVE(6), AFT(0), EVE(0), EVE(5)]],
  ["Tomás", "湯瑪士", "xinyi", 25.9, 3.4, "doubles", 300, 0.65, [EVE(5), EVE(6), MORN(6), EVE(2), EVE(0)]],
  ["Ivy", "艾薇", "songshan", 22.4, 4.4, "doubles", 220, 0.85, [EVE(2), EVE(4), AFT(6), EVE(5)]],
  ["Hao", "阿豪", "zhongshan", 27.0, 3.0, "singles", 350, 0.7, [EVE(3), EVE(6), MORN(0), EVE(1), EVE(0)]],
  ["Allen", "艾倫", "daan", 25.0, 3.3, "any", 300, 0.75, [EVE(1), EVE(2), EVE(4), EVE(6), EVE(5), EVE(3)]],
  ["Grace", "葛瑞絲", "beitou", 23.9, 3.9, "doubles", 250, 0.7, [EVE(3), MORN(6), AFT(0), EVE(0)]],
  ["Ming", "小明", "zhongzheng", 24.6, 3.5, "doubles", 280, 0.8, [EVE(2), EVE(5), EVE(6), MORN(0), EVE(0), EVE(1)]],
  ["Nina", "妮娜", "neihu", 21.5, 4.6, "doubles", 200, 0.9, [EVE(4), AFT(6), AFT(0), EVE(1)]],
  ["Oscar", "奧斯卡", "wanhua", 26.4, 3.1, "any", 320, 0.65, [EVE(1), EVE(3), EVE(6), EVE(5), EVE(0)]],
];
export const MEMBERS = ROWS.map(([name, zh, area, mu, sigma, format, feeMax, yes, usual], k) => ({
  id: `club:${name.toLowerCase().replace(/[^a-z]/g, "")}`, name, zh, area, ...AREAS[area] && { lat: AREAS[area].lat, lon: AREAS[area].lon },
  mu, sigma, format, feeMax, yes, usual, simulated: true, seed: k + 1,
}));
// Members renamed when no member could share a coach's name: games stored before then still carry the old id and
// name (club:mei "Mei", with no Chinese name), so a dashboard showed 艾咪, Mei and 李奧 side by side. Read through
// member() and named(), an old id is the member who took its place.
const RENAMED = { "club:mei": "club:lily", "club:lin": "club:allen", "club:kai": "club:jay", "club:ren": "club:max" };
export const member = (id) => MEMBERS.find((m) => m.id === (RENAMED[id] ?? id)) ?? null;
// a game's player (or a member's answer) with the club's one name per language (name in English, zh in Chinese); the
// host, a friend (+1) and anyone not in the club are as stored
export function named(p) {
  const m = p && typeof p.id === "string" && p.id.startsWith("club:") ? member(p.id) : null;
  return m ? { ...p, id: m.id, name: m.name, zh: m.zh } : p;
}
// a member's name in the interface language (zh-TW: the Chinese name), the one name used on every card and list
export const nameOf = (m, lang = "en") => (m ? (lang === "zh-TW" || lang === true ? m.zh || m.name : m.name) : "");
// the area a text names (大安 / Daan / Da'an), or null
export function areaIn(text) {
  const t = String(text).toLowerCase().replace(/[’']/g, "");
  for (const [id, a] of Object.entries(AREAS)) if (t.includes(a.zh) || t.includes(a.en.toLowerCase().replace(/'/g, "")) || t.includes(id)) return id;
  return null;
}
// what the UI may show about a member (no exact location)
export const publicMember = (m, lang = "en") => ({ id: m.id, name: m.name, zh: m.zh, area: m.area ? AREAS[m.area]?.[lang === "zh-TW" ? "zh" : "en"] : null, rating: +m.mu.toFixed(1), format: m.format, provisional: m.sigma > 6, simulated: !!m.simulated });
