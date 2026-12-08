// What a chat message asks for, in code first: keyword and pattern rules in Traditional Chinese and English, the way
// Serve's ask.js routes a message before any model sees it (github.com/gino6178/serve-meta-hackathon, agent/src/ask.js,
// MIT, the same author). Only a message no rule settles goes to the local model, with a short timeout, and only to
// pick one of the same intents; when that fails too, a question goes to the coaches and anything else gets choices.
//   route(text) -> { intent, stat?, n?, tab?, list?, k?, to?, what?, by: "rule" | "model" | "fallback" }
// intents: play (約球), result (how a game went), booking, highlight, rally, upload, skill, plan, stat, match, coach,
// help, choices, and the ones that operate the app (agent.js turns them into `do` actions and jobs):
//   nav (a page of the last match's analysis, tab), list (the rallies of one kind on 我的數據: list, k), games (the
//   約球 page), live (the live camera), tour, lang (to), planjob (run the round table and save the week),
//   and, rules only: page (to), openmatch (name, year, event), gameop (confirm | decline a 約球 game), camera (on),
//   mydata (at), player (name), memory (text), account (signup | login | signout | delete | telegram | profile), export
//   (format), coach (coach: a named one), rally (n: here | next | prev, against the page's context)
import { chat } from "../llm.js";

export const INTENTS = ["play", "result", "booking", "highlight", "rally", "upload", "skill", "plan", "stat", "match", "coach", "help", "choices", "nav", "list", "games", "live", "tour", "lang", "planjob"];
// rules only (their parameters come from the words; the model never picks these): a page, a named match, a 約球 game
// confirmed or called off, the camera started or stopped, My data at a section, the sample player, a note to remember,
// the account's pages, the shots exported
export const RULE_INTENTS = ["page", "openmatch", "gameop", "camera", "mydata", "player", "memory", "account", "export"];
const N = "[0-9一二兩三四五]";

// the stat a message names (the match's numbers cards.js can show)
export const STATS = [
  ["errors", /失誤|犯錯|丟分|掛網|出界|unforced|errors?|mistakes?/i],
  ["smashes", /殺球|扣殺|smash/i],
  ["winners", /致勝|制勝|得分球|winners?\b/i],
  ["rally", /回合.{0,4}(長|拍|多久)|幾拍|拍數|多拍|rally length|shots per rally|how long.{0,12}rallies|average rally/i],
  ["points", /得分|拿了?幾分|幾分|points?( won)?|score/i],
  ["net", /網前|net (play|shots?|game)|at the net/i],
];
// a stat is asked for with a number word: 「失誤幾次」, "how many errors", "my smash count"; 「發球老是掛網」 is not
const COUNT = /幾|多少|次數|數據|統計|平均|總共|比例|%|how many|how much|count|number|stats?\b|statistics|average|percent|rate\b|total/i;
const statOf = (t) => (COUNT.test(t) ? STATS.find(([, re]) => re.test(t))?.[0] ?? null : null);
const statKey = (t) => STATS.find(([, re]) => re.test(t))?.[0] ?? null;

