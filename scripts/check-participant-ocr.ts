import assert from "node:assert/strict";
import {
  cleanOcrNameToken,
  findBestMemberForOcrName,
  isNearName,
  pairOcrNamesToMembers,
  scoreNameMatch,
} from "../src/lib/auction/nameMatch";
import { CURRENT_ROSTER_NAMES } from "../src/lib/members/currentRoster";
import { resolveCopyMemberIds } from "../src/components/auction/AddAuctionItemForm";
import {
  isParticipantNameInk,
  isPlausibleName,
  namesFromOcrResult,
  parseParticipantRowName,
  participantNameInkCut,
  nameColumnStripOffsets,
  scalesForNameBox,
} from "../src/lib/auction/participantOcr";

assert.equal(parseParticipantRowName("黄岳民之父 普通 千帆舞"), "黄岳民之父");
assert.equal(parseParticipantRowName("洛、洛 普通 千帆舞"), "洛、洛");
assert.equal(parseParticipantRowName("名称 品级 战盟"), null);
assert.equal(parseParticipantRowName("奥秘盾 普通 洪门"), "奥秘盾");
assert.equal(parseParticipantRowName("小平安 普通 洪门"), "小平安");
assert.equal(parseParticipantRowName("奶牛大王 普通 大兄弟"), "奶牛大王");
assert.equal(parseParticipantRowName("苏北熙 普通 洪门致公堂"), "苏北熙");

assert.equal(cleanOcrNameToken("洛、洛"), "洛、洛");
assert.equal(cleanOcrNameToken("花妖"), "花妖");
assert.equal(cleanOcrNameToken("普通"), null);
assert.equal(cleanOcrNameToken("洪门"), null);
assert.equal(cleanOcrNameToken("奥秘盾普通洪门"), "奥秘盾普通洪门");

const roster = [
  { id: 1, name: "唐小龙" },
  { id: 2, name: "灰豆" },
  { id: 3, name: "花妖" },
  { id: 4, name: "洛、洛" },
  { id: 5, name: "红唇猎客" },
  { id: 6, name: "奥秘盾" },
  { id: 7, name: "小平安" },
  { id: 8, name: "沙特" },
  { id: 9, name: "杰瑞" },
  { id: 10, name: "奶牛大王" },
  { id: 11, name: "苏北熙" },
];

assert.equal(findBestMemberForOcrName("唐小龙", roster)?.id, 1);
assert.equal(findBestMemberForOcrName("灰豆", roster)?.id, 2);
assert.equal(findBestMemberForOcrName("花夭", roster)?.id, 3);
assert.equal(findBestMemberForOcrName("洛洛", roster)?.id, 4);
assert.equal(findBestMemberForOcrName("不存在的人", roster), null);
assert.equal(findBestMemberForOcrName("奥秘盾普通洪门", roster)?.id, 6);
assert.equal(findBestMemberForOcrName("奶牛大王", roster)?.id, 10);

assert.equal(isNearName("花夭", "花妖"), true);
assert.ok(scoreNameMatch("唐小龙", "唐小龙") > scoreNameMatch("唐小", "唐小龙"));

const paired = pairOcrNamesToMembers(
  ["唐小龙", "灰豆", "花夭", "随便谁", "红唇猎客"],
  roster,
);
assert.equal(paired.hits.length, 5);
assert.equal(paired.hits[0].member?.id, 1);
assert.equal(paired.hits[1].member?.id, 2);
assert.equal(paired.hits[2].member?.id, 3);
assert.equal(paired.hits[3].member, null);
assert.equal(paired.hits[4].member?.id, 5);
assert.equal(paired.matched.length, 4);
assert.deepEqual(paired.unrecognized, ["随便谁"]);

