import assert from "node:assert/strict";
import { parseQty, keyOf, suggest, confident, computeNeed, groupOrders, approvalHint, disagrees, normAp } from "../src/lib/bomNeed.js";
import { qtyOf } from "../src/lib/tpOrders.js";

// quantities
assert.equal(parseQty("3100 + 1434"), 4534); assert.equal(qtyOf("3100 + 1434"), 4534);
assert.equal(parseQty("1,000"), 1000); assert.equal(parseQty(null), 0); assert.equal(parseQty("2500 pcs"), 2500);

// same product, different spelling of the pack size
assert.equal(keyOf("CGLOS ADVANCE VITAMIN-C SERUM", "50 ML"), keyOf("cglos advance vitamin-c serum", "50ML"));
assert.equal(keyOf("X", "50 GM"), keyOf("X", "50G"));

// suggestions
const F = [
  { code: "AZ30", name: "AZCYT SERUM 30ML", fill_ml: 30 }, { code: "AZ10", name: "AZCYT SERUM 10ML (SAMPLE)", fill_ml: 10 },
  { code: "ZF", name: "ZITBAN FOAM FACE WASH 100ML", fill_ml: 100 }, { code: "ZW", name: "ZITBAN FACE WASH 100GM", fill_ml: 100 },
  { code: "CM", name: "CROSSMELON BODY EVENTONING LOTION", fill_ml: 100 }, { code: "RF", name: "RAYFREE SUNSCREEN", fill_ml: 50, validated_at: "2026-01-01" },
];
let s = suggest("AZCYT SERUM", "30ML", F); assert.equal(s[0].code, "AZ30"); assert.ok(confident(s));
s = suggest("AZCYT SERUM", "10ML", F); assert.equal(s[0].code, "AZ10");
s = suggest("ZITBAN FOAM FW", "100 ML", F); assert.equal(s[0].code, "ZF");
s = suggest("CROSSMELAN BODY EVEN TONE LOTION", "100ML", F); assert.equal(s[0].code, "CM");   // a spelling difference still finds it, but is not "confident"
assert.ok(!confident(s));
assert.deepEqual(suggest("CLEROXA BPO GEL", "20G", F), []);

// need: ingredient kg per batch, packing pieces per batch, batch of 1000 pieces
const formulas = [{ code: "A", name: "A", batch_kg: 100, batch_pcs: 1000, validated_at: "2026-01-01", ingredients: [{ id: "R1", qty: 90 }, { id: "R2", qty: 10 }], packing: [{ pmId: "P1", qty: 1000 }] },
  { code: "B", name: "B", batch_kg: 100, batch_pcs: 2000, ingredients: [{ id: "R1", qty: 95 }], packing: [{ pmId: "P1", qty: 2000 }, { pmId: "P2", qty: 2000 }] }];
const rms = [{ id: "R1", name: "Water", current_rate: 2 }, { id: "R2", name: "Active", current_rate: 100 }];
const pms = [{ id: "P1", name: "Bottle", unit: "Pcs", current_rate: 5 }, { id: "P2", name: "Carton", unit: "Pcs", current_rate: 1 }];
const lines = [{ key: "a", label: "A prod", qty: 2500 }, { key: "b", label: "B prod", qty: 1000 }, { key: "c", label: "C prod", qty: 500 }, { key: "d", label: "D prod", qty: 0 }];
const n = computeNeed(lines, { a: "A", b: "B", c: "", d: "A" }, formulas, rms, pms);
const water = n.rm.find((x) => x.id === "R1");
assert.equal(water.prorated, 90 * 2.5 + 95 * 0.5);          // 272.5 kg
assert.equal(water.full, 90 * 3 + 95 * 1);                  // 3 batches of A + 1 of B = 365 kg
assert.equal(n.rm.find((x) => x.id === "R2").prorated, 25);
assert.equal(n.pm.find((x) => x.id === "P1").prorated, 3500);
assert.equal(n.pm.find((x) => x.id === "P2").prorated, 1000);
assert.equal(water.cost, 545); assert.equal(n.rmCost, 545 + 2500);
assert.equal(n.unvalidated, 1); assert.ok(water.unvalidated);
assert.deepEqual(n.skipped.map((x) => x.reason), ["No formula chosen", "No quantity on the order"]);
assert.equal(n.products.find((p) => p.code === "A").batches, 3);

