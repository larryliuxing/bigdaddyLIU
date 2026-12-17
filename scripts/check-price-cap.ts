import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "guild-price-cap-"));
  try {
    process.chdir(tempDir);
    const db = await import("../src/lib/db");
    const { buildRoomState } = await import("../src/lib/auction/room");
    const { ANONYMOUS_BIDDER } = await import("../src/lib/auction/bidderPrivacy");

    const first = db.createMember("出价甲");
    const second = db.createMember("围观乙");
    const third = db.createMember("路过丙");

    const draft = db.createDraftSession({
      scheduledStart: null,
      durationMinutes: 30,
    });
    const pink = db.createAuctionItem({
      sessionId: draft.id,
      name: "特殊粉",
      quality: "special_pink",
      startPrice: 10,
      bidIncrement: 1,
      bidMin: 10,
      bidMax: 80,
      priceCap: 50,
      dividendMemberIds: [first.id, second.id],
    });
    assert.equal(pink.priceCap, null, "特殊粉色不走限价掷点");
    assert.throws(
      () =>
        db.createAuctionItem({
          sessionId: draft.id,
          name: "低了",
          quality: "purple",
          startPrice: 10,
          bidIncrement: 5,
          priceCap: 5,
          dividendMemberIds: [first.id],
        }),
      /限价不能低于起拍价/,
    );

    const session = db.createDraftSession({
      scheduledStart: null,
      durationMinutes: 30,
    });
    const jump = db.createAuctionItem({
      sessionId: session.id,
      name: "限价戒",
      quality: "purple",
      startPrice: 10,
      bidIncrement: 10,
      priceCap: 30,
      dividendMemberIds: [first.id],
    });
    const bump = db.createAuctionItem({
      sessionId: session.id,
      name: "卡限价",
      quality: "gold",
      startPrice: 10,
      bidIncrement: 10,
      priceCap: 25,
      dividendMemberIds: [first.id],
    });
    const timeoutLot = db.createAuctionItem({
      sessionId: session.id,
      name: "无人掷",
      quality: "green",
      startPrice: 10,
      bidIncrement: 5,
      priceCap: 20,
      dividendMemberIds: [first.id],
    });
    const tieLot = db.createAuctionItem({
      sessionId: session.id,
      name: "同分装",
      quality: "purple",
      startPrice: 5,
      bidIncrement: 5,
      priceCap: 5,
      dividendMemberIds: [first.id],
    });
    const filler = db.createAuctionItem({
      sessionId: session.id,
      name: "普通装",
      quality: "green",
      startPrice: 10,
      bidIncrement: 5,
      dividendMemberIds: [first.id],
    });
    assert.equal(filler.priceCap, null);
    assert.equal(jump.priceCap, 30);

    db.startAuctionSession(session.id, { forceNow: true });

    db.placeBid({
      sessionId: session.id,
      itemId: filler.id,
      memberId: first.id,
      amount: 10,
    });
    assert.equal(db.getItemById(filler.id)!.status, "active");

    db.placeBid({
      sessionId: session.id,
      itemId: jump.id,
      memberId: first.id,
      amount: 10,
    });
    assert.throws(
      () =>
        db.placeBid({
          sessionId: session.id,
          itemId: jump.id,
          memberId: second.id,
          amount: 15,
        }),
      /出价至少/,
    );
    assert.throws(
      () =>
        db.placeBid({
          sessionId: session.id,
          itemId: jump.id,
          memberId: second.id,
          amount: 40,
        }),
      /不能高于限价/,
    );
    db.placeBid({
      sessionId: session.id,
      itemId: jump.id,
      memberId: second.id,
      amount: 30,
    });
    const rolling = db.getItemById(jump.id)!;
    assert.equal(rolling.status, "rolling");
    assert.equal(rolling.currentPrice, 30);
    assert.equal(rolling.rollEndsAt, rolling.endsAt);
    assert.ok(
      new Date(rolling.rollEndsAt!).getTime() > Date.now() + 20 * 60 * 1000,
      "限价掷点跟本场结束时间，不是一分钟",
    );
    assert.throws(
      () =>
        db.placeBid({
          sessionId: session.id,
          itemId: jump.id,
          memberId: third.id,
          amount: 30,
        }),
      /已到限价/,
    );

    const low = db.rollPriceCapPoints({
      itemId: jump.id,
      memberId: first.id,
      random: () => 0.39,
    });
    assert.equal(low.points, 40);
    const high = db.rollPriceCapPoints({
      itemId: jump.id,
      memberId: second.id,
      random: () => 0.69,
    });
    assert.equal(high.points, 70);
    assert.throws(
      () =>
        db.rollPriceCapPoints({
          itemId: jump.id,
          memberId: first.id,
          random: () => 0.99,
        }),
      /已经掷出 40/,
    );

    const roomForFirst = buildRoomState(session.id, {
      lite: true,
      viewerMemberId: first.id,
    });
    const seen = roomForFirst.items.find((item) => item.id === jump.id)!;
    assert.equal(seen.myRollPoints, 40);
    assert.equal(seen.highRollPoints, 70);
    assert.deepEqual(seen.rolls ?? [], []);
    const roomForThird = buildRoomState(session.id, {
      lite: true,
      viewerMemberId: third.id,
    });
    const seenByThird = roomForThird.items.find((item) => item.id === jump.id)!;
    assert.equal(seenByThird.myRollPoints, null);
    assert.equal(seenByThird.highRollPoints, 70);
    for (const event of roomForFirst.recentEvents) {
      assert.equal(event.message.includes("出价甲"), false);
      assert.equal(event.message.includes("围观乙"), false);
      assert.equal(event.message.includes("路过丙"), false);
    }
    const rawHigh = db
      .listEvents(session.id, 40)
      .filter((event) => event.message.includes("当前最高"));
    assert.ok(rawHigh.length >= 1);
    assert.ok(rawHigh.every((event) => !event.message.includes("围观乙")));

    db.placeBid({
      sessionId: session.id,
      itemId: bump.id,
      memberId: first.id,
      amount: 10,
    });
    db.placeBid({
      sessionId: session.id,
      itemId: bump.id,
      memberId: second.id,
      amount: 20,
    });
    const bumpRoom = buildRoomState(session.id, { lite: true });
    assert.equal(bumpRoom.minNextBids[bump.id], 25);
    assert.throws(
      () =>
        db.placeBid({
          sessionId: session.id,
          itemId: bump.id,
          memberId: first.id,
          amount: 24,
        }),
      /出价至少 ¥25/,
    );
    db.placeBid({
      sessionId: session.id,
      itemId: bump.id,
      memberId: second.id,
      amount: 25,
    });
    assert.equal(db.getItemById(bump.id)!.status, "rolling");
    const soon = new Date(Date.now() + 20_000).toISOString();
    db.ensureDb()
      .prepare(`UPDATE auction_items SET ends_at = ?, roll_ends_at = ? WHERE id = ?`)
      .run(soon, soon, bump.id);
    db.rollPriceCapPoints({
      itemId: bump.id,
      memberId: first.id,
      random: () => 0.1,
    });
    const extended = db.getItemById(bump.id)!;
    assert.equal(extended.status, "rolling");
    assert.ok(
      new Date(extended.rollEndsAt!).getTime() > Date.now() + 45_000,
      "最后一分钟掷点加 60 秒",
    );
    assert.equal(extended.rollEndsAt, extended.endsAt);

    db.placeBid({
      sessionId: session.id,
      itemId: timeoutLot.id,
      memberId: first.id,
      amount: 20,
    });
    db.ensureDb()
      .prepare(`UPDATE auction_items SET roll_ends_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 1000).toISOString(), timeoutLot.id);
    db.maybeAutoProgress(session.id);
    const timed = db.getItemById(timeoutLot.id)!;
    assert.equal(timed.status, "sold");
    assert.equal(timed.soldPrice, 20);
    assert.equal(timed.winnerMemberId, first.id);
    assert.equal(db.getItemById(jump.id)!.status, "rolling");

    db.placeBid({
      sessionId: session.id,
      itemId: tieLot.id,
      memberId: third.id,
      amount: 5,
    });
    db.rollPriceCapPoints({
      itemId: tieLot.id,
      memberId: first.id,
      random: () => 0.5,
    });
    db.rollPriceCapPoints({
      itemId: tieLot.id,
      memberId: second.id,
      random: () => 0.5,
    });
    db.ensureDb()
      .prepare(`UPDATE auction_items SET roll_ends_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 1000).toISOString(), tieLot.id);
    db.resolvePriceCapRoll(tieLot.id);
    const tied = db.getItemById(tieLot.id)!;
    assert.equal(tied.status, "sold");
    assert.equal(tied.soldPrice, 5);
    assert.equal(tied.winnerMemberId, first.id, "同分先掷的人获得");

    const instant = db.rollPriceCapPoints({
      itemId: jump.id,
      memberId: third.id,
      random: () => 0.999,
    });
    assert.equal(instant.points, 100);
    const won = db.getItemById(jump.id)!;
    assert.equal(won.status, "sold");
    assert.equal(won.soldPrice, 30);
    assert.equal(won.winnerMemberId, third.id);
    const live = buildRoomState(session.id, {
      lite: true,
      viewerMemberId: third.id,
    });
    assert.equal(live.session?.status, "live");
    const wonView = live.items.find((item) => item.id === jump.id)!;
    assert.equal(wonView.winnerName, ANONYMOUS_BIDDER);
    assert.equal(wonView.myRollPoints, 100);
    assert.equal(wonView.highRollPoints, 100);
    assert.equal(
      live.recentEvents.some((event) => event.message.includes("路过丙")),
      false,
    );

    db.endAuctionSession(session.id);
    const ended = db.getSessionById(session.id)!;
    assert.equal(ended.status, "ended");
    const copied = db.reauctionSession({
      sourceSessionId: session.id,
      itemIds: [jump.id],
      scheduledStart: new Date(Date.now() + 3600_000).toISOString(),
    });
    const again = db.listItems(copied.session.id);
    assert.equal(again.length, 1);
    assert.equal(again[0]?.priceCap, 30);
    assert.equal(again[0]?.status, "pending");

    const treeSession = db.createDraftSession({
      scheduledStart: null,
      durationMinutes: 30,
    });
    const branch = db.createAuctionItem({
      sessionId: treeSession.id,
      name: "世界树树枝",
      quality: "pink",
      startPrice: 100,
      bidIncrement: 50,
      priceCap: 200,
      dividendMemberIds: [first.id],
    });
    db.startAuctionSession(treeSession.id, { forceNow: true });
    db.placeBid({
      sessionId: treeSession.id,
      itemId: branch.id,
      memberId: first.id,
      amount: 200,
    });
    const opened = db.getItemById(branch.id)!;
    assert.equal(opened.status, "rolling");
    assert.equal(opened.rollEndsAt, opened.endsAt);
    db.ensureDb()
      .prepare(`UPDATE auction_items SET roll_ends_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 1000).toISOString(), branch.id);
    db.resolvePriceCapRoll(branch.id);
    assert.equal(db.getItemById(branch.id)!.status, "sold");
    db.ensureDb()
      .prepare(`DELETE FROM app_meta WHERE key = ?`)
      .run("reopen_world_tree_branch_roll_v1");
    db.reopenWorldTreeBranchRollOnce(db.ensureDb());
    const restored = db.getItemById(branch.id)!;
    assert.equal(restored.status, "rolling");
    assert.equal(restored.winnerMemberId, null);
    assert.equal(restored.soldPrice, null);
    assert.equal(restored.rollEndsAt, restored.endsAt);
    assert.ok(new Date(restored.rollEndsAt!).getTime() > Date.now() + 20 * 60 * 1000);
    const history = db
      .ensureDb()
      .prepare(
        `SELECT COUNT(*) as count FROM auction_item_sale_history WHERE item_id = ?`,
      )
      .get(branch.id) as { count: number };
    assert.equal(history.count, 0);

    console.log("price cap roll ok");
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