const name1 = "\u9468\u9f93\u5dc4\u9f93\u5dc3\u9468";
const name7 = "\u9468\u9f93\u5fbf\u8d1a\u8d1a\u9468";
const name8 = "\u5131\u5131\u5131\u6f0b\u6f0b\u6f0b";
const hyphenRoster = [
  { id: 21, name: `${name1}-\u7070\u8c46` },
  { id: 22, name: `${name8}-\u67aa\u52b2\u597d\u91ce` },
  { id: 23, name: `${name7}-\u60ca\u7075` },
  { id: 24, name: "\u82b1\u5996" },
  { id: 2, name: "\u7070\u8c46" },
];
assert.equal(findBestMemberForOcrName(name1, hyphenRoster)?.id, 21);
assert.equal(findBestMemberForOcrName(name8, hyphenRoster)?.id, 22);
assert.equal(findBestMemberForOcrName(name7, hyphenRoster)?.id, 23);
assert.equal(findBestMemberForOcrName("\u7070\u8c46", hyphenRoster)?.id, 2);
assert.ok(
  scoreNameMatch(name1, `${name1}-\u7070\u8c46`) >
    scoreNameMatch("\u7070\u8c46", `${name1}-\u7070\u8c46`),
);
assert.ok(
  scoreNameMatch(name1, `${name1}-\u7070\u8c46`) >
    scoreNameMatch(name1, `${name7}-\u60ca\u7075`),
);

const hyphenPaired = pairOcrNamesToMembers(
  [name1, name8, "\u82b1\u5996"],
  hyphenRoster,
);
assert.equal(hyphenPaired.hits[0].member?.id, 21);
assert.equal(hyphenPaired.hits[1].member?.id, 22);
assert.equal(hyphenPaired.hits[2].member?.id, 24);
assert.deepEqual(hyphenPaired.unrecognized, []);

const name4 = "\u9468\u8d1a\u8d1a\u8c45\u7216\u5dc3";
const name2 = "\u9468\u8c45\u8d1a\u9468\u8d1a\u5dc4";
assert.equal(scoreNameMatch(name4, `${name4}-\u7070\u8c46`) > 90, true);
assert.equal(scoreNameMatch(name4, `${name2}-\u60ca\u7075`), 0);
assert.equal(findBestMemberForOcrName(name4, [{ id: 41, name: `${name2}-\u60ca\u7075` }]), null);
assert.equal(
  findBestMemberForOcrName(name4, [{ id: 42, name: `${name4}-\u59d0\u59d0` }])?.id,
  42,
);
const sameOrnatePrefix = [
  { id: 43, name: `${name4}-\u7070\u8c46` },
  { id: 44, name: `${name4}-\u8001\u5b50` },
];
assert.equal(findBestMemberForOcrName(name4, sameOrnatePrefix), null);

const nameMix = "\u9468\u9f93\u9468\u9f93\u8d1a\u7216";
const nameOther = "\u8d1a\u9468\u7216\u9468\u9f93\u7216";
const grayBean = `${nameMix}-\u7070\u8c46`;
const heavenGm = "\u9468\u9f93\u9468\u9f93\u7216\u7216-\u5929\u5802GM";
assert.equal(scoreNameMatch(nameOther, grayBean), 0);
assert.equal(findBestMemberForOcrName(nameOther, [{ id: 31, name: grayBean }]), null);
assert.equal(
  findBestMemberForOcrName(nameMix, [
    { id: 31, name: grayBean },
    { id: 32, name: heavenGm },
  ])?.id,
  31,
);
assert.equal(
  findBestMemberForOcrName(heavenGm.split("-")[0], [
    { id: 31, name: grayBean },
    { id: 32, name: heavenGm },
  ])?.id,
  32,
);

