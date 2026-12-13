import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const dbFile = path.join(process.cwd(), "data", "guild.db");
if (fs.existsSync(dbFile)) {
  console.error(
    "check-balance-pay: run from an empty directory so it does not touch an existing guild.db",
  );
  process.exit(1);
}

async function main() {
  const {
    applyWinnerBalance,
    calculateDividends,
    createAuctionItem,
    createDraftSession,
    createMember,
    ensureDb,
    getItemById,
    getMemberBalance,
    settleMemberBalance,
  } = await import("../src/lib/db");

  const payer = createMember("抵扣甲");
  const other = createMember("分红乙");
  const credit = createDraftSession({
    taxRate: 0.05,
    scheduledStart: "2026-12-20T12:00:00.000Z",
  });
  const creditItem = createAuctionItem({
    sessionId: credit.id,
    name: "分红刃",
    quality: "purple",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [payer.id, other.id],
  });
  ensureDb()
    .prepare(
      `UPDATE auction_items
       SET status = 'sold', sold_price = 1000, current_price = 1000
       WHERE id = ?`,
    )
    .run(creditItem.id);
  ensureDb()
    .prepare(`UPDATE auction_sessions SET status = 'ended' WHERE id = ?`)
    .run(credit.id);
  calculateDividends(credit.id);
  assert.equal(getMemberBalance(payer.id)?.amount, 475);

  const sale = createDraftSession({
    taxRate: 0.05,
    scheduledStart: "2026-12-27T12:00:00.000Z",
  });
  const first = createAuctionItem({
    sessionId: sale.id,
    name: "英雄制作卷轴",
    quality: "pink",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [other.id],
  });
  const second = createAuctionItem({
    sessionId: sale.id,
    name: "英雄制作卷轴",
    quality: "pink",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [other.id],
  });

  const spent = applyWinnerBalance({
    memberId: payer.id,
    auctionSessionId: sale.id,
    itemId: first.id,
    price: 400,
  });
  assert.equal(spent, 400);
  assert.equal(getItemById(first.id)?.balanceApplied, 400);
  assert.equal(getMemberBalance(payer.id)?.amount, 75);

  const rest = applyWinnerBalance({
    memberId: payer.id,
    auctionSessionId: sale.id,
    itemId: second.id,
    price: 400,
  });
  assert.equal(rest, 75);
  assert.equal(getItemById(second.id)?.balanceApplied, 75);
  assert.equal(getMemberBalance(payer.id)?.amount, 0);
  assert.equal(
    applyWinnerBalance({
      memberId: payer.id,
      auctionSessionId: sale.id,
      itemId: second.id,
      price: 400,
    }),
    75,
  );
  assert.equal(getMemberBalance(payer.id)?.amount, 0);

  const old = createDraftSession({ taxRate: 0.05 });
  ensureDb()
    .prepare(
      `INSERT INTO auction_balance_pay_excluded (session_id) VALUES (?)`,
    )
    .run(old.id);
  const oldItem = createAuctionItem({
    sessionId: old.id,
    name: "旧场次",
    quality: "gold",
    startPrice: 10,
    bidIncrement: 5,
    dividendMemberIds: [other.id],
  });
  assert.equal(
    applyWinnerBalance({
      memberId: other.id,
      auctionSessionId: old.id,
      itemId: oldItem.id,
      price: 800,
    }),
    0,
  );
  assert.equal(getItemById(oldItem.id)?.balanceApplied, null);
  assert.equal(getMemberBalance(other.id)?.amount, 475);

  const again = createDraftSession({ taxRate: 0.05 });
  const againItem = createAuctionItem({
    sessionId: again.id,
    name: "再分一把",
    quality: "purple",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [payer.id],
  });
  ensureDb()
    .prepare(
      `UPDATE auction_items SET status = 'sold', sold_price = 200, current_price = 200 WHERE id = ?`,
    )
    .run(againItem.id);
  ensureDb()
    .prepare(`UPDATE auction_sessions SET status = 'ended' WHERE id = ?`)
    .run(again.id);
  calculateDividends(again.id);
  assert.equal(getMemberBalance(payer.id)?.amount, 190);
  settleMemberBalance(payer.id, "管理员");
  assert.equal(getMemberBalance(payer.id)?.amount, 0);

  console.log("check-balance-pay: ok");
}

main();
