// The privacy policy, in English and Chinese: the in-app page (#/privacy, pages/Privacy.jsx) and the static page Meta's
// reviewers and crawlers read (public/privacy.html, made from this file by scripts/privacy-html.mjs: run it again
// after a change). Plain data, no imports.
export const UPDATED = "2026-12-09";
export const SITE = "https://34-47-78-51.sslip.io";

export const TITLE = { en: "Privacy policy", zh: "隱私權政策" };
export const INTRO = {
  en: `ShuttleCoach is a badminton coaching prototype made for the ASUS UGen AI League 2026. It is self-hosted on one GPU server that the team runs itself (a virtual machine rented from Google Cloud), the server behind ${SITE}. It uses no third-party AI APIs. This policy covers that web app, its sign-in with Facebook or Instagram, and its Telegram coach.`,
  zh: `ShuttleCoach 是為 ASUS UGen AI League 2026 製作的羽球教練原型，由團隊自己架設在一台 GPU 伺服器上（向 Google Cloud 租用的虛擬機器，也就是 ${SITE} 背後的伺服器），不使用任何第三方 AI API。本政策涵蓋這個網頁應用程式、使用 Facebook 或 Instagram 登入，以及 Telegram 教練。`,
};

export const SECTIONS = [
  {
    h: { en: "What the server keeps", zh: "伺服器保存哪些資料" },
    li: [
      { b: { en: "Your account.", zh: "你的帳號。" }, en: "A username, a display name, a salted scrypt hash of your password (never the password itself), your language and the profile details you fill in: playing hand, level, club and the sample athlete you follow.", zh: "使用者名稱、顯示名稱、密碼的加鹽 scrypt 雜湊（絕不保存密碼本身）、語言，以及你填寫的個人資料：持拍手、程度、球隊和你追蹤的範例選手。" },
      { b: { en: "Sign-in with Facebook or Instagram, if you choose it.", zh: "使用 Facebook 或 Instagram 登入（如果你選擇）。" }, en: "Your Facebook or Instagram user id for this app, your name (on Instagram, your username) and the web address of your profile picture. We ask Facebook only for your public profile (public_profile) and Instagram only for basic account details (instagram_business_basic). We do not read your email, friends, posts, messages or followers, we never post for you, and we do not keep the access token: it is used once to read your profile and then dropped.", zh: "你在這個應用程式的 Facebook 或 Instagram 使用者編號、你的名稱（Instagram 為使用者名稱），以及大頭貼的網址。我們只向 Facebook 要求公開個人檔案（public_profile），只向 Instagram 要求帳號基本資料（instagram_business_basic）。我們不讀取你的電子郵件、朋友、貼文、訊息或追蹤者，絕不代你發文，也不保存存取權杖：權杖只用一次來讀取個人檔案，隨即丟棄。" },
      { b: { en: "Your matches and coaching.", zh: "你的比賽與訓練。" }, en: "The matches you add, the videos you upload (analysed on that server's own GPU), your week's plan, the games you organise, what the coaches remember about you and your messages with them, including the agent trace of your requests.", zh: "你加入的比賽、你上傳的影片（在那台伺服器自己的 GPU 上分析）、本週計畫、你發起的約球、教練記得的關於你的事，以及你和教練的對話（包括代理處理你的請求的紀錄）。" },
      { b: { en: "Telegram, if you link it.", zh: "Telegram（如果你連結）。" }, en: "Your Telegram chat id and name, so the coach can answer you there.", zh: "你的 Telegram 聊天編號和名稱，讓教練能在那裡回覆你。" },
    ],
  },
  {
    h: { en: "How it is used", zh: "資料如何使用" },
    p: [{ en: "Only to sign you in, show your name and picture, and coach you. No advertising, no selling and no sharing with third parties. The language models are self-hosted on that same server: no third-party AI API receives your data, and it stays on that server.", zh: "只用來讓你登入、顯示你的名稱和大頭貼，以及指導你。沒有廣告、不販售、不與第三方分享。語言模型自架在同一台伺服器上：不會把你的資料送給任何第三方 AI API，資料只留在那台伺服器。" }],
  },
  {
    h: { en: "Cookies and browser storage", zh: "Cookie 與瀏覽器儲存" },
    li: [
      { b: { en: "sc_session:", zh: "sc_session：" }, en: "keeps you signed in for up to 30 days. Scripts on the page cannot read it.", zh: "讓你保持登入，最長 30 天。網頁程式讀不到它。" },
      { b: { en: "sc_oauth:", zh: "sc_oauth：" }, en: "lasts 10 minutes and protects a Facebook or Instagram sign-in in progress.", zh: "只維持 10 分鐘，保護進行中的 Facebook 或 Instagram 登入。" },
      { b: { en: "Local storage:", zh: "本機儲存：" }, en: "your language, the sample player you picked as a guest, and the guided tour's progress. No tracking or advertising cookies.", zh: "你的語言、以訪客身分選的範例選手，以及導覽進度。沒有追蹤或廣告 cookie。" },
      { b: { en: "Fonts and map tiles:", zh: "字型與地圖圖磚：" }, en: "the pages load fonts from Google Fonts and the court map's tiles from OpenStreetMap, so those services see your IP address. They receive none of your matches or messages.", zh: "網頁從 Google Fonts 載入字型、從 OpenStreetMap 載入球場地圖的圖磚，所以這兩個服務會看到你的 IP 位址，但不會收到你的比賽或訊息。" },
    ],
  },
  {
    h: { en: "Where and for how long", zh: "存放位置與期間" },
    p: [{ en: "On that one server, until you delete it. Sessions end after 30 days. The agent trace (what the agents did for each request) is kept 14 days. Uploaded videos and their analysis are kept 30 days, then deleted, and only the person who uploaded them can open them.", zh: "存在那台伺服器上，直到你刪除為止。登入狀態 30 天後失效。代理紀錄（代理為每個請求做了什麼）保存 14 天。上傳的影片和分析結果保存 30 天後刪除，而且只有上傳的人看得到。" }],
  },
  {
    h: { en: "Deleting your data", zh: "刪除你的資料" },
    li: [
      { b: { en: "In the app:", zh: "在應用程式中：" }, en: "Account → Delete my data removes your account and sessions, your profile, matches and uploaded videos with their analysis, plan, games you organised, the coaches' memories and your messages with them (including the agent trace of your requests), your feedback, and any linked Facebook, Instagram or Telegram details. It cannot be undone.", zh: "「帳號 → 刪除我的資料」會刪除你的帳號與登入狀態、個人資料、比賽與上傳的影片（連同分析結果）、計畫、你發起的約球、教練的記憶和你與教練的對話（包括代理紀錄）、你的回饋，以及已連結的 Facebook、Instagram 或 Telegram 資料。刪除後無法復原。" },
      { b: { en: "Through Facebook or Instagram:", zh: "透過 Facebook 或 Instagram：" }, en: "remove ShuttleCoach under Settings → Apps and websites and ask for your data to be deleted. Meta tells the server, which deletes what it kept from that sign-in: the whole account if it was made with that sign-in and has no password, otherwise the link. You get a confirmation code and a page that shows the request's status.", zh: "在「設定 → 應用程式和網站」移除 ShuttleCoach 並要求刪除資料。Meta 會通知伺服器，伺服器隨即刪除透過該登入保存的資料：如果帳號是用該登入建立且沒有密碼，就刪除整個帳號；否則刪除連結。你會收到確認代碼，以及可查看處理狀態的頁面。" },
      { b: { en: "On Telegram:", zh: "在 Telegram：" }, en: "send /forget to the bot.", zh: "對機器人傳送 /forget。" },
    ],
  },
  {
    h: { en: "Changes and contact", zh: "政策變更與聯絡方式" },
    p: [{ en: "When this policy changes, the date at the top changes with it. Questions or requests: contact the ShuttleCoach team, the ASUS UGen AI League 2026 entry that runs this server.", zh: "本政策有變更時，頂端的日期會一併更新。如有問題或請求，請聯絡經營這台伺服器的 ShuttleCoach 團隊（ASUS UGen AI League 2026 參賽隊伍）。" }],
  },
];