// 3rd + 5th glyphs are enough. Other positions may be a 金/足 miss.
const bob1 = "\u7216\u5fbf\u8d1a\u5dc4\u7932\u882c";
const bob1Clipped = "\u9468\u8d1a\u8d1a\u5dc4\u7932\u5dc4";
const tiantang = "\u9468\u9f93\u9468\u9f93\u7216\u7216";
const tiantangBei = "\u9468\u9f93\u8d1a\u9f93\u7216\u7216";
const hongchun = "\u9468\u5fbf\u9f93\u8e98\u8c45\u5dc3";
const hongchunGold = "\u9468\u5fbf\u9f93\u9468\u8c45\u5dc3";
const ornateRoster = [
  { id: 51, name: `${bob1}-bob1-carry` },
  { id: 52, name: `${tiantang}-\u5929\u5802GM` },
  { id: 53, name: `${hongchun}-\u7ea2\u5507\u730e\u5ba2` },
];
assert.equal(findBestMemberForOcrName(bob1, ornateRoster)?.id, 51);
assert.equal(findBestMemberForOcrName(bob1Clipped, ornateRoster)?.id, 51);
assert.equal(findBestMemberForOcrName(tiantang, ornateRoster)?.id, 52);
assert.equal(findBestMemberForOcrName(tiantangBei, ornateRoster), null);
assert.equal(findBestMemberForOcrName(hongchun, ornateRoster)?.id, 53);
assert.equal(findBestMemberForOcrName(hongchunGold, ornateRoster)?.id, 53);
assert.equal(scoreNameMatch("\u59d0\u59d0\u597d\u5e05\u7684\u5200", `${bob1}-bob1-carry`), 0);

// 老子 is 火 then 龙; 南伊 is 火 then 金. Same opening glyphs, different pair.
const laozi = "\u9468\u9468\u7216\u9468\u9f93\u7216";
const nanyi = "\u9468\u9468\u7216\u9f93\u9468\u9468";
const pairRoster = [
  { id: 61, name: `${laozi}-\u8001\u5b50` },
  { id: 62, name: `${nanyi}-\u5357\u4f0a` },
];
assert.equal(findBestMemberForOcrName(laozi, pairRoster)?.id, 61);
assert.equal(findBestMemberForOcrName(nanyi, pairRoster)?.id, 62);
assert.equal(scoreNameMatch(laozi, pairRoster[1].name), 0);
assert.equal(scoreNameMatch(nanyi, pairRoster[0].name), 0);
assert.equal(findBestMemberForOcrName(laozi[0] + "\u8d1a" + laozi.slice(2), pairRoster)?.id, 61);

// 秒杀的快感 is 贝 then 金. 南伊 is 火 then 金. Same 金 ending, different pair.
const miaosha = "\u9468\u9468\u8d1a\u5fbf\u9468\u9468";
const miaoshaRoster = [
  { id: 61, name: `${laozi}-\u8001\u5b50` },
  { id: 62, name: `${nanyi}-\u5357\u4f0a` },
  { id: 63, name: `${miaosha}-\u79d2\u6740\u7684\u5feb\u611f` },
  { id: 53, name: `${hongchun}-\u7ea2\u5507\u730e\u5ba2` },
];
assert.equal(findBestMemberForOcrName(miaosha, miaoshaRoster)?.id, 63);
assert.equal(findBestMemberForOcrName(hongchun, miaoshaRoster)?.id, 53);
assert.equal(scoreNameMatch(miaosha, `${nanyi}-\u5357\u4f0a`), 0);
assert.equal(scoreNameMatch(nanyi, `${miaosha}-\u79d2\u6740\u7684\u5feb\u611f`), 0);
assert.equal(scoreNameMatch(miaosha, `${hongchun}-\u7ea2\u5507\u730e\u5ba2`), 0);

