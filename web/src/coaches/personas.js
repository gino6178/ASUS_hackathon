// The four coach agents. Each one retrieves its own slice of player memory before it answers.
// role / kicker / blurb are English; the *_zh fields hold the Traditional Chinese shown when the interface is in
// Chinese (read them through coachText). Names stay as they are in both languages.
import { pick } from "../i18n.js";
export const COACHES = [
  {
    id: "fitness", name: "Coach Ren", role: "Strength & Conditioning", kicker: "Fitness coach", role_zh: "體能教練", kicker_zh: "體能教練", color: "#FF8A6B",
    look: { skin: "#E8B48F", hair: "#2B1D16", hairStyle: "buzz", shirt: "#FF8A6B", prop: "band" },
    blurb: "Lights up the muscles your match exposed and builds the gym work around them.",
    blurb_zh: "標出這場比賽負荷最重的肌群，再圍繞它們安排重訓。",
    query: "body injury knee shoulder back fatigue strength gym routine training load jump",
  },
  {
    id: "tactics", name: "Coach Lin", role: "Badminton Tactics", kicker: "Tactics coach", role_zh: "羽球戰術", kicker_zh: "戰術教練", color: "#B9A2FF",
    look: { skin: "#F0C7A5", hair: "#1B1B1F", hairStyle: "bob", shirt: "#2F8F6F", prop: "whistle" },
    blurb: "Reads your match, opens the heat maps and flashes the zones that cost you points.",
    blurb_zh: "讀懂你的比賽，打開熱區圖，標出讓你失分的區域。",
    query: "goal tactics defence rear court opponent rally win point",
  },
  {
    id: "technique", name: "Coach Kai", role: "Stroke Technique", kicker: "Technique coach", role_zh: "擊球技術", kicker_zh: "技術教練", color: "#6FB6FF",
    look: { skin: "#C98F6A", hair: "#3A2A20", hairStyle: "swept", shirt: "#6FB6FF", prop: "racket" },
    blurb: "Replays every flight and grades the quality of each shot you hit.",
    blurb_zh: "重播每一顆球的飛行軌跡，替你打出的每一拍評分。",
    query: "technique smash clear net shot drop racket grip stroke",
  },
  {
    id: "analyst", name: "Coach Ada", role: "Match Data Analyst", kicker: "Data coach", role_zh: "比賽數據分析", kicker_zh: "數據教練", color: "#5FD39A",
    look: { skin: "#F3D2B8", hair: "#5A3B2A", hairStyle: "pony", shirt: "#111A20", prop: "glasses" },
    blurb: "Profiles a player's habits, heat zones and attacking patterns from every shot.",
    blurb_zh: "從每一拍整理出球員的習慣、熱區和進攻套路。",
    query: "opponent scouting habit pattern data serve",
  },
];
export const coachById = (id) => COACHES.find((c) => c.id === id);
// a persona's role, kicker or blurb in the interface language (falls back to the English field)
export const coachText = (c, k, l) => (c ? pick({ en: c[k], zh: c[k + "_zh"] }, l) : "");
