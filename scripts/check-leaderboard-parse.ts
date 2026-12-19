import assert from "node:assert/strict";
import {
  extractClickedCombatPower,
  extractCombatPower,
  extractDetectedName,
  isPlausibleNameCandidate,
  parseCombatPowerScreenshot,
} from "../src/lib/leaderboard/parse";
import {
  NAME_CLICK_CROP,
  NAME_CLICK_CROP_WIDE,
  POWER_CLICK_CROP,
  POWER_CLICK_CROP_WIDE,
} from "../src/lib/leaderboard/regions";
import {
  fitOcrSize,
  nameCropOutputSize,
  nameGlyphBoundsRatio,
  nameGlyphScore,
  powerDigitBounds,
  powerDigitInk,
} from "../src/lib/leaderboard/preprocess";

assert.equal(NAME_CLICK_CROP.w, POWER_CLICK_CROP.w * 2);
assert.equal(NAME_CLICK_CROP.h, POWER_CLICK_CROP.h * 2);
assert.equal(NAME_CLICK_CROP_WIDE.w, POWER_CLICK_CROP_WIDE.w * 2);
assert.equal(NAME_CLICK_CROP_WIDE.h, POWER_CLICK_CROP_WIDE.h * 2);

assert.equal(isPlausibleNameCandidate("CT", "唐小虎"), false);
assert.equal(extractDetectedName("唐小虎", "唐小虎").matched, true);
assert.equal(extractDetectedName("入多避胡证基于双生1", "唐小虎").matched, false);
assert.equal(extractDetectedName("周杰伦", "周杰伦").matched, true);
assert.equal(extractDetectedName("杰伦", "周杰伦").matched, true);
assert.equal(extractDetectedName("周 杰 伦", "周杰伦").matched, true);
assert.equal(extractDetectedName("洛丶洛", "洛丶洛").matched, true);
assert.equal(extractDetectedName("洛、洛", "洛丶洛").matched, true);
assert.equal(extractDetectedName("洛·洛", "洛丶洛").matched, true);
assert.equal(extractDetectedName("洛洛", "洛丶洛").matched, true);
assert.equal(extractDetectedName("和洛", "洛丶洛").matched, true);
assert.equal(extractDetectedName("和洛", "唐小龙").matched, false);
assert.equal(extractDetectedName("洛丶洛", "唐小龙").matched, false);

assert.equal(extractDetectedName("飞飞", "飞飞").matched, true);
assert.equal(extractDetectedName("习习", "飞飞").matched, true);
assert.equal(extractDetectedName("飞", "飞飞").matched, true);
assert.equal(extractDetectedName("习", "飞飞").matched, true);
assert.equal(extractDetectedName("习习", "洛洛").matched, false);
assert.equal(extractDetectedName("人人", "飞飞").matched, false);
assert.equal(extractDetectedName("疏汉", "飞飞").matched, false);