// 乐哥-天刀-惊灵. Third and fifth are both 贝. A 人 or 金 in the third slot must not match.
const yuege = "\u9468\u8c45\u8d1a\u9468\u8d1a\u5dc4";
const yueMember = `${yuege}-\u4e50\u54e5-\u5929\u5200-\u60ca\u7075`;
const yueRoster = [{ id: 71, name: yueMember }];
assert.equal(findBestMemberForOcrName(yuege, yueRoster)?.id, 71);
assert.equal(findBestMemberForOcrName("\u4e50\u54e5", yueRoster)?.id, 71);
assert.equal(findBestMemberForOcrName("\u5929\u5200", yueRoster)?.id, 71);
assert.equal(findBestMemberForOcrName("\u60ca\u7075", yueRoster)?.id, 71);
assert.equal(scoreNameMatch(yuege.slice(0, 2) + "\u9468" + yuege.slice(3), yueMember), 0);
assert.equal(scoreNameMatch("\u9468\u9f93\u5131\u9468\u8d1a\u5dc4", yueMember), 0);

const pasteLines = [
  name1,
  name7,
  "\u6ca7\u7b19\u8e0f\u6b4c",
  "\u5168\u6027\u3001\u79d2\u6740",
];
const fromService = namesFromOcrResult(pasteLines.join("\n"), pasteLines);
assert.ok(fromService.includes(name1));
assert.ok(fromService.includes(name7));
assert.ok(fromService.includes("\u6ca7\u7b19\u8e0f\u6b4c"));
assert.ok(fromService.includes("\u5168\u6027\u3001\u79d2\u6740"));

// Real screenshot samples: charcoal bg vs light-gray names.
assert.equal(isParticipantNameInk(11, 15, 19), false);
assert.equal(isParticipantNameInk(7, 11, 15), false);
assert.equal(isParticipantNameInk(131, 135, 139), true);
assert.equal(isParticipantNameInk(102, 106, 110), true);
assert.equal(isParticipantNameInk(90, 94, 98), true);
// Saturated guild badge should not count as name ink.
assert.equal(isParticipantNameInk(160, 40, 200), false);
assert.equal(cleanOcrNameToken("job"), "job");
assert.equal(cleanOcrNameToken("JOB"), "JOB");
assert.equal(cleanOcrNameToken("bob1"), "bob1");
assert.equal(parseParticipantRowName("job"), "job");
assert.ok(namesFromOcrResult("job\n天刀", ["job", "天刀"]).includes("job"));
assert.ok(namesFromOcrResult("job\n天刀", ["job", "天刀"]).includes("天刀"));

const aliasRoster = [
  { id: 31, name: "job-bob1-carry" },
  { id: 32, name: "天刀" },
];
assert.equal(findBestMemberForOcrName("job", aliasRoster)?.id, 31);
assert.equal(findBestMemberForOcrName("bob1", aliasRoster)?.id, 31);
assert.equal(findBestMemberForOcrName("carry", aliasRoster)?.id, 31);
assert.equal(findBestMemberForOcrName("JOB", aliasRoster)?.id, 31);
assert.equal(findBestMemberForOcrName("天刀", aliasRoster)?.id, 32);

const aliasPaired = pairOcrNamesToMembers(
  ["job", "天刀", "carry"],
  aliasRoster,
);
assert.equal(aliasPaired.hits.find((h) => h.ocrName === "job")?.member?.id, 31);
assert.equal(aliasPaired.hits.find((h) => h.ocrName === "carry")?.member?.id, 31);
assert.equal(aliasPaired.hits.find((h) => h.ocrName === "天刀")?.member?.id, 32);
assert.equal(aliasPaired.matched.length, 2);
assert.deepEqual(aliasPaired.unrecognized, []);

assert.equal(participantNameInkCut(98) < 110, true);
assert.equal(participantNameInkCut(98) < 82, true);

const current = [
  { id: 1, name: "安禾" },
  { id: 2, name: "侃爷" },
  { id: 3, name: "行之" },
  { id: 4, name: "丨念秋丨" },
  { id: 5, name: "金为何物 | 夺金" },
  { id: 6, name: "King爷" },
  { id: 7, name: "老子v" },
  { id: 8, name: "N元素" },
  { id: 9, name: "91、不乖" },
  { id: 10, name: "葬爱丨冷少" },
  { id: 11, name: "ChatGPT" },
  { id: 12, name: "Lau" },
  { id: 13, name: "trhjkj" },
  { id: 14, name: "烧心" },
  { id: 16, name: "天堂GM" },
];

