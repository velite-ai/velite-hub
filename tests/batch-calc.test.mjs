// Run with: node tests/batch-calc.test.mjs
import assert from "node:assert/strict";
import { expiryFor, shelfOf, lastShelfMonths, uspFor, piecesFor } from "../src/lib/batchCalc.js";

// "Best before 24 months from the month of manufacturing": 10/26 -> 09/28 (real EX65 batch HAZ-1222)
assert.equal(expiryFor("2026-10-01", 24), "2028-09-01");
assert.equal(expiryFor("2026-01-01", 24), "2027-12-01");
assert.equal(expiryFor("2026-06-01", 18), "2027-11-01");
assert.equal(expiryFor("2026-03-01", 36), "2029-02-01");
assert.equal(expiryFor("2026-03-01", 1), "2026-03-01");
assert.equal(expiryFor("", 24), ""); assert.equal(expiryFor("2026-10-01", ""), "");
// and back: mfg + exp -> months
assert.equal(shelfOf("2026-10-01", "2028-09-01"), 24); assert.equal(shelfOf("2026-06-01", "2027-11-01"), 18);
assert.equal(shelfOf("2026-10-01", "2026-10-01"), null);                   // nonsense is not offered as a default
// the months of the last batch of the same product and firm
const rows = [
  { id: "1", firm_id: "VH", product_name: "SKINOPERF AZ SERUM 30ML", mfg: "2026-01-01", exp: "2027-12-01", created_at: "2026-01-02" },
  { id: "2", firm_id: "VH", product_name: "Skinoperf AZ Serum 30 ml", mfg: "2026-09-01", exp: "2027-02-01", shelf_months: 18, created_at: "2026-09-02" },
  { id: "3", firm_id: "VP", product_name: "SKINOPERF AZ SERUM 30ML", mfg: "2026-10-01", exp: "2027-03-01", shelf_months: 6 },
  { id: "4", firm_id: "VH", product_name: "OTHER", mfg: "2026-09-01", exp: "2028-08-01" },
];
assert.equal(lastShelfMonths(rows, "VH", "SKINOPERF AZ SERUM 30ML"), 18);   // newest batch of that product, other spelling, other firm ignored
assert.equal(lastShelfMonths(rows, "VH", "SKINOPERF AZ SERUM 30ML", "2"), 24); // when editing batch 2, the one before it counts
assert.equal(lastShelfMonths(rows, "VH", "NEW PRODUCT"), null);
// unit sale price = MRP / pack size (checked against stored values)
assert.equal(uspFor(1460, "30"), 48.67); assert.equal(uspFor(330, "100"), 3.3); assert.equal(uspFor(230, "150"), 1.53);
assert.equal(uspFor(950, "200 ml"), 4.75); assert.equal(uspFor(1499, "50g"), 29.98); assert.equal(uspFor(650, "30 ML"), 21.67);
assert.equal(uspFor("", "30"), null); assert.equal(uspFor(100, ""), null); assert.equal(uspFor(100, "pack"), null);
console.log("batch calculation tests passed");

// pack size: number + unit, suggested from the last batch of the product, else from the product name
import { parsePack, packFromName, lastPack, packText } from "../src/lib/batchCalc.js";
assert.deepEqual(parsePack("30 ml"), { num: "30", unit: "ml" }); assert.deepEqual(parsePack("50G"), { num: "50", unit: "g" });
assert.deepEqual(parsePack("100 GM"), { num: "100", unit: "g" }); assert.deepEqual(parsePack("30"), { num: "30", unit: "" }); assert.equal(parsePack("pack"), null);
assert.deepEqual(packFromName("AZELUX AZ SERUM 30ML"), { num: "30", unit: "ml" }); assert.deepEqual(packFromName("SOLOLITE NANO GEL SPF 50 50 GM"), { num: "50", unit: "g" });
assert.equal(packFromName("NO SIZE HERE"), null);
const prow = [
  { id: "1", firm_id: "VH", product_name: "LUMISHINE MAX CREAM 30G", pack_size: "30G", mfg: "2026-08-01" },
  { id: "2", firm_id: "VH", product_name: "Lumishine Max Cream 30 g", pack_size: "30", mfg: "2026-10-01" },   // old value without a unit
  { id: "3", firm_id: "VP", product_name: "LUMISHINE MAX CREAM 30G", pack_size: "99 ml", mfg: "2026-11-01" },
];
assert.deepEqual(lastPack(prow, "VH", "LUMISHINE MAX CREAM 30G"), { num: "30", unit: "g" });   // newest batch, unit read from the name
assert.equal(lastPack(prow, "VH", "UNKNOWN"), null);
assert.equal(packText("30", "g"), "30 g"); assert.equal(packText("", "g"), null);
assert.equal(uspFor(699, packText("30", "g")), 23.3);
console.log("pack size tests passed");

// pieces = batch size / pack size (1 kg or 1 ltr = 1000 g or ml); examples from the old sheet
assert.equal(piecesFor(100, "30"), 3333);     // "(100kg)3333pcs", 30 g pack
assert.equal(piecesFor(85, "20"), 4250);      // "85kg (4250pcs)"
assert.equal(piecesFor("100", "20"), 5000);
assert.equal(piecesFor(0.5, 25), 20);
assert.equal(piecesFor("", 20), null); assert.equal(piecesFor(100, ""), null); assert.equal(piecesFor(100, 0), null);
console.log("pieces tests passed");
