import assert from "node:assert/strict";
import { splitTypes, joinTypes, hasType, kindOf, lastOrderFor, linesFromOrder, scaleLines } from "../src/lib/tpOrderFlow.js";

assert.deepEqual(splitTypes("Export Orders + Drugs"), ["Export Orders", "Drugs"]);
assert.deepEqual(splitTypes(""), []); assert.deepEqual(splitTypes(null), []);
assert.equal(joinTypes(["Export Orders", "Drugs"]), "Drugs + Export Orders");
assert.equal(joinTypes(["Cosmetics"]), "Cosmetics");
assert.ok(hasType("Export Orders + Drugs", "Drugs")); assert.ok(hasType("Cosmetics", "")); assert.ok(!hasType("Cosmetics", "Drugs"));

assert.equal(kindOf("Carton"), "printed"); assert.equal(kindOf("Mono Carton"), "printed"); assert.equal(kindOf("PRINTED TUBE"), "printed");
assert.equal(kindOf("100ML NEPTUNE BOTTLE WITH GREEN RING CAP"), "unprinted"); assert.equal(kindOf("Pump"), "unprinted");
assert.equal(kindOf("Bottle", "printed"), "printed"); // a saved kind wins

const orders = [
  { id: "o1", brand_name: "AZCYT SERUM", pack_size: "30ML", order_qty: "1000", actual_order_date: "2026-05-01" },
  { id: "o2", brand_name: "Azcyt  Serum", pack_size: "30 ml", order_qty: "3000", actual_order_date: "2026-08-01" },
  { id: "o3", brand_name: "AZCYT SERUM", pack_size: "10ML", order_qty: "500", actual_order_date: "2026-09-01" },
  { id: "o4", brand_name: "AZCYT SERUM", pack_size: "30ML", order_qty: "10", actual_order_date: "2026-10-01", deleted_at: "x" },
];
assert.equal(lastOrderFor(orders, { brand_name: "AZCYT SERUM", pack_size: "30ML" }).id, "o2");
assert.equal(lastOrderFor(orders, { brand_name: "AZCYT SERUM", pack_size: "30ML", exceptId: "o2" }).id, "o1");
assert.equal(lastOrderFor(orders, { brand_name: "NEW THING", pack_size: "30ML" }), null);

const pack = [{ order_id: "o2", item_type: "Bottle", required_qty: 3000 }, { order_id: "o2", item_type: "Carton", kind: "printed", required_qty: 3000, by_party: true }, { order_id: "o2", item_type: "Label", required_qty: 6000 }, { order_id: "o1", item_type: "Jar", required_qty: 1 }];
const L = linesFromOrder(orders[1], pack);
assert.equal(L.length, 3); assert.equal(L[0].ratio, 1); assert.equal(L[2].ratio, 2); assert.equal(L[1].by_party, true); assert.equal(L[2].kind, "printed");
const S = scaleLines(L, "1500");
assert.deepEqual(S.map((l) => l.required_qty), ["1500", "1500", "3000"]);
assert.deepEqual(scaleLines(L, "").map((l) => l.required_qty), ["", "", ""]);
assert.equal(scaleLines([{ ratio: 1, auto: false, required_qty: "77" }], "1500")[0].required_qty, "77"); // a hand-typed quantity stays
assert.equal(scaleLines(L, "1000 + 500")[0].required_qty, "1500"); // two quantities add up
console.log("tp-order-flow ok");
