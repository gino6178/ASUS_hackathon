// The guided tour and the How to use page share these steps. route: the page the tour opens (null: stay; "": home);
// target: the control it highlights (first match wins; none or not found: the card sits in the middle);
// media: the picture on the How to use page (under public/; none: no picture).
export const STEPS = [
  {
    id: "welcome", route: null, target: null,
    title: { en: "Welcome to ShuttleCoach", zh: "歡迎使用 ShuttleCoach" },
    body: { en: "One minute through your dashboard, matches, games and the coaches. Skip any time; the ? button brings it back.", zh: "一分鐘看完主頁、比賽、約球和教練。隨時可以略過，之後按「?」可以再看一次。" },
  },
  {
    id: "home", route: "", target: ".dash-hero",
    title: { en: "Your dashboard", zh: "你的主頁" },
    body: { en: "Your rating, the numbers from your last match, your next game and this week's plan. Tap a number for the detail.", zh: "評分、上一場的數據、下一場約球和本週課表都在這裡。點數字看細節。" },
  },
  {
    id: "assistant", route: "", target: ".dk-bar",
    title: { en: "Your agent", zh: "你的代理" },
    body: { en: "Tell it what to do on any page: open a rally in 3D, list your errors, find a game. It does it, and its jobs show their steps here.", zh: "每一頁都能跟它說要做什麼：打開某一分的 3D、列出失誤、約球。它會直接幫你做，工作的每一步也在這裡。" },
  },
  {
    id: "matches", route: "matches", target: ".rg-list, .mcards",
    title: { en: "Your matches", zh: "你的比賽" },
    body: { en: "Every match with its result and highlights. Upload a video or start the live camera here.", zh: "每一場比賽的結果和精華都在這裡。也可以從這裡上傳影片或開即時鏡頭。" },
  },
  {
    id: "tabs", route: "match", target: ".match .tabs", media: "media/howto/match.jpg",
    title: { en: "Read the analysis", zh: "看懂分析" },
    body: { en: "Each tab answers one question: the score flow, how points were won and lost, shot patterns, every rally, footwork.", zh: "每個分頁回答一個問題：比分走勢、怎麼得分失分、擊球模式、每個回合、步法。" },
  },
  {
    id: "3d", route: "report", target: ".court-wrap", media: "media/howto/rally_3d.gif",
    title: { en: "Replay a rally in 3D", zh: "3D 回放" },
    body: { en: "The shuttle's flight in 3D beside the video. Drag to turn the court; tap a shot to jump to it.", zh: "影片旁是羽球的 3D 飛行軌跡。拖曳可以轉球場，點一拍就跳到那一拍。" },
  },
  {
    id: "play", route: "play", target: ".play-top, .play-list",
    title: { en: "Find a game", zh: "約球" },
    body: { en: "Say when and how many. The agent finds players and a court; you confirm once. After the game, enter the score.", zh: "說時間和缺幾人，代理會幫你找人和場地，你只要確認一次。打完記得輸入比分。" },
  },
  {
    id: "ask", route: "coach/tactics", target: ".chat-form", media: "media/howto/ask_coach.gif",
    title: { en: "Ask a coach", zh: "問教練" },
    body: { en: "Ask about your match, or tap the mic and say it. Answers use the numbers from your matches.", zh: "問你比賽的問題，或按麥克風直接用說的。回答會用你比賽裡的數字。" },
  },
  {
    id: "roundtable", route: "roundtable", target: ".rt-table, .rt-grid, .rt-wait, .roundtable .report-head", media: "media/howto/round_table.gif",
    title: { en: "The round table", zh: "圓桌會議" },
    body: { en: "The four coaches and the head coach agree your week: four goals and a 7-day plan.", zh: "四位教練和總教練一起排你這一週：四個目標和七天課表。" },
  },
  {
    id: "you", route: "you", target: ".you-skill, .you-links",
    title: { en: "Your rating and settings", zh: "你的評分和設定" },
    body: { en: "Your rating grows with every result. Coaches, the round table, courts and the language are here too.", zh: "每輸入一場結果，評分就會更新。教練、圓桌會議、找球場和語言也在這裡。" },
  },
  {
    id: "done", route: null, target: "[data-tour='help']",
    title: { en: "You're set", zh: "完成了" },
    body: { en: "Reopen the tour or How to use from the ? button. Next: add a match of your own.", zh: "之後可以從「?」重開導覽或使用說明。下一步：上傳一場你自己的比賽。" },
  },
];
