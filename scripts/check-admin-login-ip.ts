import assert from "node:assert/strict";
import {
  clientIpFromHeaders,
  normalizeLoginIp,
  sameLoginIpNames,
} from "../src/lib/clientIp";

assert.equal(normalizeLoginIp(" 1.2.3.4 "), "1.2.3.4");
assert.equal(normalizeLoginIp("::ffff:8.8.8.8"), "8.8.8.8");
assert.equal(normalizeLoginIp("[2001:db8::1]"), "2001:db8::1");
assert.equal(normalizeLoginIp("not-an-ip"), null);
assert.equal(normalizeLoginIp(""), null);

const headers = new Headers({
  "x-forwarded-for": "9.9.9.9, 10.0.0.1",
  "x-real-ip": "8.8.4.4",
});
assert.equal(clientIpFromHeaders(headers), "8.8.4.4");
assert.equal(
  clientIpFromHeaders(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" })),
  "9.9.9.9",
);
assert.equal(clientIpFromHeaders(new Headers()), null);

const roster = [
  { id: 1, name: "甲", status: "active", loginIp: "1.1.1.1" },
  { id: 2, name: "乙", status: "active", loginIp: "1.1.1.1" },
  { id: 3, name: "丙", status: "active", loginIp: "2.2.2.2" },
  { id: 4, name: "丁", status: "exited", loginIp: "1.1.1.1" },
  { id: 5, name: "戊", status: "active", loginIp: null },
];
assert.deepEqual(sameLoginIpNames(roster, 1), ["乙"]);
assert.deepEqual(sameLoginIpNames(roster, 2), ["甲"]);
assert.deepEqual(sameLoginIpNames(roster, 3), []);
assert.deepEqual(sameLoginIpNames(roster, 4), []);
assert.deepEqual(sameLoginIpNames(roster, 5), []);

console.log("admin login ip checks passed");
