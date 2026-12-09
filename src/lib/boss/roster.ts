/**
 * Guild boss definitions. Applied once on server start (see boss_roster_v1):
 * existing rows are deleted and replaced with this list.
 * Countdown times are not copied from a screenshot; members set them by
 * recording a kill or the next refresh. World bosses are the exception:
 * they auto-cycle at a fixed Beijing clock.
 */

export type BossRosterEntry = {
  name: string;
  spawnRate: number;
  intervalHours: number;
  dropsNote: string;
  /** Beijing HH:MM. Next spawn is the next occurrence of this clock. */
  spawnClock?: string;
};

const DROPS = "可查询掉落物";
const WORLD = "自动循环，存活 10 分钟";

export const BOSS_ROSTER: readonly BossRosterEntry[] = [
  { name: "奥尔芬", spawnRate: 33, intervalHours: 24, dropsNote: DROPS },
  { name: "忘却之镜", spawnRate: 100, intervalHours: 11, dropsNote: DROPS },
  { name: "黑色蕾尔莉", spawnRate: 100, intervalHours: 12, dropsNote: DROPS },
  { name: "寇伦", spawnRate: 100, intervalHours: 12, dropsNote: DROPS },
  { name: "塔金", spawnRate: 33, intervalHours: 8, dropsNote: DROPS },
  { name: "安库拉", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "特论巴", spawnRate: 50, intervalHours: 7, dropsNote: DROPS },
  { name: "采尔图巴", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "布赖卡", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "赛鲁", spawnRate: 33, intervalHours: 12, dropsNote: DROPS },
  { name: "核心基座", spawnRate: 33, intervalHours: 10, dropsNote: DROPS },
  { name: "突变克鲁玛", spawnRate: 100, intervalHours: 8, dropsNote: DROPS },
  { name: "巨蚁女王", spawnRate: 33, intervalHours: 6, dropsNote: DROPS },
  { name: "猛龙兽", spawnRate: 33, intervalHours: 12, dropsNote: DROPS },
  { name: "希瑟雷蒙", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "克拉奇", spawnRate: 100, intervalHours: 8, dropsNote: DROPS },
  { name: "兰多勒", spawnRate: 100, intervalHours: 9, dropsNote: DROPS },
  { name: "瓦柏", spawnRate: 50, intervalHours: 12, dropsNote: DROPS },
  {
    name: "世界BOSS·11:59",
    spawnRate: 100,
    intervalHours: 24,
    dropsNote: WORLD,
    spawnClock: "11:59",
  },
  { name: "佩尔利斯", spawnRate: 50, intervalHours: 3, dropsNote: DROPS },
  { name: "巴实那", spawnRate: 50, intervalHours: 4, dropsNote: DROPS },
  { name: "潘纳洛德", spawnRate: 50, intervalHours: 5, dropsNote: DROPS },
  { name: "坦佛斯特", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "魔图拉", spawnRate: 50, intervalHours: 6, dropsNote: DROPS },
  { name: "史坦", spawnRate: 100, intervalHours: 7, dropsNote: DROPS },
  { name: "雷比鲁", spawnRate: 50, intervalHours: 7, dropsNote: DROPS },
  { name: "提米特利斯", spawnRate: 100, intervalHours: 8, dropsNote: DROPS },
  { name: "提米妮尔", spawnRate: 100, intervalHours: 8, dropsNote: DROPS },
  { name: "被污染的克鲁玛", spawnRate: 100, intervalHours: 8, dropsNote: DROPS },
  { name: "卡雷斯", spawnRate: 50, intervalHours: 9, dropsNote: DROPS },
  { name: "贝希莫斯", spawnRate: 100, intervalHours: 9, dropsNote: DROPS },
  { name: "梅杜莎", spawnRate: 100, intervalHours: 10, dropsNote: DROPS },
  { name: "塔拉金", spawnRate: 100, intervalHours: 10, dropsNote: DROPS },
  { name: "凯索思", spawnRate: 50, intervalHours: 10, dropsNote: DROPS },
  { name: "沙勒卡", spawnRate: 100, intervalHours: 10, dropsNote: DROPS },
  { name: "卡坦", spawnRate: 100, intervalHours: 10, dropsNote: DROPS },
  {
    name: "世界BOSS·19:59",
    spawnRate: 100,
    intervalHours: 24,
    dropsNote: WORLD,
    spawnClock: "19:59",
  },
  { name: "潘柴特", spawnRate: 100, intervalHours: 12, dropsNote: DROPS },
  { name: "萨班", spawnRate: 100, intervalHours: 12, dropsNote: DROPS },
];

/** 100% pink, anything lower purple — matches the admin color picker. */
export function bossRosterColor(entry: BossRosterEntry) {
  return entry.spawnRate >= 100 ? "#f472b6" : "#c084fc";
}