// grouping
const g = groupOrders([{ id: 1, brand_name: "NIACYT SERUM", pack_size: "30ML", order_qty: "1500" }, { id: 2, brand_name: "Niacyt Serum", pack_size: "30 ML", order_qty: "500" }, { id: 3, brand_name: "NIACYT SERUM", pack_size: "10ML", order_qty: null }]);
assert.equal(g.length, 2); assert.equal(g.find((x) => x.pack === "30ML").qty, 2000); assert.equal(g.find((x) => x.pack === "10ML").noQty, 1);
// approvals
assert.equal(normAp("RVH- 117"), normAp("rvh-117"));
const AP = [{ approval_no: "RVH- 5", formula_code: "NIA30", product_name: "NIACYT SERUM\nNIAGLOW" }, { approval_no: "RVH-9", formula_code: null, product_name: "SOMETHING" }, { approval_no: "RVH-7", formula_code: "AZ30", product_name: "AZCYT" }];
const FF = [{ code: "NIA30", name: "NIACYT SERUM 30ML", fill_ml: 30 }, { code: "NIA10", name: "NIACYT SERUM 10ML (SAMPLE)", fill_ml: 10 }, { code: "AZ30", name: "AZCYT SERUM 30ML", fill_ml: 30 }, { code: "ZZ", name: "OTHER CREAM 50GM", fill_ml: 50 }];
const grp = (pack, approvals) => ({ brand: "NIACYT SERUM", pack, approvals });
let h = approvalHint(grp("30ML", ["rvh-5"]), AP, FF); assert.equal(h.code, "NIA30"); assert.ok(h.sizeOk);
h = approvalHint(grp("10ML", ["RVH-5"]), AP, FF); assert.equal(h.code, "NIA10"); assert.ok(h.sizeOk); assert.equal(h.via, "NIA30");   // same approval, other pack size
h = approvalHint(grp("100ML", ["RVH-5"]), AP, FF); assert.equal(h.code, "NIA30"); assert.ok(!h.sizeOk);                              // no 100ML sibling
h = approvalHint(grp("30ML", ["RVH-9"]), AP, FF); assert.equal(h.code, null); assert.equal(h.approvalNo, "RVH-9");               // approval known, no formula linked
assert.equal(approvalHint(grp("30ML", ["RVH-404"]), AP, FF), null); assert.equal(approvalHint(grp("30ML", []), AP, FF), null);
const hh = approvalHint(grp("10ML", ["RVH-5"]), AP, FF);
assert.ok(!disagrees(hh, "NIA10", FF)); assert.ok(disagrees(hh, "NIA30", FF)); assert.ok(disagrees(hh, "ZZ", FF)); assert.ok(!disagrees(null, "ZZ", FF));
assert.ok(!disagrees(approvalHint(grp("100ML", ["RVH-5"]), AP, FF), "NIA10", FF));   // right product, a size the approval cannot judge: not a conflict
assert.deepEqual(groupOrders([{ id: 1, brand_name: "X", pack_size: "1G", order_qty: "1", retention_approval_number: " RVH-5 " }, { id: 2, brand_name: "X", pack_size: "1G", order_qty: "1", retention_approval_number: "RVH-5" }])[0].approvals, ["RVH-5"]);
console.log("bom-need ok");

// spacing-tolerant matching and the formula search
{
  const { suggest: sg, findFormulas: ff, reconcile: rc } = await import("../src/lib/bomNeed.js");
  const F = [{ code: "UVOIDNANOGEL", name: "UVOID NANO GEL -50 50GM", fill_ml: 50 }, { code: "UVP", name: "UV PRIME NANOGEL SUNSCREEN 50GM", fill_ml: 50 }];
  const s = sg("UVPRIME NANO GEL", "50G", F);
  assert.equal(s[0].code, "UVP");
  assert.ok(s[0].score > s[1].score);
  assert.deepEqual(rc(["UV", "PRIME", "X"], ["UVPRIME", "X"]), ["UVPRIME", "X"]);
  assert.deepEqual(ff("uv prime", F).map((f) => f.code), ["UVP"]);
  assert.deepEqual(ff("uvprime", F).map((f) => f.code), ["UVP"]);
  assert.deepEqual(ff("", F), []);
}
