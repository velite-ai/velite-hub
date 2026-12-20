import test from "node:test"; import assert from "node:assert/strict";
import { groupPacking, partyDuplicates, normKey } from "../src/lib/masters.js";
test("packing grouped once with firms, raw materials left out", () => {
  const g = groupPacking([{ name: "Tube 50 g", item_type: "Tubes", firm: "VH", unit: "pcs", stock: 10, lp_date: "2026-01-02", lp_vendor: "A" }, { name: "tube 50g", item_type: "Tubes", firm: "VS", unit: "pcs", stock: 5, lp_date: "2026-03-01", lp_vendor: "B" }, { name: "Glycerin", item_type: "Raw Materials", firm: "VH" }]);
  assert.equal(g.length, 1); assert.deepEqual(g[0].firms, ["VH", "VS"]); assert.equal(g[0].stock, 15); assert.equal(g[0].lastVendor, "B");
});
test("party duplicates", () => {
  const f = partyDuplicates([{ id: 1, name: "ABC Pharma", gst_no: "" }, { id: 2, name: "abc  pharma", gst_no: "" }, { id: 3, name: "Zed", gst_no: "07AAA" }, { id: 4, name: "Other", gst_no: "07aaa" }, { id: 5, name: "Solo", gst_no: "" }]);
  assert.ok(f.has(1) && f.has(2) && f.has(3) && f.has(4)); assert.ok(!f.has(5));
});
test("normKey", () => assert.equal(normKey(" A-b  C "), "abc"));
