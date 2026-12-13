import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dbFile = path.join(process.cwd(), "data", "guild.db");
if (fs.existsSync(dbFile)) {
  console.error(
    "check-balance-db: run from an empty directory so it does not touch an existing guild.db",
  );
  process.exit(1);
}

async function main() {
  const {
    calculateDividends,
    createAuctionItem,
    createDraftSession,
    createMember,
    ensureDb,
    getGuildFund,
    getMemberBalance,
    listMemberBalances,
    settleMemberBalance,
  } = await import("../src/lib/db");

  function markSold(itemId: number, price: number) {
    ensureDb()
      .prepare(
        `UPDATE auction_items
         SET status = 'sold', sold_price = ?, current_price = ?, closed_at = datetime('now')
         WHERE id = ?`,
      )
      .run(price, price, itemId);
  }

  function endSession(sessionId: number) {
    ensureDb()
      .prepare(
        `UPDATE auction_sessions SET status = 'ended', ends_at = datetime('now') WHERE id = ?`,
      )
      .run(sessionId);
  }

  const alpha = createMember("余额甲");
  const beta = createMember("余额乙");
  const session = createDraftSession({
    taxRate: 0.05,
    scheduledStart: "2026-12-13T12:00:00.000Z",
  });
  const item = createAuctionItem({
    sessionId: session.id,
    name: "测试刃",
    quality: "blue",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [alpha.id, beta.id],
  });
  markSold(item.id, 1000);
  endSession(session.id);

  const first = calculateDividends(session.id);
  assert.equal(first.fundTax, 50);
  assert.equal(first.report.summary.taxTotal, 50);

  const fund = getGuildFund();
  assert.equal(fund.amount, 50);
  const taxRow = fund.entries.find((entry) =>
    entry.purpose?.startsWith("拍卖税收"),
  );
  assert.ok(taxRow);
  assert.equal(taxRow.amount, 50);
  const taxId = taxRow.id;

  const alphaBal = getMemberBalance(alpha.id);
  const betaBal = getMemberBalance(beta.id);
  assert.equal(alphaBal?.amount, 475);
  assert.equal(betaBal?.amount, 475);
  assert.equal(alphaBal?.sessions.length, 1);
  assert.equal(alphaBal?.sessions[0]?.items[0]?.itemName, "测试刃");

  settleMemberBalance(alpha.id, "管理员");
  assert.equal(getMemberBalance(alpha.id)?.amount, 0);
  assert.equal(getMemberBalance(beta.id)?.amount, 475);
  assert.throws(
    () => settleMemberBalance(alpha.id, "管理员"),
    /没有未结算的分红/,
  );

  markSold(item.id, 2000);
  const second = calculateDividends(session.id);
  assert.equal(second.fundTax, 100);
  const fund2 = getGuildFund();
  assert.equal(fund2.amount, 100);
  assert.equal(fund2.entries.find((entry) => entry.id === taxId)?.amount, 100);
  assert.equal(getMemberBalance(alpha.id)?.amount, 0);
  assert.equal(getMemberBalance(beta.id)?.amount, 950);

  const later = createDraftSession({ taxRate: 0.05 });
  const laterItem = createAuctionItem({
    sessionId: later.id,
    name: "测试甲",
    quality: "green",
    startPrice: 50,
    bidIncrement: 5,
    dividendMemberIds: [alpha.id, beta.id],
  });
  markSold(laterItem.id, 400);
  endSession(later.id);
  const third = calculateDividends(later.id);
  assert.equal(third.fundTax, 20);
  assert.equal(getGuildFund().amount, 120);
  assert.equal(getMemberBalance(alpha.id)?.amount, 190);
  assert.equal(getMemberBalance(beta.id)?.amount, 1140);

  markSold(item.id, 0);
  const cleared = calculateDividends(session.id);
  assert.equal(cleared.fundTax, null);
  assert.equal(getGuildFund().amount, 20);
  assert.equal(getMemberBalance(alpha.id)?.amount, 190);
  assert.equal(getMemberBalance(beta.id)?.amount, 190);

  const listed = listMemberBalances().filter(
    (row) => row.memberId === alpha.id || row.memberId === beta.id,
  );
  assert.equal(listed.length, 2);

  ensureDb()
    .prepare(
      `INSERT INTO member_balance_excluded_sessions (session_id) VALUES (?)`,
    )
    .run(later.id);
  ensureDb()
    .prepare(
      `UPDATE guild_fund_entries SET amount = 999 WHERE source_key = ?`,
    )
    .run(`auction-tax:${later.id}`);
  assert.equal(getMemberBalance(alpha.id)?.amount, 0);
  assert.equal(getMemberBalance(beta.id)?.amount, 0);
  const skipped = calculateDividends(later.id);
  assert.equal(skipped.balanceTracked, false);
  assert.equal(skipped.fundTax, null);
  assert.equal(getGuildFund().amount, 999);
  assert.equal(getMemberBalance(alpha.id)?.amount, 0);
  console.log("check-balance-db: ok");
}

main();
