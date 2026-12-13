import assert from "node:assert/strict";
import { lineCost, quoteBuild, packKey, rateOutliers, buildSnapshot, earlierPrices, termsFor } from "../src/lib/quoteRules.js";

// pack sizes: gm / g / spaces are the same, ml is different
assert.equal(packKey("50gm"), "50g"); assert.equal(packKey("50 g"), "50g"); assert.equal(packKey("50G"), "50g");
assert.equal(packKey("50ml"), "50m"); assert.notEqual(packKey("50ml"), packKey("50gm")); assert.equal(packKey(""), ""); assert.equal(packKey("abc"), "");

// cost per piece: Purchase rate first (+ markup), BOM rate otherwise, printed packing only when included
const row = { cost: { rm_pc: 42.38, wastage_pct: 3, processing_pc: 4, box_pc: 0.5 } };
const pk = [{ id: "a", name: "Airless", category: "Bottle", qty_pc: 1 }, { id: "b", name: "Carton", category: "Carton", qty_pc: 1 }, { id: "c", name: "Cap", category: "Cap", qty_pc: 2 }];
const lc = lineCost(row, pk, { a: 4, b: 2, c: 1 }, false, { a: { rate: 5, date: "2026-11-01" } }, 10);
assert.deepEqual(lc.items.map((i) => [i.name, i.src, i.rate]), [["Airless", "purchase", 5.5], ["Carton", "bom", 2], ["Cap", "bom", 1]]);
assert.equal(lc.parts.unprinted, 5.5 + 2); assert.equal(lc.parts.printed, 2);
assert.equal(lineCost(row, [{ id: "z", name: "No rate", category: "Jar", qty_pc: 1 }], {}, false, {}, 0).missing[0], "No rate");
assert.equal(lineCost({}, pk, {}, false, {}, 0), null);
// an item added from Purchase carries its own printed flag
const pr = lineCost(row, [{ id: "pu:k", name: "Mono box", category: "Box", printed: true, qty_pc: 1 }], {}, false, { "pu:k": { rate: 3, date: "2026-12-01" } }, 0);
assert.equal(pr.parts.printed, 3); assert.equal(pr.parts.unprinted, 0);

// price build-up: A = (material + processing + wastage on material) x (1 + margin); total = A + packing + misc
const qb = quoteBuild(lc, 20, [{ name: "Freight", amt: "0.8" }], false);
assert.ok(Math.abs(qb.making - (42.38 + 4 + 0.03 * 42.38)) < 1e-9);
assert.ok(Math.abs(qb.A - qb.making * 1.2) < 1e-9);
assert.equal(qb.packing, 7.5); assert.equal(qb.miscTotal, 0.8);
assert.ok(Math.abs(qb.total - (qb.A + 7.5 + 0.8)) < 1e-9);
assert.ok(Math.abs(qb.costBefore - (qb.making + 7.5 + 0.8)) < 1e-9);
assert.equal(quoteBuild(lc, "", [], true).packing, 9.5);           // printed packing counted when the quote includes it, no margin typed
assert.equal(quoteBuild(null, 10, [], false), null);

// what is saved with the price
const snap = buildSnapshot({ qb, lc, misc: [{ name: "Freight", amt: "0.8" }, { name: "", amt: "" }], sell: { price: 72 }, formula: "F1", printed: false, pmMarkup: 10, refCode: "F1" });
assert.equal(snap.margin_pct, 20); assert.equal(snap.misc.length, 1); assert.equal(snap.bom_sell_price, 72); assert.equal(snap.formula_auto, true);
assert.equal(snap.packing.find((x) => x.name === "Carton").counted, false);
assert.equal(buildSnapshot({ qb: null, lc: null }), null);

// Purchase rates far above the usual for their type are flagged
const items = Array.from({ length: 6 }, (_, i) => ({ key: "b" + i, type: "Bottle" })).concat([{ key: "bx", type: "Bottle" }, { key: "j1", type: "Jar" }]);
const rates = { b0: { rate: 20 }, b1: { rate: 22 }, b2: { rate: 25 }, b3: { rate: 30 }, b4: { rate: 24 }, b5: { rate: 26 }, bx: { rate: 280000 }, j1: { rate: 9999 } };
const out = rateOutliers(items, rates);
assert.ok(out.bx > 0 && !out.b0 && !out.j1);                       // too few jars to judge

// earlier prices: same product name, this customer first
const hist = [{ item_name: "SUNSCREEN SPF-50", price: 70, quote_number: "Q1", quote_date: "2026-01-01", zoho_customer_id: "c1" }, { item_name: "Sunscreen SPF-50", price: 80, quote_number: "Q2", quote_date: "2026-02-01", zoho_customer_id: "c2" }, { item_name: "Other", price: 5, quote_number: "Q3", quote_date: "2026-02-02", zoho_customer_id: "c1" }];
const ep = earlierPrices(hist, "sunscreen spf-50", ["c1"]);
assert.equal(ep.all.length, 2); assert.equal(ep.mine.length, 1); assert.equal(ep.mine[0].price, 70);

// terms: chosen ones, in order
const terms = [{ id: 1, kind: "term", is_active: true, default_on: true, body: "A" }, { id: 2, kind: "term", is_active: true, default_on: false, body: "B" }, { id: 3, kind: "note", is_active: true, default_on: true, body: "N" }];
assert.deepEqual(termsFor(terms, false), ["A"]); assert.deepEqual(termsFor(terms, false, [2, 1]), ["A", "B"]);
console.log("quote-rules: ok");
