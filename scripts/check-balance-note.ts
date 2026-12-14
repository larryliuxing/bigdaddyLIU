import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BALANCE_NOTE_HOLD_LABEL,
  BALANCE_NOTE_TRANSFER_LABEL,
  BALANCE_NOTE_UNSET_LABEL,
  adminBalanceNoteText,
  normalizeBalancePayoutAccount,
  normalizeBalancePayoutNote,
} from "../src/lib/balance/payoutNote";

assert.equal(normalizeBalancePayoutNote("hold"), "hold");
assert.equal(normalizeBalancePayoutNote("transfer"), "transfer");
assert.equal(normalizeBalancePayoutNote("unset"), "unset");
assert.equal(normalizeBalancePayoutNote("nope"), "unset");
assert.equal(normalizeBalancePayoutAccount("  13800138000\n"), "13800138000");
assert.equal(adminBalanceNoteText("unset", null), BALANCE_NOTE_UNSET_LABEL);
assert.equal(adminBalanceNoteText("hold", "ignored"), BALANCE_NOTE_HOLD_LABEL);
assert.equal(
  adminBalanceNoteText("transfer", "wx_king"),
  "支付宝/微信：wx_king（超过二十尽快转账）",
);
assert.equal(adminBalanceNoteText("transfer", "  "), BALANCE_NOTE_TRANSFER_LABEL);

const dbFile = path.join(process.cwd(), "data", "guild.db");
if (fs.existsSync(dbFile)) {
  console.error(
    "check-balance-note: run from an empty directory so it does not touch an existing guild.db",
  );
  process.exit(1);
}

async function main() {
  const { createMember, getMemberBalance, setMemberBalanceNote } = await import(
    "../src/lib/db"
  );
  const member = createMember("备注甲");
  assert.equal(getMemberBalance(member.id)?.payoutNote, "unset");
  assert.equal(getMemberBalance(member.id)?.payoutAccount, null);

  setMemberBalanceNote(member.id, "hold", "should-clear");
  assert.equal(getMemberBalance(member.id)?.payoutNote, "hold");
  assert.equal(getMemberBalance(member.id)?.payoutAccount, null);

  assert.throws(
    () => setMemberBalanceNote(member.id, "transfer", "   "),
    /请填写支付宝账号或微信/,
  );
  assert.throws(
    () => setMemberBalanceNote(member.id, "transfer", "x".repeat(41)),
    /账号太长/,
  );

  setMemberBalanceNote(member.id, "transfer", "  alipay@example.com  ");
  const saved = getMemberBalance(member.id);
  assert.equal(saved?.payoutNote, "transfer");
  assert.equal(saved?.payoutAccount, "alipay@example.com");

  setMemberBalanceNote(member.id, "unset", "alipay@example.com");
  assert.equal(getMemberBalance(member.id)?.payoutNote, "unset");
  assert.equal(getMemberBalance(member.id)?.payoutAccount, null);

  console.log("check-balance-note: ok");
}

main();
