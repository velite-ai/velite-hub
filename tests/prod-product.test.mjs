import test from "node:test";
import assert from "node:assert/strict";
import { baseProduct, buildProducts, findProduct, productKey } from "../src/lib/prodProduct.js";
import { parseRows } from "../src/lib/prodFormula.js";

test("pack size is stripped from the end only", () => {
  assert.equal(baseProduct("CLARIDO LOTION 150ML"), "CLARIDO LOTION");
  assert.equal(baseProduct("PHOTOCROSS NANOGEL SPF 50 50G"), "PHOTOCROSS NANOGEL SPF 50");
  assert.equal(baseProduct("DERMAZEM NANOGEL SPF 50 + 50 GM"), "DERMAZEM NANOGEL SPF 50");
  assert.equal(baseProduct("TRESSGAIN SERUM"), "TRESSGAIN SERUM");
  assert.equal(baseProduct("VITAMIN B12 SERUM"), "VITAMIN B12 SERUM");
});
test("one entry per product; the most used spelling is shown; Third-Party brands only when asked", () => {
  const rows = [{ name: "CLARIDO LOTION 150ML", n: 15 }, { name: "Clarido Lotion 100 ML", n: 2 }, { name: "CLIMBAC ADVANCE SHAMPOO 100ML", n: 16 }];
  const l = buildProducts(rows, ["DUVAC SERUM"]);
  assert.equal(l.length, 2); assert.equal(l[0].name, "CLARIDO LOTION"); assert.equal(l[0].n, 17);
  assert.equal(buildProducts(rows, ["DUVAC SERUM"], true).length, 3);
  assert.equal(findProduct("clarido  lotion", l).name, "CLARIDO LOTION"); assert.equal(findProduct("Batch Size", l), null);
  assert.equal(productKey("Face-Gel"), "facegel");
});
test("heading labels above the Ingredient row are not taken as the product name", () => {
  const rows = [["Batch Size", 100], ["Date", "1.1.26"], ["Sr No", "Ingredient", "Unit", "Required"], [1, "Water", "KG", 100]];
  assert.equal(parseRows(rows).name, "");
});
