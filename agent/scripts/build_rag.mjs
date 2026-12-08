// Builds the document index for retrieval (src/rag.js): reads the corpus in data/rag/ (plus the playbooks and the
// venues), cuts it into chunks and embeds every chunk whose text changed since the last build (content hash), on the
// embedding server (EMBED_URL, EMBED_MODEL as for the gateway). Writes data/rag/index.json.
//   node scripts/build_rag.mjs                 embed what is new or changed, print the corpus
//   node scripts/build_rag.mjs --check         print the corpus only (no embedding server needed)
// Importing the public sources into data/rag/ (run once, from files downloaded by hand):
//   node scripts/build_rag.mjs --import-bwf <Laws V5.0 text> <Laws V6.0 text>   pdftotext -layout of the two BWF PDFs
//   node scripts/build_rag.mjs --import-tfda <20_2.csv>                       Taiwan FDA food composition, open data
import fs from "node:fs";
import path from "node:path";

for (const l of fs.existsSync(".env") ? fs.readFileSync(".env", "utf8").split(/\r?\n/) : []) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
const rag = await import("../src/rag.js");
const arg = process.argv.slice(2);

// ---------------------------------------------------------------- BWF Laws of Badminton
const LAWS_URL = "https://extranet.bwf.sport/docs/document-system/81/1466/1470/Section%204.1%20-%20Laws%20of%20Badminton%20-%2026%20April%202025%20V5.0%20(2)%20.pdf";
const LAWS27_URL = "https://extranet.bwf.sport/docs/document-system/81/1466/1470/Section%204.1%20-%20Laws%20of%20Badminton%20-%2004%20January%202027%20V6.0.pdf";
// Chinese names and search words for each law (our annotation, so a question in Chinese finds the English text)
const ZH = {
  1: "球場及球場設備：場地、球網、網柱、網高、界線", 2: "球：羽毛球、羽毛、球頭、球的重量", 3: "測試球速：球速測試", 4: "球拍：拍框、拍弦、拍面",
  5: "器材合格：器材、輪椅", 6: "擲挑邊：挑邊、發球權", 7: "計分方法：每球得分、局數、幾分一局、平分、延長", 8: "交換場區：換邊、第三局換邊",
  9: "發球：發球規則、發球違例、發球高度、發球過腰、發球時腳不能移動、延誤發球", 10: "單打：單打發球區、左右發球區、單打計分", 11: "雙打：雙打發球順序、雙打站位、發球區",
  12: "發球區錯誤：發錯區、發球順序錯誤", 13: "違例：犯規、觸網、過網擊球、持球、連擊、出界、干擾對手", 14: "重發球：重發", 15: "死球：球不在比賽中",
  16: "比賽連續性、不當行為及處罰：局間休息、技術暫停、場邊指導、警告、黃牌、紅牌", 17: "裁判人員及申訴：主審、發球裁判、線審、挑戰、即時回放",
};
const DEFS = `Player: any person playing Badminton.
Match: the basic contest in Badminton between opposing sides each of one or two players.
Singles: a match where there is one player on each of the opposing sides.
Doubles: a match where there are two players on each of the opposing sides.
Serving side: the side having the right to serve.
Receiving side: the side opposing the serving side.
Rally: a sequence of one or more strokes starting with the service, until the shuttle ceases to be in play.
Stroke: a movement of the player's racket with an intention to hit the shuttle.
(定義：球員、比賽、單打、雙打、發球方、接發球方、回合、擊球)`;

