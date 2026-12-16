/**
 * Pair OCR participant-name tokens with guild roster members.
 * Used by the admin add-item form (client) and /api/auction/ocr-match.
 */

export type Named = { id: number; name: string };

export type OcrNameHit<T extends Named = Named> = {
  ocrName: string;
  member: T | null;
};

const SKIP_EXACT =
  /^(贡献|贡献度|获得|品级|战盟|名称|普通|守护|参与|参与者|战斗力|能力值|力量|体质|灵巧|敏捷|智力|智慧|洪门|千帆|千帆舞|队伍)$/;

/** Screenshot ornament after 安禾 / 侃爷 / 行之. Not part of the account name. */
const TRAILING_DECOR =
  /[丷ˇˊˋ´ʹˈ′‵'’~～^＾丶〃〻]+$/u;

const DROP_NOISE =
  /[()[\]【】（）<>《》·•.,，。:：;；'"“”‘’\\/=+~`!@#$%^&*\-—–_]/g;

export function stripTrailingNameDecor(name: string) {
  const core = name.replace(TRAILING_DECOR, "");
  return core.length >= 2 ? core : name;
}

/**
 * Treat the vertical bar in 丨念秋丨 / 金为何物 | 夺金 as the same mark,
 * including when OCR reads the bar as I or l next to Chinese.
 */
export function foldNameKey(raw: string) {
  const compact = raw.replace(/\s+/g, "");
  const chars = Array.from(compact);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "|" || ch === "｜" || ch === "丨") {
      out += "丨";
      continue;
    }
    const prev = chars[i - 1] ?? "";
    const next = chars[i + 1] ?? "";
    const touchesCjk =
      /[\u4e00-\u9fff]/.test(prev) || /[\u4e00-\u9fff]/.test(next);
    const prevDigit = /[0-9]/.test(prev);
    const nextDigit = /[0-9]/.test(next);
    if (
      touchesCjk &&
      !prevDigit &&
      !nextDigit &&
      (ch === "I" || ch === "l" || ch === "i" || ch === "1")
    ) {
      out += "丨";
      continue;
    }
    out += ch;
  }
  return stripTrailingNameDecor(out).toLowerCase();
}

function isKeptNameToken(name: string) {
  if (name.length < 2 || name.length > 24) return false;
  if (SKIP_EXACT.test(name) || /^队伍\d+$/.test(name)) return false;
  if (/祭坛|服务器|匿名的勇士/.test(name)) return false;
  if (/^[A-Za-z][A-Za-z0-9]{1,23}$/.test(name)) return true;
  if (/^[\u4e00-\u9fff]{2,24}$/.test(name)) return true;
  if (!/^[\u4e00-\u9fffA-Za-z0-9|｜丨、]+$/.test(name)) return false;
  const cjk = name.replace(/[^\u4e00-\u9fff]/g, "");
  return cjk.length >= 1 && /[A-Za-z0-9|｜丨、]/.test(name);
}

const NAME_SEP = /[-－—–﹣_]/;
const NAME_SEP_ALL = /[-－—–﹣_]/g;