assert.equal(cleanOcrNameToken("安禾丷"), "安禾");
assert.equal(cleanOcrNameToken("安禾ˇˇ"), "安禾");
assert.equal(cleanOcrNameToken("侃爷''"), "侃爷");
assert.equal(cleanOcrNameToken("King爷"), "King爷");
assert.equal(cleanOcrNameToken("老子v"), "老子v");
assert.equal(cleanOcrNameToken("N元素"), "N元素");
assert.equal(cleanOcrNameToken("91、不乖"), "91、不乖");
assert.equal(cleanOcrNameToken("金为何物 | 夺金"), "金为何物|夺金");
assert.equal(cleanOcrNameToken("I念秋I"), "I念秋I");
assert.equal(cleanOcrNameToken("ChatGPT"), "ChatGPT");
assert.equal(cleanOcrNameToken("天堂GM"), "天堂GM");
assert.equal(parseParticipantRowName("金为何物 | 夺金"), "金为何物|夺金");
assert.equal(parseParticipantRowName("91、不乖 普通 洪门"), "91、不乖");
assert.equal(isPlausibleName("King爷"), true);
assert.equal(isPlausibleName("队伍1"), false);
assert.equal(findBestMemberForOcrName("安禾丷", current)?.id, 1);
assert.equal(findBestMemberForOcrName("安禾ˇˇ", current)?.id, 1);
assert.equal(findBestMemberForOcrName("侃爷''", current)?.id, 2);
assert.equal(findBestMemberForOcrName("行之丶", current)?.id, 3);
assert.equal(findBestMemberForOcrName("I念秋I", current)?.id, 4);
assert.equal(findBestMemberForOcrName("|念秋|", current)?.id, 4);
assert.equal(findBestMemberForOcrName("1念秋I", current)?.id, 4);
assert.equal(findBestMemberForOcrName("念秋I", current)?.id, 4);
assert.equal(findBestMemberForOcrName("葬爱冷少", current)?.id, 10);
assert.equal(findBestMemberForOcrName("金为何物 | 夺金", current)?.id, 5);
assert.equal(findBestMemberForOcrName("金为何物|夺金", current)?.id, 5);
assert.equal(findBestMemberForOcrName("King爷", current)?.id, 6);
assert.equal(findBestMemberForOcrName("老子v", current)?.id, 7);
assert.equal(findBestMemberForOcrName("N元素", current)?.id, 8);
assert.equal(findBestMemberForOcrName("91、不乖", current)?.id, 9);
assert.equal(findBestMemberForOcrName("91不乖", current)?.id, 9);
assert.equal(findBestMemberForOcrName("葬爱丨冷少", current)?.id, 10);
assert.equal(findBestMemberForOcrName("葬爱|冷少", current)?.id, 10);
assert.equal(findBestMemberForOcrName("chatgpt", current)?.id, 11);
assert.equal(findBestMemberForOcrName("天堂GM", current)?.id, 16);
assert.equal(findBestMemberForOcrName("Lau", current)?.id, 12);
assert.equal(findBestMemberForOcrName("trhjkj", current)?.id, 13);
assert.equal(findBestMemberForOcrName("烧心", current)?.id, 14);
assert.equal(
  findBestMemberForOcrName("烧心", [
    { id: 14, name: "烧心" },
    { id: 15, name: "烧心的人" },
  ])?.id,
  14,
);

assert.equal(scalesForNameBox(80).length, 1);
assert.equal(scalesForNameBox(80)[0], 1);
assert.ok(scalesForNameBox(18)[0] > 1);
assert.equal(scalesForNameBox(400)[0], 1);
assert.equal(scalesForNameBox(1562)[0], 1);

