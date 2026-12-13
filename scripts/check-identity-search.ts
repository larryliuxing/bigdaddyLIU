import assert from "node:assert/strict";
import { filterMembersByQuery } from "../src/components/IdentitySelect";

const members = [
  { name: "奥力给" },
  { name: "洛洛洛落的洛" },
  { name: "抖音糕手乔巴强运" },
  { name: "Boss" },
];

assert.equal(filterMembersByQuery(members, "").length, 4);
assert.equal(filterMembersByQuery(members, "  ").length, 4);
assert.deepEqual(
  filterMembersByQuery(members, "洛").map((m) => m.name),
  ["洛洛洛落的洛"],
);
assert.deepEqual(
  filterMembersByQuery(members, "boss").map((m) => m.name),
  ["Boss"],
);
assert.equal(filterMembersByQuery(members, "没有这个人").length, 0);

console.log("check-identity-search: ok");
