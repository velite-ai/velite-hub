import test from "node:test";
import assert from "node:assert/strict";
import { makeIndex, oneApproval, otherNames, productOf, searchProducts, splitName, stillPicked } from "../src/lib/productPick.js";
import { productState } from "../src/lib/productMaster.js";
import { lastOrderFor } from "../src/lib/tpOrderFlow.js";

const F = (code, name, fill, approval, approved = true, unit = "ml") => ({ code, name, fill, unit, approval, approved });
const ix = makeIndex({ formulas: [F("SUN", "SUN VEIL NANO-50 50GM", 50, "RVH-15"), F("AC", "ACLEAR GEL 15GM", 0, null), F("AC2", "ACLEAR GEL 15GM", 15, "VP070"), F("PRO", "ZIPRO SERUM 75ML", 75, "RVH-28 RVH-288"), F("MOI", "ABDEW Moist Lotion", 80, "RVH-209"), F("NEW", "NEWGLOW CREAM 30G", 30, null, false)],
  names: [{ n: "MOONSHADE NANO GEL SPF 50", p: "50G", c: "SUN" }, { n: "ZIPRO", p: "75ML", c: "PRO" }] });

test("name and pack size are told apart", () => {
  assert.deepEqual(splitName("CLIMB SHAMPOO 100ML"), { name: "CLIMB SHAMPOO", pack: "100ML" });
  assert.deepEqual(splitName("SUN VEIL NANO-50 50 GM"), { name: "SUN VEIL NANO-50", pack: "50G" });
  assert.deepEqual(splitName("AZ SERUM 10ML (SAMPLE)"), { name: "AZ SERUM (SAMPLE)", pack: "10ML" });
  assert.deepEqual(splitName("SUN GEL SPF 30"), { name: "SUN GEL SPF 30", pack: "" });
});
test("the earlier name finds the product and says so", () => {
  const [x] = searchProducts(ix, "moonshade"); assert.equal(x.f.code, "SUN"); assert.match(x.also, /MOONSHADE/);
  assert.deepEqual(productOf(ix, "Moonshade Nano Gel SPF 50", "50 GM").how, "linked");
  assert.equal(productOf(ix, "MOONSHADE NANO GEL SPF 50 50GM", "").f.code, "SUN"); // as written in a batch
  assert.equal(productOf(ix, "MOONSHADE NANO GEL SPF 50", "30G"), null);           // another size is another product
});
test("written as in the BOM, found by approval number, entered twice", () => {
  assert.equal(productOf(ix, "sun veil nano 50", "50g").how, "same");
  assert.equal(searchProducts(ix, "rvh 209")[0].f.full, "ABDEW Moist Lotion 80ML");
  assert.deepEqual(searchProducts(ix, "aclear").map((x) => x.f.code), ["AC2"]);
  assert.deepEqual(searchProducts(ix, "").length, 0); assert.equal(searchProducts(ix, "", [ix.byCode.get("PRO")])[0].f.code, "PRO");
  assert.deepEqual([oneApproval(ix.byCode.get("SUN")), oneApproval(ix.byCode.get("PRO")), oneApproval(ix.byCode.get("NEW"))], ["RVH-15", "", ""]);
});
test("other names: only those not linked", () => {
  assert.deepEqual(otherNames(ix, ["ZIPRO", "ZIP HAND WASH", "ABDEW MOIST LOTION"], "zip"), ["ZIP HAND WASH"]);
  assert.equal(productOf(null, "X", ""), null); assert.deepEqual(searchProducts(null, "x"), []);
});
test("a chosen product keeps its link while only the end of the name is changed", () => {
  const f = ix.byCode.get("SUN");
  assert.ok(stillPicked(f, "SUN VEIL TINTED", "50G")); assert.ok(!stillPicked(f, "OTHER GEL", "50G")); assert.ok(!stillPicked(f, "SUN VEIL", "30G")); assert.ok(!stillPicked(f, "", "50G"));
});
test("a link is flagged when the BOM has a product with the order's own brand name", () => {
  const fs = [{ code: "COL", name: "COLMA MOISTURISING LOTION 100ML", fill_ml: 100 }, { code: "DER", name: "DERVA MOISTURISING BUTTER LOTION 100ML", fill_ml: 100 }, { code: "ZP", name: "ZIPRO MAX SERUM 75ML", fill_ml: 75 }, { code: "ZC", name: "ZIPRO MAX CAFE 75ML", fill_ml: 75 }];
  const st = (brand, pack, code) => productState({ brand, pack, approvals: [] }, { formula_code: code }, [{ status: "no_product" }], fs, []);
  assert.deepEqual([st("DERVA MOIST BUTTER LOTION", "100ML", "COL").state, st("DERVA MOIST BUTTER LOTION", "100ML", "COL").offer], ["check", "DER"]);
  assert.equal(st("ZIPRO MAX CAFE SERUM", "75ML", "ZP").offer, "ZC");
  assert.equal(st("DERVA MOIST BUTTER LOTION", "100ML", "DER").state, "look");
});
test("the last order is found under an earlier name too", () => {
  const o = [{ id: 1, brand_name: "MOONSHADE NANO GEL SPF 50", pack_size: "50G", order_date: "2026-01-01" }];
  assert.equal(lastOrderFor(o, { brand_name: "SUN VEIL NANO-50", pack_size: "50G" }), null);
  assert.equal(lastOrderFor(o, { brand_name: "SUN VEIL NANO-50", pack_size: "50G", alike: (x) => productOf(ix, x.brand_name, x.pack_size)?.f.code === "SUN" }).id, 1);
});
