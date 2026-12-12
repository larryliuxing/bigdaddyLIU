import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { advanceMissedSpawn, computeTimerFromNow } from "../src/lib/boss/timer";

const HOUR_MS = 60 * 60 * 1000;
const nowMs = 1_700_000_000_000;

const killed = computeTimerFromNow(2, "killed", nowMs);
assert.equal(killed.lastKillAt, new Date(nowMs).toISOString());
assert.equal(killed.nextSpawnAt, new Date(nowMs + 2 * HOUR_MS).toISOString());

const dueAt = new Date(nowMs + 2 * HOUR_MS).toISOString();
const notSpawned = computeTimerFromNow(6, "not_spawned", nowMs, dueAt);
assert.equal("lastKillAt" in notSpawned, false);
assert.equal(
  notSpawned.nextSpawnAt,
  new Date(nowMs + 8 * HOUR_MS).toISOString(),
);

const stillWaiting = advanceMissedSpawn(dueAt, 6, 10, nowMs);
assert.equal(stillWaiting, null);
const overdueAt = new Date(nowMs - 11 * 60 * 1000).toISOString();
assert.equal(
  advanceMissedSpawn(overdueAt, 2, 10, nowMs),
  new Date(nowMs - 11 * 60 * 1000 + 2 * HOUR_MS).toISOString(),
);
const longOverdue = new Date(nowMs - 5 * HOUR_MS).toISOString();
assert.equal(
  advanceMissedSpawn(longOverdue, 2, 10, nowMs),
  new Date(nowMs - 5 * HOUR_MS + 6 * HOUR_MS).toISOString(),
);

async function main() {
  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "guild-boss-click-"));
  try {
    process.chdir(tempDir);
    const {
      createBoss,
      createMember,
      castBossVote,
      getBossById,
      listBosses,
      setBossVoteNeed,
      updateBoss,
    } = await import("../src/lib/db");

    const memberA = createMember("张三");
    const memberB = createMember("李四");
    const boss = createBoss({
      name: "测试王",
      intervalHours: 2,
    });
    setBossVoteNeed(1);
    assert.equal(boss.lastMark, null);

    const beforeKill = Date.now();
    const kill = castBossVote({
      bossId: boss.id,
      voteType: "killed",
      memberId: memberA.id,
      memberName: memberA.name,
    });
    const afterKill = Date.now();
    assert.equal(kill.passed, true);

    const afterKilled = getBossById(boss.id)!;
    assert.ok(afterKilled.lastKillAt);
    assert.ok(afterKilled.nextSpawnAt);
    const killAt = new Date(afterKilled.lastKillAt!).getTime();
    const nextAt = new Date(afterKilled.nextSpawnAt!).getTime();
    assert.ok(killAt >= beforeKill - 50 && killAt <= afterKill + 50);
    assert.ok(
      Math.abs(nextAt - (killAt + 2 * HOUR_MS)) < 50,
      "killed nextSpawnAt should be now + interval",
    );
    assert.equal(afterKilled.lastMark?.voteType, "killed");
    assert.deepEqual(
      afterKilled.lastMark?.members.map((m) => m.memberName),
      ["张三"],
    );

    const prevKillAt = afterKilled.lastKillAt;
    const miss = castBossVote({
      bossId: boss.id,
      voteType: "not_spawned",
      memberId: memberB.id,
      memberName: memberB.name,
    });
    const afterMiss = Date.now();
    assert.equal(miss.passed, true);

    const afterMissed = getBossById(boss.id)!;
    assert.equal(afterMissed.lastKillAt, prevKillAt);
    const scheduled = new Date(afterKilled.nextSpawnAt!).getTime();
    const missNext = new Date(afterMissed.nextSpawnAt!).getTime();
    assert.ok(
      Math.abs(missNext - (scheduled + 2 * HOUR_MS)) < 50,
      "未刷新 should advance from the due time, not the click",
    );
    assert.ok(missNext > afterMiss + 2 * HOUR_MS);
    assert.equal(afterMissed.lastMark?.voteType, "not_spawned");
    assert.deepEqual(
      afterMissed.lastMark?.members.map((m) => m.memberName),
      ["李四"],
    );

    assert.equal(afterMissed.missGraceMinutes, 10);
    const late = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    updateBoss(boss.id, { nextSpawnAt: late });
    setBossVoteNeed(2);
    castBossVote({
      bossId: boss.id,
      voteType: "not_spawned",
      memberId: memberA.id,
      memberName: memberA.name,
    });
    const held = listBosses(true).find((row) => row.id === boss.id)!;
    assert.equal(held.nextSpawnAt, late, "an open vote blocks the auto mark");

    const quiet = createBoss({ name: "安静王", intervalHours: 2 });
    const quietDue = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    const quietKill = new Date(Date.now() - 2 * HOUR_MS - 11 * 60 * 1000).toISOString();
    updateBoss(quiet.id, { nextSpawnAt: quietDue, lastKillAt: quietKill });
    const marked = listBosses(true).find((row) => row.id === quiet.id)!;
    assert.equal(marked.lastKillAt, quietKill);
    assert.equal(
      marked.nextSpawnAt,
      new Date(new Date(quietDue).getTime() + 2 * HOUR_MS).toISOString(),
    );
    assert.deepEqual(
      marked.lastMark?.members.map((m) => m.memberName),
      ["自动记录未刷新"],
    );
    assert.equal(marked.lastMark?.voteType, "not_spawned");

    const patient = createBoss({
      name: "奥尔芬",
      intervalHours: 4,
      missGraceMinutes: 90,
    });
    const recent = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    updateBoss(patient.id, { nextSpawnAt: recent, missGraceMinutes: 90 });
    const waiting = listBosses(true).find((row) => row.id === patient.id)!;
    assert.equal(waiting.missGraceMinutes, 90);
    assert.equal(waiting.nextSpawnAt, recent);

    updateBoss(patient.id, { enabled: false });
    assert.equal(
      listBosses(false).some((row) => row.id === patient.id),
      false,
    );
    updateBoss(patient.id, { nextSpawnAt: recent, enabled: true });
    assert.equal(
      listBosses(false).some((row) => row.id === patient.id),
      true,
    );
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log("boss click timer checks passed");
}

void main();
