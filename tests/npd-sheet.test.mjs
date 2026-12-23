import test from "node:test";
import assert from "node:assert/strict";
import { jsPDF } from "jspdf";
import * as at from "jspdf-autotable";
import { drawBatchSheet, drawFormulaSheet, gramPlaces, pctPlaces, phText, safe, sheetNames, sheetPhases, sumPct, totalLabel } from "../src/lib/npdSheet.js";
const L = (phase, percentage, ingredient_name, trade_name, x = {}) => ({ id: ingredient_name, phase, percentage, ingredient_name, trade_name, ...x });
const tools = { jsPDF: class extends jsPDF { constructor(o) { super({ ...o, compress: false }); } }, autoTable: at.autoTable || at.default, logo: null };
const f = { code: "VH-1", version: 1, product: "Toner", company: "Velite Pharmaceuticals", lines: [L("A", 0.5, "Dermavect N  Niacinamide (and) Aqua", "Dermavect N"), L("A", 99.5, "Aqua", "DI Water")], grams: 300, printed: "23 Dec 2026", preparedBy: "Tisha", batchNo: "TB-1" };
test("ingredient and INCI names are kept apart", () => {
  assert.deepEqual(sheetNames(f.lines[0]), ["Dermavect N", "Niacinamide (and) Aqua"]); assert.deepEqual(sheetNames(L("A", 1, "euxyl 830")), ["euxyl 830", "-"]);
  assert.deepEqual(sheetNames(L("A", 1, "ALUMINA|SIMETHICONE", "Eusolex")), ["Eusolex", "ALUMINA, SIMETHICONE"]); assert.deepEqual(sheetNames(L("A", 1, "Glycerin", "Glycerin")), ["Glycerin", "Glycerin"]);
});
test("decimals, totals, phases, pH", () => {
  assert.equal(pctPlaces(f.lines), 2); assert.equal(pctPlaces([L("A", 0.0125, "x")]), 4); assert.equal(gramPlaces([L("A", 0.05, "x")], 50), 3); assert.equal(gramPlaces(f.lines, 300), 2);
  assert.equal(sumPct([L("A", 0.1, "x"), L("A", 0.2, "y")]), 0.3); assert.equal(totalLabel(100, "x"), "TOTAL"); assert.equal(totalLabel(100.25, "Fix."), "TOTAL: 0.25% above 100. Fix.");
  assert.deepEqual(sheetPhases([L("B", 1, "x"), L("", 1, "z"), L("A", 1, "y")]).map((x) => x[0]), ["-", "A", "B"]); assert.equal(phText(5, 5.5), "5 to 5.5"); assert.equal(phText("", ""), ""); assert.equal(safe("β-Glucan ≥ 5 µm"), "beta-Glucan >= 5 um");
});
test("both sheets carry the chosen company, separate name columns and two signatures", () => {
  for (const draw of [drawFormulaSheet, drawBatchSheet]) { const s = draw(tools, f).output(); for (const t of ["Velite Pharmaceuticals", "Ingredient name", "INCI name", "DI Water", "Prepared by: Tisha", "Checked by"]) assert.ok(s.includes(t), t); assert.ok(!s.includes("Approved by")); }
});
test("roles, batch column, notes and a long formula do not break the page", () => {
  const lines = Array.from({ length: 25 }, (_, i) => L("ABCD"[i % 4], 4, `Very long INCI name number ${i} (and) Polyglyceryl-6 Caprylate`, `Trade ${i}`, { role_note: "Emollient" }));
  const d = drawFormulaSheet(tools, { ...f, lines, notes: "word ".repeat(400), reason: "Softer" }); assert.ok(d.getNumberOfPages() >= 2); assert.ok(d.output().includes("Chemist notes"));
  assert.ok(drawBatchSheet(tools, { ...f, lines, grams: 0, weighed: { [lines[0].id]: { w: true, actual: 1.2 } } }).getNumberOfPages() >= 2);
});