// pdftotext -layout output -> one section per Law. The PDF numbers its paragraphs with list numbering that the text
// does not keep: a paragraph that introduces items "9.1.1." gets its number (9.1) back; others stay unnumbered.
function laws(file, only = null) {
  const lines = fs.readFileSync(file, "utf8").replace(/\r/g, "").split("\n")
    .filter((l) => !/^\s*BWF Statutes, Section 4\.1: Laws? of Badminton\s+Page \d+ of \d+\s*$/.test(l));
  const end = lines.findIndex((l) => /^\s*Note: In all diagrams/.test(l) || /^\s*= service area/.test(l));
  const body = lines.slice(0, end > 0 ? end : undefined);
  const sections = [], head = /^\s*(\d{1,2})\.\s+([A-Z][A-Z ,'&/-]+)\s*$/;
  let cur = null, para = [];
  const flush = () => { if (cur && para.length) cur.paras.push(para.join(" ").replace(/\s+/g, " ").trim()); para = []; };
  for (const l of body) {
    const h = l.match(head);
    if (h) { flush(); cur = { n: +h[1], name: h[2].trim(), paras: [] }; sections.push(cur); continue; }
    if (!cur) continue;
    if (!l.trim()) { flush(); continue; }
    if (/^\s*\d+(\.\d+)+\.?\s/.test(l)) flush(); // a numbered item starts its own paragraph
    if (/^\s*DIAGRAM [A-Z]\s*$/.test(l)) { flush(); continue; }
    para.push(l.trim());
  }
  flush();
  return sections.filter((s) => !only || only.includes(s.n)).map((s) => {
    const out = s.paras.map((p, i) => {
      if (/^\d+(\.\d+)+\.?\s/.test(p)) return p;
      if (s.n === 7) return `7.${i + 1}. ${p}`; // Law 7 has no sub-items: its paragraphs are 7.1 to 7.6 in order
      const next = s.paras[i + 1]?.match(/^(\d+\.\d+)\.1\.?\s/);
      return next ? `${next[1]}. ${p}` : p;
    });
    const name = s.name.charAt(0) + s.name.slice(1).toLowerCase();
    return `## Law ${s.n}. ${name}\n${ZH[s.n] ? `(${ZH[s.n]})\n` : ""}${out.join("\n")}`;
  });
}
function importBwf(v5, v6) {
  const front = (id, title, url, extra = "") => `---\nid: ${id}\ntitle: ${title}\nsource: Badminton World Federation, BWF Statutes Section 4.1 Laws of Badminton${extra}\nurl: ${url}\ntype: laws\nareas: rules, tactics, technique\n---\n`;
  fs.writeFileSync(path.join(rag.DIR, "bwf_laws.md"), front("bwf-laws", "BWF Laws of Badminton in force now (since 26 April 2025, version 5.0)", LAWS_URL) +
    `# Laws of Badminton\n\n## Definitions\n${DEFS}\n\n${laws(v5).join("\n\n")}\n`);
  fs.writeFileSync(path.join(rag.DIR, "bwf_laws_2027.md"), front("bwf-laws-2027", "BWF Laws of Badminton from 4 January 2027, not yet in force (version 6.0, changes only)", LAWS27_URL, " (version 6.0, adopted 2026)") +
    `# Laws of Badminton from 4 January 2027\n\n## What changes on 4 January 2027\nFrom 4 January 2027 a game is played to 15 points instead of 21 (best of three games is unchanged); the changes below replace Laws 7 and 8 and the interval in Law 16.2.1. Until then the version in force from 26 April 2025 applies.\n(2027年新制：每局15分制，14平後須領先2分，20平時先得第21分者勝；第三局8分換邊；8分時技術暫停)\n\n` +
    `${laws(v6, [7, 8]).map((s) => s.replace(/^(## .*)$/m, "$1 (from 4 January 2027)")).join("\n\n")}\n\n## Law 16.2.1. Interval during a game (from 2027)\n${laws(v6, [16])[0].split("\n").find((l) => /^16\.2\.1\./.test(l)) ?? ""}\n`);
  console.log("wrote bwf_laws.md and bwf_laws_2027.md");
}

// ---------------------------------------------------------------- Taiwan FDA food composition
// common foods only: [name in the dataset, English name]. "平均值" rows are the FDA's averages over samples.
const FOODS = `穀物類|白飯 cooked white rice;稉米平均值 japonica rice, raw;糙稉米平均值 brown rice, raw;胚芽稉米平均值 germ rice, raw;五穀米 five-grain rice, raw;燕麥片 rolled oats;即食燕麥片 instant oats;燕麥 whole oats;紅藜麥 red quinoa;小米 millet;薏仁 job's tears barley;甜玉米 sweet corn;大麥片 barley flakes;全麥麵粉 whole wheat flour;中筋麵粉 all-purpose flour;稉型糯米平均值 glutinous rice;蕎麥(甜蕎) buckwheat;黑秈糙米 black rice;高纖米 high-fibre rice
澱粉類|馬鈴薯 potato;黃肉甘藷 sweet potato, yellow;紅肉甘藷 sweet potato, orange;芋頭 taro;山藥平均值 yam (Chinese yam);蓮藕 lotus root;菱角(熟) water caltrop, cooked;木薯粉 tapioca starch
加工調理食品及其他類|白饅頭 steamed bun (mantou);乾麵條 dried noodles;油麵條 oil noodles (yellow noodles);麵線 wheat vermicelli (mee sua);細米粉 rice vermicelli;冬粉 mung bean glass noodles;粿仔條 flat rice noodles;冷凍烏龍麵 udon noodles;蕎麥麵(乾) soba noodles, dry;通心麵 macaroni pasta;意麵 yi mein noodles;雞蛋麵 egg noodles;拉麵 ramen noodles;熟水餃(高麗菜水餃) boiled dumplings, cabbage pork;冷凍豬肉水餃 frozen pork dumplings;肉粽 rice dumpling (zongzi) with pork;糯米飯糰 sticky rice roll (fan tuan);三角飯糰(肉鬆) rice ball onigiri with pork floss;火腿蛋三明治 ham and egg sandwich;小籠包 soup dumplings (xiaolongbao);燒餅 sesame flatbread (shaobing);油條 fried dough stick (youtiao);蔥油餅 scallion pancake;蚵仔煎 oyster omelette;肉圓 meatball dumpling (bawan);傳統豆腐 firm tofu;嫩豆腐 soft tofu (silken);雞蛋豆腐 egg tofu;小方豆干 dried tofu (dougan);五香豆干 five-spice dried tofu;豆干絲 shredded dried tofu;百頁豆腐 tofu skin roll (baiye tofu);豆腐皮 tofu skin (yuba);豆漿 soy milk, sweetened;鹹豆漿 savoury soy milk;米漿(散裝) rice and peanut milk;燕麥奶 oat milk;麵筋(未調味) wheat gluten;素肉 vegetarian meat;培根 bacon;熱狗 hot dog sausage;香腸 Taiwanese sausage;切片火腿(豬肉) sliced ham, pork;烤雞 roast chicken;叉燒肉 char siu pork;豬肉脯 pork jerky;片狀肉乾(牛肉) beef jerky;泡麵(牛肉口味) instant noodles, beef;茄汁鯖魚罐頭 canned mackerel in tomato sauce;香筍鮪魚罐頭 canned tuna with bamboo shoots;玉米粒罐頭 canned sweet corn;韓式泡菜 kimchi;免煮飯 instant rice;冷凍雞塊 chicken nuggets;冷凍馬鈴薯條 french fries, frozen;魚板 fish cake;冷凍貢丸 pork balls (gongwan);芋圓 taro balls;粉圓 tapioca pearls;豬血糕 pig blood rice cake;廣東粥 Cantonese congee;擔仔麵 danzai noodles;筒仔米糕 tube rice pudding (migao);壽司(豆皮壽司) inari sushi;披薩(夏威夷) Hawaiian pizza;冷凍牛肉漢堡肉 beef burger patty
蛋類|雞蛋平均值 chicken egg, whole;雞水煮蛋 boiled egg;茶葉蛋平均值 tea egg;滷蛋平均值 soy-braised egg;荷包蛋(不加油) fried egg, no oil;炒蛋(加油3大匙) scrambled egg with oil;蒸蛋平均值 steamed egg custard;雞蛋白平均值 egg white;雞蛋黃平均值 egg yolk;鴨蛋 duck egg;鵪鶉蛋 quail egg;溫泉蛋 onsen egg;雞皮蛋平均值 century egg;鴨鹹蛋平均值 salted duck egg
乳品類|全脂鮮乳平均值 whole milk;低脂鮮乳 low-fat milk;脫脂奶粉 skim milk powder;全脂奶粉 whole milk powder;全脂保久乳 UHT whole milk;全脂凝態發酵乳 plain set yogurt, whole milk;全脂濃稠發酵乳 thick yogurt, whole milk;低脂濃稠發酵乳 thick yogurt, low-fat;脫脂稀釋發酵乳 yogurt drink, skim;中脂調味乳(巧克力) chocolate milk;切片乾酪 sliced cheese;刨絲乾酪 grated cheese;木瓜牛奶 papaya milk;保久羊乳 UHT goat milk
油脂類|橄欖油 olive oil;大豆油 soybean oil;芥花油 canola oil;豬油 lard;奶油(固態,加鹽) butter, salted;白芝麻油 sesame oil;花生油 peanut oil;亞麻仁油 flaxseed oil
糖類|蜂蜜(春蜜) honey;黑砂糖 brown sugar
糕餅點心類|土司 white toast bread;土司(含全穀粉) whole grain toast bread;餐包 dinner roll;菠蘿麵包 pineapple bun;漢堡包 burger bun;可頌 croissant;蘇打餅乾(蔬菜) soda crackers;鳳梨酥 pineapple cake;蛋塔 egg tart;鬆餅 waffle;銅鑼燒 dorayaki;冷藏廣式蘿蔔糕 turnip cake;傳統豆花(未加糖) tofu pudding (douhua), unsweetened;豆花(花生) tofu pudding with peanuts;鮮奶布丁 milk pudding;香草冰淇淋 vanilla ice cream;洋芋片 potato chips;黑巧克力(85%) dark chocolate;牛奶巧克力 milk chocolate;包餡甜麻糬(紅豆) mochi with red bean;車輪餅(紅豆) wheel cake with red bean;蜂蜜蛋糕(原味) castella sponge cake;營養口糧 ration biscuits;仙草凍 grass jelly;原味愛玉凍 aiyu jelly;紅豆牛奶冰棒 red bean milk ice bar;肉鬆麵包 pork floss bun;雪餅 rice crackers
飲料類|運動飲料 sports drink;可樂 cola;珍珠奶茶(去冰,半糖) bubble milk tea, half sugar;珍珠奶茶(去冰,全糖) bubble milk tea, full sugar;鮮奶茶(無糖) fresh milk tea, unsweetened;拿鐵咖啡(無糖) cafe latte, unsweetened;美式咖啡(無糖) americano coffee;綠茶茶湯 green tea, brewed;紅茶茶湯 black tea, brewed;烏龍茶茶湯 oolong tea, brewed;麥茶 barley tea;柳橙汁(100%) orange juice 100%;蘋果汁(100%) apple juice 100%;冬瓜茶 winter melon tea;乳酸飲料 lactic acid drink;汽水(綜合口味) soda pop
堅果及種子類|開心果 pistachios;原味腰果 cashews;生核桃 walnuts;甘扁桃仁(熟) almonds, roasted;原味夏威夷豆 macadamia nuts;原味葵瓜子(去殼) sunflower seeds;去膜花生仁(生) peanuts, raw;黑芝麻粉 black sesame powder;奇亞子 chia seeds;亞麻仁籽 flaxseeds;栗子仁(生) chestnuts;原味榛果 hazelnuts;白芝麻(熟) white sesame, toasted;蓮子 lotus seeds
調味料及香辛料類|花生醬 peanut butter;味噌 miso;醬油 soy sauce;蕃茄醬 tomato ketchup;沙拉醬 mayonnaise salad dressing;無糖黑芝麻醬 black sesame paste, unsweetened;蠔油 oyster sauce
水果類|北蕉平均值 banana;蛋蕉(2023年取樣) baby banana;富士蘋果 fuji apple;芭樂平均值(白肉) guava;紅心芭樂 red guava;柳橙 orange;椪柑 ponkan mandarin;茂谷柑 murcott mandarin;文旦 pomelo (wentan);黃皮葡萄柚 grapefruit;奇異果 kiwifruit, green;金黃奇異果 kiwifruit, gold;草莓 strawberry;藍莓(台灣) blueberries;巨峰葡萄 kyoho grapes;西瓜平均值(紅肉小瓜) watermelon;木瓜平均值 papaya;金鑽鳳梨 pineapple;愛文芒果 mango (Irwin);荔枝平均值 lychee;龍眼 longan;龍眼乾 dried longan;釋迦 sugar apple;鳳梨釋迦 atemoya;蓮霧平均值(粉紅色種) wax apple;楊桃平均值 star fruit;紅龍果(紅肉) dragon fruit, red;紅龍果(白肉) dragon fruit, white;西洋梨平均值 pear (European);豐水梨 asian pear;水蜜桃平均值 peach;櫻桃 cherries;酪梨(綠皮) avocado;百香果(台農一號) passion fruit;檸檬 lemon;葡萄乾 raisins;芒果乾 dried mango;紅棗(乾) dried jujube (red dates);甜柿平均值 persimmon;新疆哈密瓜 hami melon;可可椰子汁平均值 coconut water;山竹 mangosteen;榴槤 durian
蔬菜類|甘藍平均值 cabbage;結球白菜平均值 napa cabbage;青花菜(2021年取樣) broccoli;花椰菜 cauliflower;菠菜 spinach;甘藷葉 sweet potato leaves;蕹菜(土植)(10月取樣) water spinach;小白菜(土植)(10月取樣) bok choy (xiao bai cai);青江菜(土植)(10月取樣) qing jiang cai (baby bok choy);芥藍菜 Chinese kale (gai lan);不結球萵苣平均值 leaf lettuce;蘿蔓萵苣 romaine lettuce;結球萵苣 iceberg lettuce;胡蘿蔔平均值 carrot;白蘿蔔平均值 white radish (daikon);大番茄平均值(紅色系) tomato;小番茄平均值(紅色系) cherry tomato;黃洋蔥 onion;青蔥平均值 spring onion;大蒜 garlic;老薑 ginger;南瓜平均值 pumpkin;冬瓜平均值 winter melon;絲瓜 loofah (sponge gourd);苦瓜(白皮) bitter melon;胡瓜 cucumber;圓茄子 eggplant;甜椒(紅皮) red bell pepper;甜椒平均值(青皮) green bell pepper;綠蘆筍平均值 asparagus;玉米筍 baby corn;綠竹筍 bamboo shoot;茭白筍 water bamboo (jiaobai);牛蒡 burdock root;黃秋葵 okra;綠豆芽 mung bean sprouts;黃豆芽 soybean sprouts;芹菜平均值 celery;韮菜 Chinese chives;紅鳳菜 Okinawan spinach;白莧菜 amaranth greens;豌豆苗 pea shoots;苜蓿芽 alfalfa sprouts;紫色甘藍 red cabbage;綠櫛瓜 zucchini;九層塔 Thai basil
肉類|去皮清肉(肉雞) chicken breast, skinless;里肌肉(肉雞) chicken tenderloin;去皮去骨雞腿(肉雞) chicken thigh, skinless boneless;棒棒腿(肉雞) chicken drumstick;二節翅(肉雞) chicken wing;雞絞肉 ground chicken;雞胗(肉雞) chicken gizzard;雞肝(肉雞) chicken liver;豬大里肌 pork loin;豬小里肌 pork tenderloin;豬後腿瘦肉 lean pork, hind leg;豬絞肉(90％瘦肉率) ground pork, lean;豬絞肉(70％瘦肉率) ground pork, regular;豬去皮腹脇肉 pork belly, skinless;豬肩胛肉 pork shoulder (collar);豬肝 pork liver;豬血 pig blood curd;牛後腿腱子心 beef shank;腓力牛排 beef fillet steak;沙朗牛排 beef sirloin steak;牛肉火鍋片平均值 beef hot pot slices;牛小排平均值 beef short rib;牛肋條 beef rib finger;牛筋 beef tendon;綿羊肉切片 lamb slices;鴨腿 duck leg;鵝肉 goose meat;火雞肉 turkey meat
魚貝類|鯖魚(生) mackerel;鯖魚(煎) mackerel, pan-fried;秋刀魚 pacific saury;虱目魚平均值(去皮) milkfish;虱目魚腹肉(虱目魚肚) milkfish belly;大西洋鮭魚平均值(去皮) atlantic salmon;大西洋鮭魚生魚片 salmon sashimi;台灣鯛魚片(生) tilapia fillet;台灣鯛魚片(清蒸) tilapia fillet, steamed;尼羅口孵非鯽(去皮) tilapia (nile);鮪魚生魚片 tuna sashimi;白帶魚 largehead hairtail (ribbonfish);真鯛平均值(去皮) red sea bream;銀鯧平均值(去皮) silver pomfret;旗魚切片 swordfish steak;鬼頭刀魚片 mahi-mahi fillet;草魚切片 grass carp;日本竹筴魚 horse mackerel;正鰹 skipjack tuna (bonito);柴魚片 bonito flakes;白對蝦平均值 whiteleg shrimp;草蝦仁 tiger prawn, peeled;蝦米 dried shrimp;蝦皮 dried small shrimp;小魚干 dried small fish;魩仔魚 whitebait;文蛤 hard clam;台灣蜆 freshwater clam;真牡蠣平均值 oyster;章魚 octopus;真烏賊平均值 cuttlefish;台灣鎖管 squid;干貝(冷凍) scallop, frozen
藻類|壽司海苔片 sushi nori;紫菜 laver seaweed;海帶平均值 kelp;裙帶菜 wakame
豆類|黃豆 soybeans;青仁黑豆 black soybeans;毛豆仁 edamame;綠豆 mung beans;紅豆 red beans (adzuki);鷹嘴豆 chickpeas;豌豆仁 green peas;豆漿(無糖) soy milk, unsweetened;天貝(黃豆) tempeh;敏豆莢 green beans;甜豌豆莢 sugar snap peas;紅扁豆仁 red lentils;花豆 scarlet runner beans;黃豆粉 soybean flour (kinako)
菇類|香菇平均值 shiitake mushroom;乾香菇平均值 dried shiitake;杏鮑菇平均值 king oyster mushroom;金針菇 enoki mushroom;鴻喜菇 shimeji mushroom;秀珍菇 oyster mushroom;洋菇 button mushroom;木耳 wood ear fungus;銀耳 white fungus (snow fungus);舞菇 maitake mushroom;猴頭菇 lion's mane mushroom`;
// everyday names a player uses for the food ("eggs", 地瓜, 高麗菜), so a pantry item or a question finds the record
const CANON = { 白飯: "rice, 米飯, 飯", 糙稉米平均值: "糙米", 燕麥片: "oats, oatmeal, 燕麥", 甜玉米: "corn, 玉米", 馬鈴薯: "potatoes, 洋芋", 黃肉甘藷: "sweet potatoes, 地瓜, 番薯", 紅肉甘藷: "地瓜",
  白饅頭: "饅頭", 乾麵條: "noodles, 麵, 麵條", 細米粉: "米粉", 冷凍烏龍麵: "烏龍麵", 通心麵: "pasta, 義大利麵", "熟水餃(高麗菜水餃)": "dumplings, 水餃", 糯米飯糰: "飯糰", "三角飯糰(肉鬆)": "onigiri", 火腿蛋三明治: "sandwich, 三明治",
  傳統豆腐: "tofu, 豆腐, 板豆腐", 嫩豆腐: "豆腐", 小方豆干: "豆干", 豆漿: "soy milk, 豆漿", 雞蛋平均值: "eggs, egg, 雞蛋, 蛋", 雞水煮蛋: "水煮蛋", "荷包蛋(不加油)": "荷包蛋", 全脂鮮乳平均值: "milk, 牛奶, 鮮奶",
  低脂鮮乳: "低脂牛奶", 全脂凝態發酵乳: "yogurt, yoghurt, 優格", 全脂濃稠發酵乳: "優格, 優酪乳", 切片乾酪: "cheese, 起司, 乳酪", 土司: "bread, toast, 吐司, 麵包", "土司(含全穀粉)": "全麥吐司",
  北蕉平均值: "bananas, 香蕉", 富士蘋果: "apples, 蘋果", 柳橙: "oranges, 柳丁", 奇異果: "kiwi, 奇異果", "芭樂平均值(白肉)": "芭樂", 愛文芒果: "mango, 芒果", 巨峰葡萄: "grapes, 葡萄",
  "西瓜平均值(紅肉小瓜)": "西瓜", 木瓜平均值: "木瓜", "酪梨(綠皮)": "酪梨", 甘藍平均值: "高麗菜", 結球白菜平均值: "大白菜", "青花菜(2021年取樣)": "綠花椰菜, 花椰菜", 花椰菜: "白花椰菜", 胡蘿蔔平均值: "carrots, 紅蘿蔔",
  "大番茄平均值(紅色系)": "tomatoes, 番茄, 蕃茄", 黃洋蔥: "onions, 洋蔥", 甘藷葉: "地瓜葉", "蕹菜(土植)(10月取樣)": "空心菜", 南瓜平均值: "南瓜", 香菇平均值: "mushrooms, 香菇", 毛豆仁: "毛豆", "去皮清肉(肉雞)": "chicken, 雞胸肉, 雞胸, 雞肉",
  "去皮去骨雞腿(肉雞)": "chicken thighs, 雞腿", "二節翅(肉雞)": "chicken wings, 雞翅", 豬大里肌: "pork, 豬肉, 豬里肌", "豬絞肉(70％瘦肉率)": "絞肉", 牛後腿腱子心: "beef, 牛肉, 牛腱", "大西洋鮭魚平均值(去皮)": "salmon, 鮭魚",
  "鯖魚(生)": "鯖魚", "台灣鯛魚片(生)": "fish, 魚, 鯛魚, 吳郭魚", 鮪魚生魚片: "tuna, 鮪魚", 白對蝦平均值: "shrimp, prawns, 蝦, 蝦子", 真牡蠣平均值: "oysters, 蚵仔, 牡蠣", 花生醬: "花生醬", 原味腰果: "nuts",
  黃豆: "黃豆, 大豆", 紅豆: "紅豆", "切片火腿(豬肉)": "ham, 火腿", 香腸: "sausages", 運動飲料: "運動飲料" };
const GROUP_EN = { 穀物類: "grains", 澱粉類: "starchy roots and tubers", 加工調理食品及其他類: "prepared and processed foods", 蛋類: "eggs", 乳品類: "dairy", 油脂類: "fats and oils", 糖類: "sugars",
  糕餅點心類: "bakery and snacks", 飲料類: "drinks", 堅果及種子類: "nuts and seeds", 調味料及香辛料類: "condiments", 水果類: "fruit", 蔬菜類: "vegetables", 肉類: "meat and poultry",
  魚貝類: "fish and seafood", 藻類: "seaweed", 豆類: "legumes and beans", 菇類: "mushrooms" };

function* csvRows(t) {
  let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; } else if (c === "\n") { row.push(f.replace(/\r$/, "")); yield row; row = []; f = ""; } else f += c;
  }
  if (f || row.length) { row.push(f); yield row; }
}
function importTfda(csv) {
  const want = new Map();
  for (const line of FOODS.split("\n")) { const [group, list] = line.split("|"); for (const x of list.split(";")) { const i = x.search(/ [a-zA-Z]/); want.set(x.slice(0, i), { group, en: x.slice(i + 1) }); } }
  const it = csvRows(fs.readFileSync(csv, "utf8").replace(/^﻿/, "")), head = it.next().value, col = (n) => head.indexOf(n);
  const [cName, cGroup, cItem, cVal, cAlias] = ["樣品名稱", "食品分類", "分析項", "每100克含量", "俗名"].map(col);
  const got = new Map(), KEY = { 熱量: "kcal", 粗蛋白: "protein", 總碳水化合物: "carbs", 粗脂肪: "fat", 膳食纖維: "fibre" };
  for (const r of it) {
    const name = r[cName]?.trim(); if (!want.has(name) || want.get(name).group !== r[cGroup]) continue;
    const k = KEY[r[cItem]]; if (!k) continue;
    const rec = got.get(name) ?? { zh: name.replace(/\((土植|\d+月取樣|\d{4}年取樣)\)/g, "").replace("平均值", ""), en: want.get(name).en, group: r[cGroup], groupEn: GROUP_EN[r[cGroup]], alias: r[cAlias] || "", canon: CANON[name] || "" };
    rec[k] = +(+r[cVal]).toFixed(k === "kcal" ? 0 : 1) || 0; got.set(name, rec);
  }
  const missing = [...want.keys()].filter((n) => !got.has(n));
  if (missing.length) console.log("not in the dataset:", missing.join(", "));
  const records = [...want.keys()].filter((n) => got.has(n)).map((n) => got.get(n));
  fs.writeFileSync(path.join(rag.DIR, "tfda_foods.json"), JSON.stringify({
    title: "Taiwan FDA food nutrient composition, common foods",
    source: "Taiwan Food and Drug Administration, 食品營養成分資料集 (Food Nutrient Composition Database), Government Open Data License v1; values per 100 g edible portion; English names by ShuttleCoach",
    url: "https://data.gov.tw/dataset/8543", records }, null, 0).replace(/\},\{/g, "},\n{"));
  console.log(`wrote tfda_foods.json: ${records.length} foods`);
}

