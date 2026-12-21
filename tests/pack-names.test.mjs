import test from "node:test"; import assert from "node:assert/strict";
import { suggestMaster, unmatchedNames, exactMaster } from "../src/lib/packNames.js";
const master = ["100ML PET FOAM BOTTLE WITH 42MM PUMP", "100ML PET FOAM BOTTLE WITH BRUSH PUMP WHITE", "100ML HDPE TALL ROUND BOTTLE", "CARTON KRIZON"];
test("suggests master names that share words, best first", () => {
  const s = suggestMaster("100ML FOAM BOTTLE WITH PUMP", master);
  assert.equal(s[0], "100ML PET FOAM BOTTLE WITH 42MM PUMP"); assert.ok(s.includes("100ML HDPE TALL ROUND BOTTLE")); assert.ok(!s.includes("CARTON KRIZON"));
  assert.deepEqual(suggestMaster("", master), []);
});
test("lists only names on open orders that are not in the master, ignoring case, party material and closed orders", () => {
  const lines = [
    { order_id: "a", item_type: "100ML FOAM BOTTLE WITH PUMP" }, { order_id: "b", item_type: "100ML FOAM BOTTLE WITH PUMP" }, { order_id: "b", item_type: "100ml pet foam bottle with 42mm pump" },
    { order_id: "c", item_type: "100ML FOAM BOTTLE WITH PUMP" }, { order_id: "a", item_type: "PROVIDED BY PARTY- 30ML BOTTLE" }, { order_id: "a", item_type: "X", by_party: true }, { order_id: "a", item_type: "" },
  ];
  const r = unmatchedNames(lines, new Set(["a", "b"]), master);
  assert.deepEqual(r.map((x) => [x.name, x.orders]), [["100ML FOAM BOTTLE WITH PUMP", 2]]);
  assert.equal(exactMaster(" 100ml pet foam bottle with 42mm pump ", master), "100ML PET FOAM BOTTLE WITH 42MM PUMP"); assert.equal(exactMaster("nope", master), null);
});
