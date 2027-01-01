import assert from "node:assert/strict";
import {
  EMPTY_HALL_FILTER,
  auctionStarStorageKey,
  filterAuctionHallItems,
  hallQuality,
  readAuctionStars,
  writeAuctionStars,
} from "../src/lib/auction/hallFilter";

const items = [
  { id: 1, quality: "purple", name: "紫甲", alliance: "one" as const },
  { id: 2, quality: "pink", name: "粉乙", alliance: "two" as const },
  { id: 3, quality: "gold", name: "金丙", alliance: "one" as const },
  { id: 4, quality: "special_pink", name: "特粉", alliance: "one" as const },
  { id: 5, quality: "green", name: "旧绿", alliance: "two" as const },
];

assert.equal(hallQuality("gold"), "gold");
assert.equal(hallQuality("pink"), "pink");
assert.equal(hallQuality("special_pink"), "pink");
assert.equal(hallQuality("purple"), "purple");
assert.equal(hallQuality("green"), "purple");

assert.deepEqual(
  filterAuctionHallItems(items, EMPTY_HALL_FILTER, []).map((item) => item.id),
  [1, 2, 3, 4, 5],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, color: "purple" },
    [],
  ).map((item) => item.name),
  ["紫甲", "旧绿"],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, color: "pink" },
    [],
  ).map((item) => item.name),
  ["粉乙", "特粉"],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, color: "gold" },
    [],
  ).map((item) => item.id),
  [3],
);

// Newest star is first in the id list, and sits above older stars.
assert.deepEqual(
  filterAuctionHallItems(items, EMPTY_HALL_FILTER, [3, 1]).map((item) => item.id),
  [3, 1, 2, 4, 5],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, starredOnly: true },
    [3, 1],
  ).map((item) => item.id),
  [3, 1],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { color: "purple", starredOnly: true, alliance: "one" },
    [3, 1],
  ).map((item) => item.id),
  [1],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, alliance: "two" },
    [],
  ).map((item) => item.id),
  [2, 5],
);
assert.deepEqual(
  filterAuctionHallItems(
    items,
    { ...EMPTY_HALL_FILTER, starredOnly: true },
    [],
  ),
  [],
);

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  },
});

assert.equal(auctionStarStorageKey(9, 2), "auction-hall-stars:9:2");
assert.deepEqual(readAuctionStars(9, 2), []);
writeAuctionStars(9, 2, [3, 1]);
assert.deepEqual(readAuctionStars(9, 2), [3, 1]);
assert.deepEqual(readAuctionStars(9, 4), []);
writeAuctionStars(8, 2, [5]);
assert.deepEqual(readAuctionStars(9, 2), [3, 1]);

console.log("check-auction-hall-filter: ok");