// ---------------------------------------------------------------- main
if (arg[0] === "--import-bwf") { importBwf(arg[1], arg[2]); process.exit(0); }
if (arg[0] === "--import-tfda") { importTfda(arg[1]); process.exit(0); }
const t0 = Date.now();
if (arg[0] !== "--check") {
  const n = await rag.embedMissing({ log: (s) => process.stdout.write(`\r${s}   `) });
  console.log(`${n ? "\n" : ""}embedded ${n} new or changed chunks in ${((Date.now() - t0) / 1000).toFixed(1)} s (${process.env.EMBED_URL || "default EMBED_URL"})`);
}
const s = rag.stats();
console.log(`corpus: ${s.chunks} chunks, ${s.embedded} with vectors, ${s.foods} food records, ${s.findings} research findings (searched at query time)`);
for (const [t, v] of Object.entries(s.types)) console.log(`  ${t.padEnd(9)} ${String(v.docs).padStart(3)} docs ${String(v.chunks).padStart(4)} chunks ${String(v.tokens).padStart(6)} tokens (about ${Math.round(v.tokens / v.chunks)} per chunk)`);
const sizes = rag.chunks().map((c) => c.tokens).sort((a, b) => a - b);
console.log(`chunk tokens: min ${sizes[0]}, median ${sizes[sizes.length >> 1]}, max ${sizes.at(-1)}`);
