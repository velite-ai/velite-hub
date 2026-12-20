import test from "node:test"; import assert from "node:assert/strict";
import { parseRows, parseText, checkFormula, scale } from "../src/lib/prodFormula.js";
const rows = [["", "Face Gel"], ["Sr No", "Ingredient", "Unit", "Required"], [1, "Water", "KG", 60], [2, "Glycerin", "KG", 41.5], ["", "", "", 101.5]];
test("parse sheet", () => { const p = parseRows(rows); assert.equal(p.name, "Face Gel"); assert.equal(p.lines.length, 2); assert.equal(p.printedTotal, 101.5); });
test("evaporation allowed", () => { const c = checkFormula(parseRows(rows)); assert.deepEqual(c.blockers, []); assert.equal(c.total, 101.5); assert.equal(c.infos.length, 1); });
test("blockers", () => { const c = checkFormula({ name: "A", lines: [{ ingredient: "X", unit: "LTR", qty: 0 }] }); assert.ok(c.blockers.length >= 3); });
test("grams converted", () => { const c = checkFormula({ name: "Cream", lines: [{ ingredient: "A", unit: "G", qty: 500 }, { ingredient: "B", unit: "KG", qty: 99.5 }] }); assert.equal(c.total, 100); assert.equal(c.lines[0].qty, 0.5); });
test("scale", () => { assert.equal(scale([{ qty: 60 }], 50)[0].qty, 30); });
test("paste text", () => { const p = parseText("Sr\tIngredient\tUnit\tRequired\n1\tWater\tKG\t100", "Gel"); assert.equal(p.name, "Gel"); assert.equal(p.lines[0].qty, 100); });
