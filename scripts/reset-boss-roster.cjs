/**
 * Delete every boss in data/guild.db and insert the guild roster.
 * Run from the project root, after dependencies are installed:
 *   npm ci && node scripts/reset-boss-roster.cjs
 */
const fs = require("fs");
const path = require("path");
let Database;
try {
  Database = require("better-sqlite3");
} catch {
  console.error("找不到 better-sqlite3。请先在项目目录执行 npm ci，再运行本脚本。");
  process.exit(1);
}

const roster = require("../src/lib/boss/roster.json");

function beijingYmd(nowMs) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

function addCalendarDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function nextBeijingClockIso(hhmm, nowMs = Date.now()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) throw new Error(`无效的刷新钟点 ${hhmm}`);
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const today = beijingYmd(nowMs);
  const todayIso = new Date(
    `${today}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+08:00`,
  ).toISOString();
  if (new Date(todayIso).getTime() > nowMs) return todayIso;
  const tomorrow = addCalendarDays(today, 1);
  return new Date(
    `${tomorrow}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+08:00`,
  ).toISOString();
}

function colorFor(entry) {
  return entry.spawnRate >= 100 ? "#f472b6" : "#c084fc";
}

const root = process.cwd();
if (!fs.existsSync(path.join(root, "src", "app"))) {
  console.error(`当前目录不是项目根目录：${root}`);
  console.error("请先 cd 到包含 src/app 的目录（pm2 里 guild 的 pm_cwd）。");
  process.exit(1);
}

const dbPath = path.join(root, "data", "guild.db");
if (!fs.existsSync(dbPath)) {
  console.error(`找不到数据库：${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath);
const cols = db.prepare("PRAGMA table_info(bosses)").all();
if (!cols.some((col) => col.name === "spawn_clock")) {
  db.exec("ALTER TABLE bosses ADD COLUMN spawn_clock TEXT");
}

const before = db.prepare("SELECT name FROM bosses ORDER BY sort_order, id").all();
console.log(`删除前 ${before.length} 个：${before.map((row) => row.name).join("、")}`);

const insert = db.prepare(
  `INSERT INTO bosses (
     name, color, spawn_rate, interval_hours,
     last_kill_at, next_spawn_at, drops_note, sort_order, spawn_clock, enabled
   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
);

const run = db.transaction(() => {
  db.pragma("foreign_keys = OFF");
  db.exec(`
    DELETE FROM boss_votes;
    DELETE FROM boss_vote_rounds;
    DELETE FROM bosses;
  `);
  db.pragma("foreign_keys = ON");
  roster.forEach((boss, index) => {
    let lastKillAt = null;
    let nextSpawnAt = null;
    if (boss.spawnClock) {
      nextSpawnAt = nextBeijingClockIso(boss.spawnClock);
      lastKillAt = new Date(
        new Date(nextSpawnAt).getTime() - boss.intervalHours * 60 * 60 * 1000,
      ).toISOString();
    }
    insert.run(
      boss.name,
      colorFor(boss),
      boss.spawnRate,
      boss.intervalHours,
      lastKillAt,
      nextSpawnAt,
      boss.dropsNote,
      index,
      boss.spawnClock || null,
    );
  });
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run("boss_roster_v2", new Date().toISOString());
});

run();
const after = db
  .prepare(
    "SELECT name, spawn_rate, interval_hours FROM bosses ORDER BY sort_order, id",
  )
  .all();
console.log(`删除后 ${after.length} 个：`);
for (const row of after) {
  console.log(`  ${row.name}  ${row.spawn_rate}%  ${row.interval_hours}小时`);
}
if (after.length !== roster.length) {
  console.error("写入数量不对");
  process.exit(1);
}
db.close();