assert.equal(extractDetectedName("抖音绵羊", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("封音碑羊", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("持音理羊", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("持音理苹", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("村音理年", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("抖凋理午", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("音羊", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("料音绵症", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("抖音羊", "抖音绵羊").matched, true);
assert.equal(extractDetectedName("封音碑羊", "唐小虎").matched, false);
assert.equal(extractDetectedName("音羊", "唐小虎").matched, false);

assert.equal(extractCombatPower("能力值 47176"), 47176);
assert.equal(extractCombatPower("战斗力 4776"), 4776);
assert.equal(extractClickedCombatPower("13293"), 13293);
assert.equal(extractClickedCombatPower("9348"), 9348);
assert.equal(extractClickedCombatPower("123"), null); // too short
assert.equal(extractClickedCombatPower("战斗力 ⚔️ 9348"), 9348);
assert.equal(extractClickedCombatPower("2749274 13270"), 13270);
assert.equal(extractClickedCombatPower("X17164"), 17164);
assert.equal(extractClickedCombatPower("战斗力×17164"), 17164);
assert.equal(extractClickedCombatPower("斗力\n17164"), 17164);
// A dropped leading digit must not beat the longer run.
assert.equal(extractClickedCombatPower("17164 7164"), 17164);
assert.equal(extractDetectedName("高院陈清泉", "高院陈清泉").matched, true);
assert.equal(extractDetectedName("洒洒洪水啦\n高院陈清泉", "高院陈清泉").matched, true);
assert.equal(extractDetectedName("洒洒洪水啦", "高院陈清泉").matched, false);
assert.equal(extractDetectedName("2高院陈清泉", "高院陈清泉").matched, true);

assert.equal(powerDigitInk(210, 212, 214), true);
assert.equal(powerDigitInk(220, 90, 30), false);
{
  const w = 40;
  const h = 16;
  const plate = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const digit = y >= 4 && y <= 11 && x >= 8 && x <= 30;
      plate[i] = digit ? 210 : 220;
      plate[i + 1] = digit ? 212 : 80;
      plate[i + 2] = digit ? 214 : 20;
      plate[i + 3] = 255;
    }
  }
  const digits = powerDigitBounds(plate, w, h);
  assert.ok(digits);
  assert.ok(digits.x > 0);
  assert.ok(digits.y > 0);
  assert.ok(digits.x + digits.w < w);
  assert.ok(digits.y + digits.h <= h);
}

const needClick = parseCombatPowerScreenshot(
  { nameText: "", powerTop: 4776 },
  "唐小虎",
);
assert.equal(needClick.ok, false);
assert.match(String(needClick.error), /框选/);

const ok = parseCombatPowerScreenshot(
  { nameText: "唐小虎", powerTop: 4776 },
  "唐小虎",
);
assert.equal(ok.ok, true);
assert.equal(ok.combatPower, 4776);

const missingPower = parseCombatPowerScreenshot(
  { nameText: "唐小虎", powerTop: null },
  "唐小虎",
);
assert.equal(missingPower.ok, false);
assert.match(String(missingPower.error), /战斗力|战力/);

const tooShort = parseCombatPowerScreenshot(
  { nameText: "唐小虎", powerTop: 999 },
  "唐小虎",
);
assert.equal(tooShort.ok, false);

// Decorative prefix/suffix is fine when the Chinese matches.
assert.equal(
  extractDetectedName("O哈哈哈O中院陈清泉", "中院陈清泉").matched,
  true,
);
assert.equal(
  extractDetectedName("中院陈清泉O哈哈哈O", "中院陈清泉").matched,
  true,
);
assert.equal(extractDetectedName("哈哈哈", "中院陈清泉").matched, false);

// Mixed Chinese + English, case-insensitive. English must be present.
assert.equal(extractDetectedName("双PVC", "双PVC").matched, true);
assert.equal(extractDetectedName("双pvc", "双PVC").matched, true);
assert.equal(extractDetectedName("双Pvc", "双pvc").matched, true);
assert.equal(extractDetectedName("O哈哈哈O双pvc", "双PVC").matched, true);
assert.equal(extractDetectedName("双", "双PVC").matched, false);
assert.equal(extractDetectedName("双ABC", "双PVC").matched, false);
assert.equal(extractDetectedName("PVC", "pvc").matched, true);
assert.equal(extractDetectedName("双", "pvc").matched, false);
assert.equal(extractDetectedName("双ＰＶＣ", "双pvc").matched, true);
assert.equal(extractDetectedName("Boss", "boss").matched, true);
assert.equal(extractDetectedName("boss", "Boss").matched, true);
assert.equal(extractDetectedName("b0ss", "Boss").matched, false);

// Saturated cyan HUD names (飞飞 / 抖音绵羊) must score as ink.
assert.ok(nameGlyphScore(16, 123, 242) >= 16);
assert.ok(nameGlyphScore(9, 125, 252) >= 16);
assert.ok(nameGlyphScore(3, 112, 250) >= 16);
// Near-white combat slashes must not.
assert.equal(nameGlyphScore(230, 230, 232), 0);
assert.equal(nameGlyphScore(236, 236, 233), 0);

// A loose box on a phone photo or a desktop screenshot is shrunk
// before it is sent. A tight box stays as drawn.
assert.deepEqual(fitOcrSize(1600, 800, 480, 140), { width: 280, height: 140 });
assert.deepEqual(fitOcrSize(120, 40, 480, 140), { width: 120, height: 40 });
assert.deepEqual(fitOcrSize(900, 80, 720, 220), { width: 720, height: 64 });

// A short world nameplate grows, but never past 4× or 720×220.
assert.deepEqual(nameCropOutputSize(80, 18), {
  width: 320,
  height: 72,
  scale: 4,
});
assert.deepEqual(nameCropOutputSize(30, 10), {
  width: 120,
  height: 40,
  scale: 4,
});
// The boxed nameplate in a 1024-wide shot is about this size.
assert.deepEqual(nameCropOutputSize(110, 45), {
  width: 440,
  height: 180,
  scale: 4,
});
// A square that already has room grows only until the plate cap.
const square = nameCropOutputSize(100, 100);
assert.equal(square.width, 220);
assert.equal(square.height, 220);
assert.ok(Math.abs(square.scale - 2.2) < 1e-9);
// A loose box shrinks onto the same plate the server will accept.
const loose = nameCropOutputSize(2000, 800);
assert.equal(loose.height, 220);
assert.ok(loose.width <= 720);
assert.ok(loose.scale < 1);

// Blue glyphs stay; the orange bar under a nameplate does not.
const plateW = 24;
const plateH = 16;
const plate = new Uint8ClampedArray(plateW * plateH * 4);
for (let y = 0; y < plateH; y += 1) {
  for (let x = 0; x < plateW; x += 1) {
    const i = (y * plateW + x) * 4;
    const blue = y >= 3 && y <= 10 && x >= 4 && x <= 18;
    plate[i] = blue ? 16 : 220;
    plate[i + 1] = blue ? 140 : 120;
    plate[i + 2] = blue ? 240 : 40;
    plate[i + 3] = 255;
  }
}
const bounds = nameGlyphBoundsRatio(plate, plateW, plateH);
assert.ok(bounds);
assert.ok(bounds.y > 0);
assert.ok(bounds.y + bounds.h < 1);

console.log("leaderboard click-name redesign checks passed");
