import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_ROSTER_NAMES } from "../src/lib/members/currentRoster";

async function main() {
  const unique = new Set(CURRENT_ROSTER_NAMES);
  assert.equal(unique.size, CURRENT_ROSTER_NAMES.length);
  assert.equal(CURRENT_ROSTER_NAMES.length, 64);
  assert.equal(
    (CURRENT_ROSTER_NAMES as readonly string[]).includes("trhjkj"),
    false,
  );
  assert.equal(CURRENT_ROSTER_NAMES.includes("灰豆"), true);
  assert.equal(CURRENT_ROSTER_NAMES.includes("91、不乖"), true);
  assert.equal(CURRENT_ROSTER_NAMES.includes("天堂GM"), true);
  assert.equal(CURRENT_ROSTER_NAMES.includes("洛无双"), true);
  for (const name of CURRENT_ROSTER_NAMES) {
    assert.ok(name.trim() === name && name.length >= 2 && name.length <= 24);
  }

  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "guild-roster-"));
  try {
    process.chdir(tempDir);
    const db = await import("../src/lib/db");
    const active = db.listMembers().map((member) => member.name);
    assert.deepEqual([...active].sort(), [...CURRENT_ROSTER_NAMES].sort());

    const kept = db.getMemberByName("烧心");
    assert.ok(kept);
    assert.equal(kept.status, "active");
    db.setMemberPassword(kept.id, "keep-me");

    const exitedSame = db.getMemberByName("安禾");
    assert.ok(exitedSame);
    db.markMemberExited(exitedSame.id);
    assert.equal(db.getMemberByName("安禾")?.status, "exited");

    const old = db.createMember("旧人甲");
    db.setMemberPassword(old.id, "old-pass");
    const wrong = db.createMember("trhjkj");
    db.reapplyCurrentRoster();

    const names = db.listMembers().map((member) => member.name);
    assert.deepEqual([...names].sort(), [...CURRENT_ROSTER_NAMES].sort());
    assert.equal(db.getMemberByName("旧人甲")?.status, "exited");
    assert.equal(db.getMemberByName("trhjkj")?.status, "exited");
    assert.equal(db.getMemberByName("trhjkj")?.id, wrong.id);
    assert.equal(db.verifyMemberPassword(old.id, "old-pass"), false);
    assert.equal(db.getMemberByName("烧心")?.id, kept.id);
    assert.equal(db.verifyMemberPassword(kept.id, "keep-me"), true);
    const restored = db.getMemberByName("安禾");
    assert.equal(restored?.id, exitedSame.id);
    assert.equal(restored?.status, "active");
    assert.equal(db.listMembers().filter((member) => member.name === "烧心").length, 1);

    console.log("check-current-roster: ok");
  } finally {
    process.chdir(originalCwd);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
