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
    endAuctionSession,
    ensureDb,
    getItemById,
    getMemberBalance,
    listMemberBalanceLedger,
    placeBid,
    settleMemberBalance,
    startAuctionSession,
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

  assert.equal(
    applyWinnerBalance({
      memberId: payer.id,
      auctionSessionId: sale.id,
      itemId: first.id,
      price: 400,
    }),
    0,
  );
  assert.equal(getItemById(first.id)?.balanceApplied, null);
  assert.equal(getMemberBalance(payer.id)?.amount, 475);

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
  assert.equal(getMemberBalance(payer.id)?.amount, 665);
  settleMemberBalance(payer.id, "管理员");
  assert.equal(getMemberBalance(payer.id)?.amount, 0);

  const ledger = listMemberBalanceLedger(payer.id);
  const signed = ledger.map((entry) => `${entry.kind}:${entry.amount}`);
  assert.ok(signed.includes("dividend:475"));
  assert.ok(signed.includes("dividend:190"));
  assert.ok(signed.includes("settle:-665"));
  assert.equal(
    ledger.filter((entry) => entry.kind === "offset").length,
    0,
  );
  assert.equal(
    Math.round(
      ledger.reduce((sum, entry) => sum + entry.amount, 0) * 100,
    ) / 100,
    0,
  );
  const otherLedger = listMemberBalanceLedger(other.id);
  assert.deepEqual(
    otherLedger.map((entry) => entry.amount),
    [475],
  );
  assert.equal(otherLedger[0]?.title, "拍卖分红转入");
  assert.equal(otherLedger[0]?.items[0]?.itemName, "分红刃");

  const live = createDraftSession({
    taxRate: 0.05,
    durationMinutes: 30,
  });
  const lot = createAuctionItem({
    sessionId: live.id,
    name: "当场分红",
    quality: "gold",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [payer.id, other.id],
  });
  startAuctionSession(live.id, { forceNow: true });
  placeBid({
    sessionId: live.id,
    itemId: lot.id,
    memberId: payer.id,
    amount: 100,
  });
  endAuctionSession(live.id);
  assert.equal(getItemById(lot.id)?.balanceApplied, null);
  assert.equal(getMemberBalance(payer.id)?.amount, 47.5);
  assert.equal(getMemberBalance(other.id)?.amount, 522.5);

  console.log("check-balance-pay: ok");
}

main();
