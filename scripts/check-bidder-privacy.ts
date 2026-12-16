import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  anonymousBidderLabel,
  maskAuctionEventMessage,
} from "../src/lib/auction/bidderPrivacy";

assert.equal(anonymousBidderLabel(false), "匿名用户");
assert.equal(anonymousBidderLabel(true), "匿名用户（我）");

const roster = ["低调再低调", "奥力给"];
assert.equal(
  maskAuctionEventMessage(
    "低调再低调 出价 ¥800（英雄制作卷轴）",
    roster,
    "低调再低调",
  ),
  "匿名用户（我） 出价 ¥800（英雄制作卷轴）",
);
assert.equal(
  maskAuctionEventMessage(
    "低调再低调 出价 ¥800（英雄制作卷轴）",
    roster,
    "奥力给",
  ),
  "匿名用户 出价 ¥800（英雄制作卷轴）",
);
assert.equal(
  maskAuctionEventMessage(
    "英雄制作卷轴 成交 ¥800，得主 低调再低调",
    roster,
    null,
  ),
  "英雄制作卷轴 成交 ¥800，得主 匿名用户",
);
assert.equal(
  maskAuctionEventMessage("大哥奥力给牛逼！这件上品灵器非你莫属！", roster, null),
  "大哥匿名用户牛逼！这件上品灵器非你莫属！",
);
assert.equal(
  maskAuctionEventMessage("奥力给豪掷：¥700，还有谁！", roster, "奥力给"),
  "匿名用户（我）豪掷：¥700，还有谁！",
);
assert.equal(
  maskAuctionEventMessage("低调再低调 掷出 88 点", roster, null),
  "匿名用户 掷出 88 点",
);
assert.equal(
  maskAuctionEventMessage("英雄制作卷轴 流拍", roster, null),
  "英雄制作卷轴 流拍",
);

const dbFile = path.join(process.cwd(), "data", "guild.db");
if (fs.existsSync(dbFile)) {
  console.error(
    "check-bidder-privacy: run from an empty directory so it does not touch an existing guild.db",
  );
  process.exit(1);
}

async function main() {
  const {
    buildRoomState,
  } = await import("../src/lib/auction/room");
  const {
    createAuctionItem,
    createDraftSession,
    createMember,
    endAuctionSession,
    placeBid,
    startAuctionSession,
  } = await import("../src/lib/db");

  const bidder = createMember("出价甲");
  const other = createMember("围观乙");
  const session = createDraftSession({
    taxRate: 0.05,
    scheduledStart: "2026-12-20T12:00:00.000Z",
    durationMinutes: 30,
  });
  const item = createAuctionItem({
    sessionId: session.id,
    name: "英雄制作卷轴",
    quality: "pink",
    startPrice: 100,
    bidIncrement: 10,
    dividendMemberIds: [bidder.id],
  });
  startAuctionSession(session.id, { forceNow: true });
  placeBid({
    sessionId: session.id,
    itemId: item.id,
    memberId: bidder.id,
    amount: 100,
  });

  const asOther = buildRoomState(session.id, { viewerMemberId: other.id });
  const live = asOther.items.find((row) => row.id === item.id);
  assert.equal(live?.leadingBidderName, "匿名用户");
  assert.equal(live?.leadingBidderId, bidder.id);
  assert.equal(
    asOther.recentEvents.some((event) => event.message.includes("出价甲")),
    false,
  );
  assert.equal(
    asOther.recentEvents.some((event) => event.message.includes("匿名用户")),
    true,
  );

  const asSelf = buildRoomState(session.id, { viewerMemberId: bidder.id });
  assert.equal(
    asSelf.recentEvents.some((event) => event.message.includes("匿名用户（我）")),
    true,
  );
  assert.equal(
    asSelf.recentEvents.some((event) => event.message.includes("出价甲")),
    false,
  );

  endAuctionSession(session.id);
  const ended = buildRoomState(session.id, { viewerMemberId: other.id });
  const sold = ended.items.find((row) => row.id === item.id);
  assert.equal(sold?.winnerName, "出价甲");
  assert.equal(
    ended.recentEvents.some((event) => event.message.includes("出价甲")),
    true,
  );

  console.log("check-bidder-privacy: ok");
}

main();
