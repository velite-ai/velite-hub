import test from "node:test";
import assert from "node:assert/strict";
import { autoGroup, groupOf, groupCounts, itemGroup } from "../src/lib/packGroup.js";
import { BATCH_STATUSES, URGENT } from "../src/lib/tpOrders.js";

test("an order with a tube on its packing list is a tube order", () => {
  assert.equal(autoGroup(["CARTON ALPHA CREAM 30G", "TUBE ALPHA CREAM 30G"]), "tube");
  assert.equal(autoGroup(["PRINTED TUBE", "MONO CARTONS"]), "tube");
  assert.equal(autoGroup(["Tube Beta Lotion 100ml"]), "tube");
});
test("bottles, jars and airless packs are non-tube, also with a glass tube inside the dropper", () => {
  assert.equal(autoGroup(["LABEL ALPHA", "BOTTLE WHITE 200 ML", "CAP 24MM"]), "other");
  assert.equal(autoGroup(["PROVIDED BY PARTY- 30G AIRLESS JAR"]), "other");
  assert.equal(itemGroup("30ML AMBER BOTTLE WITH BLACK DROPPER AND GLASS TUBE"), "other");
});
test("labels, cartons, caps and trays alone say nothing", () => {
  assert.equal(autoGroup(["LABEL ALPHA CREAM TUBE 50G", "CARTON ALPHA JAR 50G", "CAP 20MM", "TRAY", "PROVIDED BY PARTY"]), "unknown");
  assert.equal(autoGroup([]), "unknown"); assert.equal(autoGroup(undefined, "50 g tube"), "tube");
});
test("what the team chose by hand wins", () => {
  assert.equal(groupOf({ pack_group: "tube" }, ["BOTTLE 100ML"]), "tube");
  assert.equal(groupOf({ pack_group: null }, ["BOTTLE 100ML"]), "other");
  assert.deepEqual(groupCounts([1, 2, 3], (x) => (x > 1 ? "tube" : "unknown")), { tube: 2, other: 0, unknown: 1 });
});
test("urgent is a mark, not a batch status", () => assert.ok(!BATCH_STATUSES.some(([v]) => v === URGENT)));