const RULES = [
  // 約球: finding people for a game (before booking: "缺3個" is about people, not a court)
  ["play", new RegExp(`約球|約打|揪(團|人|球|打)?|找(人|球友|咖|搭檔|隊友|對手)|湊(人|咖|一場|桌)|缺\\s*${N}\\s*(個|人|位|咖)?|少\\s*${N}\\s*(個|人|位)|有人要打|誰要打|一起打(球)?|打(場|個)?(雙打|單打)|(雙打|單打).{0,6}(缺|找|約|嗎)|(週|周|星期|禮拜|今|明|後天|這週|週末|周末)[^，,。]{0,6}(雙打|單打)|(雙打|單打).{0,8}(週|周|星期|禮拜|今晚|明晚|晚上|早上|下午)|` +
    `\\b(find|looking for|need|want)\\b.{0,12}\\b(players?|partners?|people|opponents?|someone|a game|a match|doubles|singles)\\b|need \\w+ more|\\bset up a game\\b|organi[sz]e a game|anyone (up )?for|play (with|against) (someone|people)|` +
    `\\b(singles|doubles)\\b.{0,30}\\b(mon|tue|wed|thu|fri|sat|sun|tonight|tomorrow|weekend|after|at \\d|this week|next week)`, "i")],
  // how a game went, to rate it ("我們贏了 21-18", "we lost 15-21")
  ["result", /(我|我們)(贏|輸)了|(贏|輸)了.{0,6}\d{1,2}\s*[-:比]\s*\d{1,2}|打完了|\b(we|i) (won|lost)\b|\bwon \d|\blost \d|final score/i],
  ["highlight", /精華|精彩|高光|集錦|好球剪輯|highlights?|best (shots|smashes|moments)|reel/i],
  ["rally", /3\s*d|三維|立體|重播|回放|慢動作|replay|rally\s*#?\d+|第\s*[0-9一二三四五六七八九十]+\s*(球|分|回合)|最長.{0,3}(那|一)?.{0,2}(球|回合)|longest rally|show me (a|the|that) rally/i],
  ["upload", /上傳|傳.{0,3}影片|分析.{0,6}(影片|錄影|片子)|新(的)?影片|拍了.{0,6}(影片|比賽)|upload|analy[sz]e.{0,12}(video|clip|footage|recording)|new (video|recording|footage)|my video|a video/i],
  ["booking", /訂場|租場|借場|預約.{0,4}(場|球場)|訂.{0,3}球場|找.{0,8}(球場|場地)|find (me )?(a |an empty |a free )?court|courts? near|場地.{0,6}(空|有沒有|還有|租|訂)|有(沒有)?空場|book(ing)? (a |the )?courts?|reserve (a )?court|court booking|free courts?|any courts?|a court for/i],
  ["skill", /等級|積分|評分|評級|我的分數|段位|實力|排名|我多強|我的?程度|水平|rating|skill|my level|what level|elo|ranking|how good am i/i],
  ["plan", /計畫|計劃|課表|訓練表|這週.{0,4}(練|訓練)|下週.{0,4}(練|訓練)|圓桌|教練們?.{0,4}(開會|討論)|(week|weekly|training) plan|\bmy (training )?plan\b|what (should|do|will) i (train|practi[cs]e|work on)|這週(要)?練(什麼|啥)|\bplan (for )?(this|next) week|this week'?s (plan|training)|schedule|round ?table|plan for (the|this|next) week/i],
];
// a coaching question: how to get better at something, the body, food (before the stats: "how do I cut my errors")
const COACH = "怎麼辦|沒力|老是|一直|總是|常常|痛|打不(到|好|過|遠)|接不(到|起)|怎麼(練|改|減少|避免|提升|加強|進步|打好|處理|防|接|回|殺|發)|如何(練|改|減少|避免|提升|加強|進步|打|接|回)|要怎麼|該怎麼|教我|建議|技巧|訣竅|步法|握拍|熱身|拉筋|伸展|受傷|膝蓋|腳踝|痠|疼|累|吃什麼|飲食|戰術|策略|為什麼.{0,6}(總是|一直|老是)|" +
  /how (do|can|should|could) i|how to\b|tips?\b|drills?\b|exercises?|warm.?up|stretch|injur|knee|ankle|sore|tired|what (should|to) i eat|diet|food|grip|footwork|tactics?|strategy|teach me|advice|why do i (always|keep)|\bhurts?\b|\bpain|\bkeeps? |\balways\b/.source;
const COACH_RE = new RegExp(COACH, "i");
const MATCH = /上一場|上場|最近(的)?(一場|比賽)|那場|這場|比賽.{0,4}(怎樣|怎麼樣|如何|結果|分析)|打得(怎樣|怎麼樣|如何|好嗎)|表現|輸在哪|贏在哪|為什麼(會)?(輸|贏)|輸了?什麼|last (match|game)|my (match|game)|latest match|how did i (play|do)|why did i (lose|win)|where did i lose|recap|match report|my performance/i;
const HELP = /^(hi|hello|hey|yo|嗨|哈囉|你好|您好|早安|午安|晚安|在嗎)\W*$|你(能|會|可以)做什麼|怎麼用|功能|what can you do|help\b|menu|選單/i;
const QUESTION = /[?？]|嗎|呢|怎|為什麼|什麼|如何|^(how|what|why|when|where|which|should|can|is|are|do|does)\b/i;

// ---- operating the app (before the rest: "看我出界的失分" opens a list, it does not ask for a number) ----
// the match page's tabs (web/src/pages/Match.jsx TABS)
const TABS = [["points", /得失分|得分.{0,2}失分|points? (won|lost)|won (and|&) lost/i], ["flow", /比分走勢|走勢|score flow|momentum/i],
  ["patterns", /擊球序列|序列|套路|shot sequences?|patterns?/i], ["rallies", /回合列表|所有回合|每一球|rallies list|all (the )?rallies|rally list/i],
  ["reel", /精華|精彩|高光|集錦|highlight reel|highlights?|reel/i], ["footwork", /步法|移動|footwork|movement/i], ["fatigue", /體能|疲勞|fatigue|stamina/i],
  ["compare", /比較|對比|compare|comparison/i]];
export const tabOf = (t) => TABS.find(([, re]) => re.test(t))?.[0] ?? null;
// the rally lists on 我的數據 (web/src/player/stats.js ralliesFor): kind and its key (how a rally ended, or the last shot)
const REASONS = [["out", /出界|out\b/i], ["net", /掛網|into the net|in the net|net errors?/i], ["short of the net", /未過網|short of the net/i], ["misjudged", /判斷|misjudg/i]];
const SHOTS = [["Wrist smash", /點殺|wrist smash/i], ["Smash", /殺球|扣殺|smash/i], ["Drop", /吊球|\bdrops?\b/i], ["Net shot", /網前小球|net shots?/i], ["Rush", /撲球|\brush/i],
  ["Push", /推球|\bpush/i], ["Drive", /平抽|\bdrives?\b/i], ["Clear", /高遠球|\bclears?\b/i], ["Lift", /挑球|\blifts?\b/i], ["Block", /擋網|\bblocks?\b/i]];
const SHOW = /看|列出|顯示|找出|給我|打開|播|show|list|which|find|play|open|see|watch/i;
export function listOf(t) {
  const reason = REASONS.find(([, re]) => re.test(t))?.[0] ?? null, shot = SHOTS.find(([, re]) => re.test(t))?.[0] ?? null;
  const opp = /對手|對方|opponent|they|their/i.test(t);
  if (/最長.{0,4}(回合|球).{0,2}(列表|們|有哪些)|longest rallies/i.test(t)) return { list: "longest", k: null };
  if (/負荷|最累|hardest rallies/i.test(t)) return { list: "load", k: null };
  if (reason || /失誤|失分|送分|errors?|mistakes?|points? (i )?lost|gifts?/i.test(t)) return { list: opp ? "gift" : "error", k: reason };
  if (/致勝|得分球|打死|winners?|kills?/i.test(t) || (shot && /得分|贏|won|winning/i.test(t))) return { list: opp || /被/.test(t) ? "beaten" : "won", k: shot };
  return null;
}
// "第2局第5分" / "game 2 point 5" -> { set: 2, point: 5 }
const ZH = "[0-9]+|[一二三四五六七八九十]+";
function setPoint(t) {
  const m = new RegExp(`第\\s*(${ZH})\\s*局.{0,3}第\\s*(${ZH})\\s*(分|球|回合)`).exec(t) || /(?:game|set)\s*(\d+)\D{0,12}(?:point|rally)\s*(\d+)/i.exec(t);
  return m ? { set: num(m[1]), point: num(m[2]) } : null;
}
const num = (x) => (/^\d+$/.test(x) ? +x : x.length === 1 ? ZHN[x] : x === "十" ? 10 : x.startsWith("十") ? 10 + ZHN[x[1]] : ZHN[x[0]] * 10 + (ZHN[x[2]] ?? 0));
const OPS = [
  ["lang", /切(換)?(成|到)?\s*(英文|中文)|(英文|中文)(版|介面)|用(英文|中文)(顯示|介面)?$|switch (to |the language to )?(english|chinese)|(english|chinese) (please|version|interface)|change (the )?language/i],
  ["tour", /導覽|新手教學|使用教學|帶我(看|逛)|(take|give|start|show) (me )?(on )?(the |a )?(guided )?tour|walk ?through/i],
  ["live", /即時(鏡頭|分析|攝影)|開(啟)?鏡頭|開相機|live (camera|cam|analysis|view)|open (the )?camera|turn on (the )?camera/i],
  ["coach", /問(一下)?(教練|coach)|ask (the |my )?coach/i],
  ["games", /(打開|開啟|看|去).{0,2}(約球|球局)(頁|紀錄|列表)?$|我的球局|約球(頁|紀錄|列表)|open (the )?(play|games?) (page|list)|my games\b|show (me )?my games/i],
  ["planjob", /(排|安排|規劃|幫我排|做|產生|生成).{0,4}(這週|下週|本週|一週|一下)?.{0,2}(課表|訓練計畫|訓練計劃|計畫|計劃)|開圓桌|圓桌會議|plan (out )?my week|make (me )?(a |my )?(week|weekly plan|training plan|plan)|build (me )?(a |my )?(plan|week)|run the round ?table|hold the round ?table/i],
  ["result", /輸入.{0,8}比分|記(錄|下)?.{0,6}比分|比分.{0,4}(記|輸入)|(record|enter|log|save) (the |a |my |last week'?s )?(score|result|win|loss)/i],
];
const NAV = /(看|打開|開|顯示|去|切到|跳到|open|show|go to|take me to|view|see).{0,16}(分析|比分走勢|走勢|得失分|擊球序列|套路|回合列表|步法|體能|疲勞|比較|analysis|score flow|points? (won|lost)|shot sequences?|patterns?|footwork|fatigue|compare|comparison)/i;

// ---- every page and control of the app has a way in (docs/agent_api.md, "Feature map") ----
// the account's places: never a password typed here, never a deletion done here; the page opens and the player taps
const ACCT = [
  ["signup", /註冊|建立(新)?帳號|開(個|一個)?帳號|申請帳號|sign ?up\b|create (an |my |a new )?account|register\b|make an account/i],
  ["delete", /(刪除|刪掉|清除|移除|清空)(我的)?(所有|全部)?(的)?(資料|帳號|帳戶|數據|紀錄)|delete (all )?(of )?(my )?(data|account|everything)|erase (all )?my (data|account)|remove my (data|account)/i],
  ["signout", /登出|sign ?out\b|log ?out\b|離開示範|離開 ?demo|退出示範|leave (the )?demo|exit (the )?demo/i],
  ["login", /登入|登錄|log ?in\b|sign ?in\b/i],
  ["telegram", /(連結|綁定|連接|link|connect)\s*(我的)?\s*(telegram|messenger)|telegram (link|code)|(telegram|messenger)\s*(連結|綁定)/i],
  ["profile", /(編輯|修改|改)(我的)?(個人)?(資料|名字|暱稱|檔案|慣用手|程度)|個人資料|edit (my )?profile|change my (name|display name|level|hand)|my profile/i],
];
// the live camera: started or stopped (opening the page alone is "live")
const CAM_ON = /(開始|啟動|開啟)\s*(即時)?\s*(鏡頭|錄影|錄|拍攝|攝影|分析|相機)|(鏡頭|相機)\s*(開始)?(錄|分析|拍)|start (the )?(live )?(camera|recording|filming|live analysis)|start recording|begin (recording|filming)|turn on (the )?camera and (start|record)/i;
const CAM_OFF = /(停止|關掉|關閉|結束|停)\s*(即時)?\s*(鏡頭|錄影|錄|拍攝|攝影|分析|相機)|stop (the )?(live )?(camera|recording|filming|analysis)|turn off (the )?camera|end (the )?recording|stop filming/i;
// a coach by role or name: 問體能教練 / ask the fitness coach / ask Coach Ren
const COACH_IDS = [["fitness", /體能|傷病|受傷|fitness|injury|conditioning|ren\b/i], ["tactics", /戰術|tactic|lin\b/i], ["technique", /技術|technique|technical|kai\b/i],
  ["analyst", /數據|分析師|data|analyst|ada\b/i], ["nutrition", /營養|飲食|nutrition|diet|mei\b/i], ["head", /總教練|head/i]];
const COACH_PICK = /問(一下)?\s*(體能|傷病|受傷|戰術|技術|數據|營養|總)教練|(問|找)(一下)?\s*(ren|lin|kai|ada|mei)\s*教練|ask (the |my )?(fitness|injury|tactics|tactical|technique|technical|data|nutrition|head) coach|ask coach (ren|lin|kai|ada|mei)\b/i;
export const coachOf = (t) => COACH_IDS.find(([, re]) => re.test(t))?.[0] ?? null;
// a page by its name, after an opener (「打開訊息」, "open settings") or alone (「訊息」); focus: the section scrolled to
const OPENER = String.raw`^.{0,10}?(打開|開啟|看一下|看|去|到|進入|回到|回|切到|跳到|帶我去|顯示|叫出|open|show( me)?|go( back)?( to)?|take me( back)?( to)?|bring up|view|see)\s*(the |my )?(一下)?\s*`;
const PAGES = [
  ["#/", /首頁|主頁|主畫面|home( ?page)?|dashboard|my home/i],
  ["#/matches", /我的比賽|比賽列表|所有比賽|my matches|matches( list)?|all (my )?matches/i],
  ["#/me", /我的數據|my data|my stats/i],
  ["#/new", /新增比賽|加一場比賽|add a match|new match/i],
  ["#/demo", /範例比賽|範例|示範比賽|example matches|examples?|sample matches/i],
  ["#/courts", /球場地圖|找球場(的)?(頁|地圖)|court map|courts? page|the courts|map of courts/i],
  ["#/messages", /訊息|messages|telegram|messenger/i],
  ["#/memory", /球員記憶|記憶|player memory|memory|what (the )?coaches remember/i],
  ["#/lab", /實驗室|\blab\b|research/i],
  ["#/agents", /代理(的)?紀錄|代理紀錄|agent trace|agent log|what the agents did/i],
  ["#/account", /帳號|帳戶|設定|account|settings/i],
  ["#/help", /使用說明|說明(頁)?|教學(頁)?|help( page)?|how to use|user guide|instructions/i],
  ["#/about", /關於( ?shuttlecoach)?|about( shuttlecoach| the app)?/i],
  ["#/privacy", /隱私(權)?(政策)?|privacy( policy)?/i],
  ["#/roundtable", /圓桌(會議)?|round ?table( meeting)?/i],
  ["#/coach/fitness", /體能教練|傷病教練|fitness coach|coach ren/i], ["#/coach/tactics", /戰術教練|tactics coach|coach lin/i],
  ["#/coach/technique", /技術教練|technique coach|coach kai/i], ["#/coach/analyst", /數據教練|data coach|coach ada/i],
  ["#/coaches", /教練們|教練團|所有教練|教練(頁|列表)?|coaches|coaching staff/i],
  ["#/chat", /聊天(室|頁)?|完整對話|對話|the chat|conversation|chat/i],
  ["#/scout", /球探|對手分析|scout(ing)?( report)?/i],
  ["#/live/replay", /即時重播|轉播(畫面)?|直播重播|live replay|broadcast( view)?/i],
];
const PAGE_TAIL = String.raw`\s*(頁|頁面|畫面|列表|報告|page|screen|view|report)?\s*(吧|一下|好嗎|please|now)?[。.!！?？]*$`;
// bare names that open their page without an opener (「訊息」, "settings"); "help" alone stays the help intent
const BARE = new Set(["#/help", "#/messages", "#/memory", "#/lab", "#/agents", "#/account", "#/privacy", "#/demo", "#/new", "#/matches", "#/", "#/courts", "#/scout", "#/live/replay", "#/coaches", "#/chat"]);
export function pageOf(t) {
  for (const [to, re] of PAGES) {
    const name = `(${re.source})`;
    if (new RegExp(OPENER + name + PAGE_TAIL, "i").test(t)) return to;
    if (BARE.has(to) && !/^\s*help\W*$/i.test(t) && new RegExp(`^\\s*${name}${PAGE_TAIL}`, "i").test(t)) return to;
  }
  return null;
}
// My data at a section: 「我的步法」 / "my fitness load" (?at=move | load | points); a question about it is coaching
const MYDATA = [["move", /我的(步法|移動|速度|跑動)|移動與速度|my (footwork|movement|speed)( stats| data)?$/i], ["load", /我的(體能|負荷|體能負荷)|體能負荷|my (fitness|training)? ?load|my fitness( data| stats)?$/i],
  ["points", /我的得失分|我怎麼(得分|失分)|我(的)?(得分|失分)方式|how i (win|lose) points|my points (won|lost)/i]];
const ASKING = /怎麼|如何|為什麼|改善|進步|加強|建議|how (do|can|should|could|to)|why|improve|better|tips?\b/i;
// the sample player a demo guest plays as (web/src/player/catalog.js SAMPLE_PLAYERS)
export const SAMPLE = [
  { name: "WANG Po Wei", re: /wang( po ?wei)?|王柏崴/i, matches: [{ m: "sample", i: 0, side: "B" }, { m: "sample", i: 1, side: "B" }] },
  { name: "JEON Hyeok Jin", re: /jeon( hyeok ?jin)?|全赫進|田赫進/i, matches: [{ m: "sample", i: 0, side: "A" }] },
  { name: "AN Se Young", re: /an se ?young|\bAN\b|安洗瑩/, matches: [{ m: "bwf-yamaguchi-an-2022", i: 0, side: "A" }] },
  { name: "Viktor AXELSEN", re: /axelsen|安賽龍|安塞龍/i, matches: [{ m: "bwf-axelsen-ginting-2021", i: 0, side: "B" }] },
];
const VERB = String.raw`(換成|換到|切換成|切換到|切成|改成|改用|改當|扮演|我要當|我想當|換|用|當)\s*(示範球員|範例球員|球員)?\s*|(switch|change)( the)?( sample)?( player)? to\s+|play as\s+|try (it )?as\s+`;
export function playerOf(t) {
  for (const p of SAMPLE) {
    const m = new RegExp(`(${VERB})(${p.re.source})`, "i").exec(t);
    // "AN" in capitals (or An Se Young), never the word "an"
    if (m && !(p.name === "AN Se Young" && /^an$/.test(m[m.length - 1]))) return p.name;
  }
  return null;
}
const SWITCH_ANY = /^(換|切換|更換|change|switch)\s*(一個|一下|the )?\s*(球員|示範球員|範例球員|sample player|player)\s*$/i;
// 「記住我右膝有舊傷」 / "remember that I train on Tuesdays": a note in the player memory
const MEMORY = /^\s*(請|幫我|麻煩)?\s*(記住|記得|記一下|記下來?)\s*[:：,，]?\s*(.{2,})$|^\s*(please )?(remember|note( down)?|keep in mind)( that)?[:,]?\s+(.{3,})$/i;
// a named match: 「打開對 CHOU 那場」, 「看 2024 那場」, "open the match against JEON", "the 2021 match"
const MATCH_YEAR = /(20\d\d)\s*年?\s*(的)?\s*(那場|那一場|那盤|比賽|那次|match|game)|(match|game)\s+(from|in|of)\s+(20\d\d)|the (20\d\d) (match|game|final)/i;
const MATCH_NAME = /(對|對上|vs\.?|跟|和|與)\s*([A-Za-z][A-Za-z .'-]{0,30}?|周天成|王柏崴|全赫進|田赫進|安洗瑩|山口茜|安賽龍|金廷)\s*(打)?\s*(的)?\s*(那場|那一場|那盤|比賽)|(match|game|final)\s+(against|vs\.?|versus|with)\s+([A-Za-z][A-Za-z .'-]{1,30})|(open|show|see|watch)( me)?( the)?\s+(?!(?:the|a|my|last|this|that|next|latest)\s)([A-Z][A-Za-z-]+)\s+(match|game)/i;
const MATCH_EVENT = /(泰國|thailand|日本|japan|年終|world tour finals|bwf)\s*(大師賽|公開賽|總決賽|masters|open|finals)?.{0,4}(那場|比賽|match|game)/i;
export function matchQuery(t) {
  const y = MATCH_YEAR.exec(t), n = MATCH_NAME.exec(t), e = MATCH_EVENT.exec(t);
  if (!y && !n && !e) return null;
  const year = y ? +(y[1] || y[6] || y[7]) : null;
  const name = n ? (n[8] || n[2] || n[12] || "").trim() : null;
  const real = name && !/^(朋友|他|她|他們|球友|人|大家|我|the|a|an|my|last|this|that|next)$/i.test(name);
  if (!year && !e && !real) return null;
  return { year, name: real ? name : null, event: e ? e[1] : null };
}
// a rally relative to the one on screen (context.r): this one, the next, the previous
const HERE = /(這|此|目前|現在|當前)(一|個)?\s*(球|回合|分)|this (rally|point)|current (rally|point)|the rally (i'?m|i am) (on|watching)/i;
const NEXT = /下一(個|球)?\s*(球|回合|分)?$|下一(個)?\s*(球|回合|分)|(the )?next (rally|point)/i;
const PREV = /上一(個)?\s*(球|回合|分)|前一(個)?\s*(球|回合|分)|(the )?previous (rally|point)|(the )?rally before/i;
// a 約球 game, by voice: 「確認週六那場」, 「取消星期六的球」, "cancel Saturday's game"
const GAME_YES = /(確認|確定|confirm|lock in)\s*(一下)?\s*.{0,16}?(那場|這場|球局|的球|那局|的那場|game|it\b)|^\s*(確認|確定)\s*(週|周|星期|禮拜|今天|明天|後天|這|下週)/i;
const GAME_NO = /(取消|退掉|放掉|不去|cancel|call off|drop out of|decline|skip)\s*(掉)?\s*.{0,16}?(那場|這場|球局|的球|那局|球|game|match|週|周|星期|禮拜|今天|明天|it\b)|這週不(要|打)(了)?$|not this week/i;
// the opponent's point of view etc. stay with the page; the export of a match's shots
const EXPORT = /(匯出|導出|下載|export|download)\s*.{0,10}(csv|json|擊球|shots?|數據|data)/i;

export function ops(t) {
  for (const [intent, re] of OPS.slice(0, 2)) if (re.test(t)) return intent === "lang" ? { intent, to: /英文|english/i.test(t) ? "en" : "zh-TW", by: "rule" } : { intent, by: "rule" };
  for (const [what, re] of ACCT) if (re.test(t)) return { intent: "account", what, by: "rule" };
  if (CAM_OFF.test(t)) return { intent: "camera", on: false, by: "rule" };
  if (CAM_ON.test(t)) return { intent: "camera", on: true, by: "rule" };
  if (COACH_PICK.test(t)) return { intent: "coach", coach: coachOf(t.match(COACH_PICK)[0]), by: "rule" };
  if (SWITCH_ANY.test(t)) return { intent: "player", name: null, by: "rule" };
  const who = playerOf(t);
  if (who && !/[?？嗎]$/.test(t)) return { intent: "player", name: who, by: "rule" };
  if (EXPORT.test(t)) return { intent: "export", format: /json/i.test(t) ? "json" : "csv", by: "rule" };
  const pg = pageOf(t);
  if (pg) return { intent: "page", to: pg, by: "rule" };
  if (GAME_NO.test(t) && !/上傳|upload|訂閱|課表|計畫|計劃|\bplan\b/i.test(t)) return { intent: "gameop", op: "decline", by: "rule" };
  if (GAME_YES.test(t)) return { intent: "gameop", op: "confirm", by: "rule" };
  for (const [intent, re] of OPS.slice(2)) if (re.test(t)) return { intent, by: "rule" };
  const mem = MEMORY.exec(t);
  if (mem && !/[?？嗎]\s*$/.test(t) && !/約球|比分|訂場|提醒我/.test(t)) return { intent: "memory", text: (mem[3] || mem[8] || "").trim(), by: "rule" };
  const mq = matchQuery(t);
  if (mq && (mq.year || mq.name || mq.event)) return { intent: "openmatch", ...mq, by: "rule" };
  const md = !/這場|上一場|那場|this match|last match/i.test(t) && !ASKING.test(t) ? MYDATA.find(([, re]) => re.test(t))?.[0] : null;
  if (md) return { intent: "mydata", at: md, by: "rule" };
  if (!ASKING.test(t) && !/上一場|上場/.test(t)) {
    if (PREV.test(t)) return { intent: "rally", n: "prev", by: "rule" };
    if (NEXT.test(t)) return { intent: "rally", n: "next", by: "rule" };
    if (HERE.test(t)) return { intent: "rally", n: "here", by: "rule" };
  }
  const sp = setPoint(t);
  if (sp) return { intent: "rally", n: "point", ...sp, by: "rule" };
  if (NAV.test(t) || /^(比分走勢|得失分|score flow)$/i.test(t)) return { intent: "nav", tab: tabOf(t) ?? "flow", by: "rule" };
  const list = listOf(t);
  if (list && SHOW.test(t) && !COUNT.test(t)) return { intent: "list", ...list, by: "rule" };
  return null;
}

export function rule(text) {
  const t = String(text || "").trim();
  if (!t) return { intent: "choices", by: "rule" };
  const o = ops(t);
  if (o) return o;
  if (HELP.test(t)) return { intent: "help", by: "rule" };
  for (const [intent, re] of RULES) if (re.test(t)) {
    // "how do I smash harder" is coaching even with "smash"; a stat question with a coaching verb is coaching too
    if (intent === "skill" && COACH_RE.test(t) && !/等級|積分|rating|level/i.test(t)) continue;
    return { intent, by: "rule", ...(intent === "rally" ? { n: rallyNo(t) } : {}) };
  }
  if (COACH_RE.test(t)) return { intent: "coach", by: "rule" };
  const stat = statOf(t);
  if (stat) return { intent: "stat", stat, by: "rule" };
  if (MATCH.test(t)) return { intent: "match", by: "rule" };
  return null;
}
// "第5球" / "rally 12" -> 4 / 11 (0-based); "最長" / "longest" -> "longest"; nothing -> null
const ZHN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function rallyNo(t) {
  if (/最長|longest/i.test(t)) return "longest";
  const m = /第\s*([0-9]+|[一二三四五六七八九十])\s*(球|分|回合)|rally\s*#?(\d+)/i.exec(t);
  if (!m) return null;
  const n = m[1] ? (/\d/.test(m[1]) ? +m[1] : ZHN[m[1]]) : +m[3];
  return Math.max(0, n - 1);
}

// the model's pick, for what no rule settled: one word from the list, or null (a 2.5 s budget: the chat waits on it)
const ASK = `Classify a badminton app user's message into exactly one intent. Answer with the one word only.
play: find people for a game, organise a game | result: report or record how a game went | booking: book a court | highlight: best shots video
rally: replay one rally in 3D | upload: analyse a new video | skill: their rating or level | plan: show the weekly training plan
planjob: make a new weekly plan (the coaches' round table) | stat: a number from their match | match: how their last match went
nav: open a page of their match analysis | list: show the rallies of one kind (errors, winners) | games: open their games page
live: the live camera | tour: the guided tour | lang: change the language | coach: a coaching question (technique, tactics, fitness, food, injury)
choices: none of these, small talk, unclear`;
export async function byModel(text, ms = +(process.env.AGENT_ROUTE_MS || 2500)) {
  if (process.env.AGENT_ROUTE_LLM === "off") return null;
  let timer;
  try {
    const r = await Promise.race([chat([{ role: "system", content: ASK }, { role: "user", content: String(text).slice(0, 400) }], { maxTokens: 6, temperature: 0, purpose: "agent route" }),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("timeout")), ms); })]);
    const w = String(r.text || "").toLowerCase().match(/[a-z]+/)?.[0];
    return INTENTS.includes(w) ? w : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

export async function route(text) {
  const r = rule(text);
  if (r) return r;
  const m = await byModel(text);
  if (m && m !== "choices") return { intent: m, by: "model", ...(m === "stat" ? { stat: statKey(text) ?? "points" } : {}), ...(m === "rally" ? { n: null } : {}),
    ...(m === "nav" ? { tab: tabOf(text) ?? "flow" } : {}), ...(m === "list" ? listOf(text) ?? { list: "error", k: null } : {}), ...(m === "lang" ? { to: /英文|english/i.test(text) ? "en" : "zh-TW" } : {}) };
  // the model is down or unsure: a question goes to the coaches, anything else gets choices
  return { intent: QUESTION.test(String(text)) && String(text).trim().length > 3 ? "coach" : "choices", by: "fallback" };
}
