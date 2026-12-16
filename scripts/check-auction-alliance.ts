import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  allianceLabel,
  defaultAuctionAlliance,
  normalizeAlliance,
} from "../src/lib/auction/alliance";

assert.equal(normalizeAlliance("two"), "two");
assert.equal(normalizeAlliance("二盟"), "two");
assert.equal(normalizeAlliance("1"), "one");
assert.equal(normalizeAlliance("nope"), null);
assert.equal(allianceLabel("one"), "一盟");
assert.equal(allianceLabel("two"), "二盟");
assert.equal(allianceLabel(null), null);
assert.equal(defaultAuctionAlliance(null), "one");
assert.equal(defaultAuctionAlliance("two"), "two");
assert.equal(defaultAuctionAlliance("one"), "one");

const dbFile = path.join(process.cwd(), "data", "guild.db");
if (fs.existsSync(dbFile)) {
  console.error(
    "check-auction-alliance: run from an empty directory so it does not touch an existing guild.db",
  );
  process.exit(1);
}

async function main() {
  const { createAuctionItem, createDraftSession, getItemById, updateAuctionItem } =
    await import("../src/lib/db");
  const session = createDraftSession({
    taxRate: 0.05,
    scheduledStart: "2026-12-20T12:00:00.000Z",
  });
  const second = createAuctionItem({
    sessionId: session.id,
    name: "二盟卷轴",
    quality: "pink",
    startPrice: 10,
    bidIncrement: 5,
    dividendMemberIds: [],
    alliance: "two",
  });
  assert.equal(second.alliance, "two");
  assert.equal(getItemById(second.id)?.alliance, "two");

  const first = createAuctionItem({
    sessionId: session.id,
    name: "一盟卷轴",
    quality: "purple",
    startPrice: 10,
    bidIncrement: 5,
    dividendMemberIds: [],
  });
  assert.equal(first.alliance, "one");

  const edited = updateAuctionItem({
    itemId: second.id,
    name: second.name,
    quality: second.quality,
    startPrice: second.startPrice,
    bidIncrement: second.bidIncrement,
    alliance: "one",
  });
  assert.equal(edited?.alliance, "one");
  console.log("check-auction-alliance: ok");
}

main();
