import rosterData from "./roster.json";

/**
 * Guild boss definitions. On server start, if the stored bosses are not this
 * list, every existing boss is deleted and these rows are inserted.
 * World bosses auto-cycle at a fixed Beijing clock.
 */

export type BossRosterEntry = {
  name: string;
  spawnRate: number;
  intervalHours: number;
  dropsNote: string;
  /** Beijing HH:MM. Next spawn is the next occurrence of this clock. */
  spawnClock?: string;
};

export const BOSS_ROSTER: readonly BossRosterEntry[] =
  rosterData as readonly BossRosterEntry[];

/** 100% pink, anything lower purple — matches the admin color picker. */
export function bossRosterColor(entry: BossRosterEntry) {
  return entry.spawnRate >= 100 ? "#f472b6" : "#c084fc";
}

export function bossRosterSignature(
  rows: Array<{
    name: string;
    spawnRate: number;
    intervalHours: number;
    spawnClock?: string | null;
  }>,
) {
  return rows
    .map(
      (row) =>
        `${row.name}|${Number(row.spawnRate)}|${Number(row.intervalHours)}|${row.spawnClock ?? ""}`,
    )
    .join("\n");
}

export function expectedBossRosterSignature() {
  return bossRosterSignature(
    BOSS_ROSTER.map((boss) => ({
      name: boss.name,
      spawnRate: boss.spawnRate,
      intervalHours: boss.intervalHours,
      spawnClock: boss.spawnClock ?? "",
    })),
  );
}
