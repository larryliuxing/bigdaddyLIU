import assert from "node:assert/strict";
import {
  auctionTaxFundAmount,
  filterBalancesByQuery,
  formatBalanceAmount,
} from "../src/lib/balance";

assert.equal(auctionTaxFundAmount(100), 100);
assert.equal(auctionTaxFundAmount(10.4), 10);
assert.equal(auctionTaxFundAmount(10.5), 11);
assert.equal(auctionTaxFundAmount(0.4), null);
assert.equal(auctionTaxFundAmount(0), null);
assert.equal(auctionTaxFundAmount(-3), null);

assert.equal(formatBalanceAmount(1200), "1,200");
assert.equal(formatBalanceAmount(10.5), "10.50");
assert.equal(formatBalanceAmount(0), "0");

const people = [
  { memberName: "奥力给" },
  { memberName: "洛洛洛落的洛" },
  { memberName: "Boss" },
];
assert.deepEqual(
  filterBalancesByQuery(people, "  ").map((person) => person.memberName),
  ["奥力给", "洛洛洛落的洛", "Boss"],
);
assert.deepEqual(
  filterBalancesByQuery(people, "洛").map((person) => person.memberName),
  ["洛洛洛落的洛"],
);
assert.deepEqual(
  filterBalancesByQuery(people, "boss").map((person) => person.memberName),
  ["Boss"],
);
assert.equal(filterBalancesByQuery(people, "没有这个人").length, 0);

console.log("check-balance: ok");