const shortColumn = nameColumnStripOffsets(800);
assert.equal(shortColumn.length, 1);
assert.equal(shortColumn[0].h, 800);
const longColumn = nameColumnStripOffsets(1562);
assert.equal(longColumn.length, 2);
assert.equal(longColumn[0].y, 0);
assert.ok(longColumn[1].y < 1562);
assert.ok(longColumn[1].y + longColumn[1].h >= 1562);
assert.ok(longColumn[0].y + longColumn[0].h > longColumn[1].y);
const veryLong = nameColumnStripOffsets(4000);
assert.ok(veryLong.length >= 4);
const fortyFive = nameColumnStripOffsets(4826);
assert.ok(fortyFive.length >= 6);
assert.ok(fortyFive[fortyFive.length - 1].y + fortyFive[fortyFive.length - 1].h >= 4826);
const phoneScroll = nameColumnStripOffsets(12000);
assert.ok(phoneScroll[phoneScroll.length - 1].y + phoneScroll[phoneScroll.length - 1].h >= 12000);

const copied = pairOcrNamesToMembers(
  ["安禾丷", "King爷", "I念秋I", "金为何物 | 夺金", "ChatGPT", "队伍1"],
  current,
);
assert.deepEqual(
  copied.matched.map((member) => member.id),
  [1, 6, 4, 5, 11],
);
assert.deepEqual(copied.unrecognized, []);

assert.equal(isNearName("禧戈", "泰戈"), false);
assert.ok(scoreNameMatch("洛落洛洛的洛", "洛洛洛落的洛") > 0);
assert.equal(scoreNameMatch("鎚鎚龍鏽鐵鎚", "洛洛洛落的洛"), 0);

const guild = CURRENT_ROSTER_NAMES.map((name, id) => ({ id, name }));
const party = pairOcrNamesToMembers(
  [
    "叶笑鱼",
    "烧心",
    "抖音糕手乔巴求运",
    "念秋",
    "花妖",
    "灰豆",
    "欧皇哇哇、",
    "民贪赃枉法",
    "洛落洛洛的洛",
    "严厉的军训教官",
    "驭风",
    "禧戈",
    "横行无忌",
    "花落雨",
    "King爷",
    "欧皇酒神、",
    "安禾",
    "奥力给",
    "天堂GM",
    "龍鐵鐵",
    "中院陈清泉",
    "行之",
    "长得帅的混子",
    "武千磨万击还坚劲",
    "老子",
    "我是奶龙",
    "远方风笛",
    "侃爷",
    "平平安安",
    "出金了起床",
    "鐵微",
  ],
  guild,
);
const partyMatched = new Set<string>(party.matched.map((member) => member.name));
for (const name of [
  "叶笑鱼",
  "烧心",
  "抖音糕手乔巴强运",
  "丨念秋丨",
  "灰豆",
  "洛洛洛落的洛",
  "严厉的军训教官",
  "横行无忌",
  "King爷",
  "安禾",
  "奥力给",
  "天堂GM",
  "高院陈清泉",
  "行之",
  "老子v",
  "远方风笛",
  "侃爷",
  "平平安安",
  "出金了起床",
]) {
  assert.ok(partyMatched.has(name), name);
}
assert.equal(partyMatched.has("泰戈"), false);
assert.ok(party.unrecognized.includes("禧戈"));
assert.ok(party.unrecognized.includes("花妖"));
assert.ok(party.unrecognized.includes("驭风"));

const copyRoster = [
  { id: 2, name: "灰豆" },
  { id: 5, name: "烧心" },
  { id: 8, name: "奥力给" },
];
assert.deepEqual(resolveCopyMemberIds(copyRoster, [8, 2, 5]), [8, 2, 5]);
assert.deepEqual(resolveCopyMemberIds(copyRoster, [8, 99], []), [8]);
assert.deepEqual(
  resolveCopyMemberIds(copyRoster, [404], ["奥力给", "灰豆"]),
  [2, 8],
);
assert.deepEqual(resolveCopyMemberIds(copyRoster, [], []), []);

console.log("check-participant-ocr: ok");
