import assert from "node:assert/strict";
import { auctionTaxFundAmount, formatBalanceAmount } from "../src/lib/balance";

assert.equal(auctionTaxFundAmount(100), 100);
assert.equal(auctionTaxFundAmount(10.4), 10);
assert.equal(auctionTaxFundAmount(10.5), 11);
assert.equal(auctionTaxFundAmount(0.4), null);
assert.equal(auctionTaxFundAmount(0), null);
assert.equal(auctionTaxFundAmount(-3), null);

assert.equal(formatBalanceAmount(1200), "1,200");
assert.equal(formatBalanceAmount(10.5), "10.50");
assert.equal(formatBalanceAmount(0), "0");

console.log("check-balance: ok");