export function compactName(s: string) {
  return s
    .replace(/\s+/g, "")
    .replace(/[、·•.,，。:：;；'"“”‘’|｜]/g, "");
}

export function isLatinNameToken(s: string) {
  return /^[A-Za-z][A-Za-z0-9]{1,15}$/.test(s);
}

/** Roster names are often `花体六字-昵称` or `job-bob1-carry`. */
export function splitRosterName(name: string): {
  prefix: string;
  nickname: string;
  compact: string;
  parts: string[];
} {
  const compact = compactName(name);
  const parts = compact.split(NAME_SEP).filter(Boolean);
  return {
    prefix: parts[0] || compact,
    nickname: parts.slice(1).join(""),
    compact: parts.join(""),
    parts: parts.length ? parts : [compact],
  };
}

export function cleanOcrNameToken(raw: string): string | null {
  const kept = stripTrailingNameDecor(
    raw.replace(/\s+/g, "").replace(DROP_NOISE, ""),
  );
  if (isKeptNameToken(kept)) return kept;
  const stripped = compactName(raw).replace(NAME_SEP_ALL, "");
  if (/^[\u4e00-\u9fff]{2,16}$/.test(stripped)) {
    if (SKIP_EXACT.test(stripped)) return null;
    return stripped;
  }
  if (isLatinNameToken(stripped)) return stripped;
  const cjk = stripped.replace(/[^\u4e00-\u9fff]/g, "");
  if (/^[\u4e00-\u9fff]{2,16}$/.test(cjk) && !SKIP_EXACT.test(cjk)) return cjk;
  const latin = stripped.replace(/[^A-Za-z0-9]/g, "");
  if (isLatinNameToken(latin)) return latin;
  return null;
}

export function charOverlapRatio(a: string, b: string) {
  if (!a || !b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 0;
  const setA = new Set(a);
  let shared = 0;
  for (const ch of b) {
    if (setA.has(ch)) shared += 1;
  }
  return shared / Math.max(a.length, b.length);
}

/** Tolerate minor OCR glyph mistakes against roster names. */
export function isNearName(token: string, name: string) {
  if (!token || !name) return false;
  if (Math.abs(token.length - name.length) > 1) return false;
  const ratio = charOverlapRatio(token, name);
  if (token.length <= 3) {
    if (token.length !== name.length || ratio < 0.5) return false;
    // 禧戈 and 泰戈 share only the last glyph. That is not the same person.
    // A slip on the second glyph, such as 花夭 for 花妖, still counts.
    if (token.length === 2 && token[0] !== name[0]) return false;
    return true;
  }
  return ratio >= 0.6;
}

function isOrnateSix(text: string) {
  return text.length === 6 && /^[\u4e00-\u9fff]{6}$/.test(text);
}

/** Glyphs that only appear in the game's ornate name font. */
const ORNATE_GLYPHS = new Set(
  "鑨龓豅爖贚礲徿巄漋儱巃蠬躘".split(""),
);

/**
 * Roster pairing uses only the 3rd and 5th glyphs. The other four are
 * often a clipped 金 radical, a 足/金 swap, or a new phonetic, and
 * requiring them made a correct member look unrecognized.
 */
function ornatePairKey(text: string): string | null {
  if (!isOrnateSix(text)) return null;
  const third = text[2];
  const fifth = text[4];
  if (!ORNATE_GLYPHS.has(third) || !ORNATE_GLYPHS.has(fifth)) return null;
  return third + fifth;
}

export function scoreNameMatch(ocrName: string, memberName: string): number {
  const token = compactName(ocrName).replace(NAME_SEP_ALL, "");
  const { prefix, nickname, compact, parts } = splitRosterName(memberName);
  if (!token || !compact) return 0;
  if (token === compact) return 100;
  if (token.toLowerCase() === compact.toLowerCase()) return 99;
  const foldedToken = foldNameKey(ocrName);
  const foldedMember = foldNameKey(memberName);
  if (foldedToken.length >= 2 && foldedToken === foldedMember) return 100;
  const tokenBars = foldedToken.replace(/丨/g, "");
  const memberBars = foldedMember.replace(/丨/g, "");
  if (tokenBars.length >= 2 && tokenBars === memberBars) return 96;
  const tokenFold = token.toLowerCase();
  for (const part of parts) {
    if (!part) continue;
    if (isLatinNameToken(token) && part.length < 3) continue;
    if (part === token) return part === prefix ? 94 : 91;
    if (part.toLowerCase() === tokenFold) return part.toLowerCase() === prefix.toLowerCase() ? 93 : 90;
  }
  // Game screenshots only show the ornate 6-glyph prefix.
  if (token === prefix && prefix.length >= 2) return 94;
  if (token === nickname && nickname.length >= 2) return 88;
  // Six-glyph names share radicals. Bag-of-chars overlap would pair
  // 鑨贚贚豅爖巃 with 鑨豅贚鑨贚巄. Only the 3rd and 5th glyphs decide.
  if (isOrnateSix(token) && isOrnateSix(prefix)) {
    const ocrKey = ornatePairKey(token);
    const rosterKey = ornatePairKey(prefix);
    // Ordinary six-character names, such as 洛洛洛落的洛, are not ornate.
    // Only a real ornate pair is decided here. One slipped glyph can still
    // match below.
    if (ocrKey || rosterKey) {
      return ocrKey && rosterKey && ocrKey === rosterKey ? 92 : 0;
    }
  }
  if (
    prefix.length >= 4 &&
    token.length >= 4 &&
    (prefix.startsWith(token) || token.startsWith(prefix))
  ) {
    return 82 + (Math.min(token.length, prefix.length) / Math.max(token.length, prefix.length)) * 10;
  }
  if (token.length >= 2 && compact.toLowerCase().includes(tokenFold)) {
    return 80 + (token.length / compact.length) * 10;
  }
  if (compact.length >= 2 && tokenFold.includes(compact.toLowerCase())) {
    return 78 + (compact.length / token.length) * 10;
  }
  if (prefix.length >= 4 && isNearName(token, prefix)) {
    return 60 + charOverlapRatio(token, prefix) * 25;
  }
  if (isNearName(token, compact)) {
    return 50 + charOverlapRatio(token, compact) * 20;
  }
  return 0;
}

export function findBestMemberForOcrName<T extends Named>(
  ocrName: string,
  members: T[],
): T | null {
  const token = cleanOcrNameToken(ocrName) ?? compactName(ocrName).replace(NAME_SEP_ALL, "");
  if (token.length < 2) return null;
  let best: T | null = null;
  let bestScore = 0;
  let tied = false;
  for (const member of members) {
    const score = scoreNameMatch(token, member.name);
    if (score > bestScore) {
      bestScore = score;
      best = member;
      tied = false;
    } else if (score > 0 && score === bestScore) {
      tied = true;
    }
  }
  if (tied) return null;
  return bestScore > 0 ? best : null;
}

export function pairOcrNamesToMembers<T extends Named>(
  names: string[],
  members: T[],
): {
  hits: OcrNameHit<T>[];
  matched: T[];
  unrecognized: string[];
} {
  const unique: string[] = [];
  for (const raw of names) {
    const token = cleanOcrNameToken(raw);
    if (!token) continue;
    if (!unique.includes(token)) unique.push(token);
  }

  const hits: OcrNameHit<T>[] = unique.map((ocrName) => ({
    ocrName,
    member: findBestMemberForOcrName(ocrName, members),
  }));

  const matchedIds = new Set<number>();
  const matched: T[] = [];
  for (const hit of hits) {
    if (!hit.member || matchedIds.has(hit.member.id)) continue;
    matchedIds.add(hit.member.id);
    matched.push(hit.member);
  }

  const unrecognized = hits
    .filter((hit) => !hit.member)
    .map((hit) => hit.ocrName);

  return { hits, matched, unrecognized };
}
