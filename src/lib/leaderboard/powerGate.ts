import {
  LEADERBOARD_PROFESSIONS,
  parseLeaderboardProfession,
  type LeaderboardProfession,
} from "./profession";

export type ProfessionThresholds = Record<LeaderboardProfession, number | null>;

export const LEADERBOARD_UPLOAD_CLOSED_MESSAGE =
  "目前时间段禁止上传战力，请在本次拍卖结束分红后更新战力。";

export function emptyProfessionThresholds(): ProfessionThresholds {
  return {
    单手剑: null,
    大剑: null,
    双刀: null,
    长枪: null,
    弓手: null,
    法师: null,
    魔珠: null,
    刺客: null,
  };
}

export function parseProfessionPower(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 1 || rounded > 999999) return null;
  return rounded;
}

export function parseProfessionThresholds(value: unknown): ProfessionThresholds {
  const next = emptyProfessionThresholds();
  if (!value || typeof value !== "object") return next;
  const raw = value as Record<string, unknown>;
  for (const profession of LEADERBOARD_PROFESSIONS) {
    next[profession] = parseProfessionPower(raw[profession]);
  }
  return next;
}

export function professionThresholdsComplete(
  thresholds: ProfessionThresholds,
): boolean {
  return LEADERBOARD_PROFESSIONS.every(
    (profession) => thresholds[profession] != null,
  );
}

/** Qualified when the filter is off. Otherwise power must reach that profession's line. */
export function meetsProfessionPowerLine(input: {
  filterEnabled: boolean;
  profession: string | null | undefined;
  combatPower: number | null | undefined;
  thresholds: ProfessionThresholds;
}): boolean {
  if (!input.filterEnabled) return true;
  const profession = parseLeaderboardProfession(input.profession);
  if (!profession) return false;
  const line = input.thresholds[profession];
  if (line == null) return false;
  const power = Number(input.combatPower);
  if (!Number.isFinite(power)) return false;
  return power >= line;
}
