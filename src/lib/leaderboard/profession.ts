export const LEADERBOARD_PROFESSIONS = [
  "单手剑",
  "大剑",
  "双刀",
  "长枪",
  "弓手",
  "法师",
  "魔珠",
  "刺客",
] as const;

export type LeaderboardProfession = (typeof LEADERBOARD_PROFESSIONS)[number];

export function parseLeaderboardProfession(
  value: unknown,
): LeaderboardProfession | null {
  const text = String(value ?? "").trim();
  return (LEADERBOARD_PROFESSIONS as readonly string[]).includes(text)
    ? (text as LeaderboardProfession)
    : null;
}
