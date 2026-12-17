// Run with: node tests/npd-check.test.mjs
import assert from "node:assert/strict";
import { formulaChecks, trialChecks, guessTemplate } from "../src/lib/npdCheck.js";

const ings = [
  { id: "a", inci_name: "Aqua", availability_status: "commercially_available", price_per_kg: 1, usage_min: null, usage_max: null, tags: [] },
  { id: "g", inci_name: "Glycerin", availability_status: "commercially_available", price_per_kg: 100, usage_max: 5, tags: [] },
  { id: "s", inci_name: "Homosalate", availability_status: "sample_available", price_per_kg: 0, tags: [] },
];
const tpl = { template_name: "Cream", product_category: "skin_care", required_categories: [{ tag_name: "Emulsifier", requirement_type: "mandatory", warning_message: "Cream requires emulsifier" }, { tag_name: "Preservative", requirement_type: "mandatory" }, { tag_name: "Humectant", requirement_type: "optional" }, { tag_name: "Thickener", requirement_type: "optional" }] };
const L = (a) => a.map(([ingredient_id, ingredient_name, phase, percentage, role_note]) => ({ ingredient_id, ingredient_name, phase, percentage, role_note }));

// 100.25% total, sample-only ingredient, missing groups
let r = formulaChecks({ lines: L([["a", "Aqua", "A", "80"], ["g", "Glycerin", "A", "7", ""], ["s", "Homosalate", "B", "13.25"]]), ingredients: ings, template: tpl });
const by = (k) => r.items.find((i) => i.key === k);
assert.equal(by("total").level, "bad"); assert.match(by("total").title, /100\.25%/);
assert.equal(by("avail_sample_available").level, "warn");
assert.equal(by("usage").level, "warn");                       // glycerin 7% > max 5
assert.equal(by("grp_Emulsifier").level, "bad"); assert.equal(by("grp_Preservative").level, "bad");
assert.equal(by("grp_Humectant").level, "ok");                 // glycerin found by name
assert.equal(r.verdict.key, "bad"); assert.ok(r.score < 70);
assert.equal(r.cost.perKg, 7.8);
assert.equal(r.phases.A, 87); assert.equal(r.phases.B, 13.25);

// good formula
r = formulaChecks({ lines: L([["a", "Aqua", "A", "90"], [null, "Phenoxyethanol", "B", "1", "preservative"], [null, "Polysorbate 80", "B", "2"], ["g", "Glycerin", "A", "5"], [null, "Xanthan gum", "A", "2"]]), ingredients: ings, template: tpl, formula: { ph_min: 5, ph_max: 6 } });
assert.equal(r.total, 100); assert.equal(by("total") && r.items.find((i) => i.key === "total").level, "ok");
assert.equal(r.items.find((i) => i.key === "grp_Preservative").level, "ok"); assert.equal(r.items.find((i) => i.key === "grp_Emulsifier").level, "ok");
assert.equal(r.items.find((i) => i.key === "unlinked").level, "warn");  // 3 not in list

// no template: water-based without preservative is blocked
r = formulaChecks({ lines: L([["a", "Aqua", "A", "100"]]), ingredients: ings, template: null });
assert.equal(r.items.find((i) => i.key === "pres").level, "bad");
// duplicates, empty phase, empty formula
r = formulaChecks({ lines: L([["g", "Glycerin", "A", "3"], ["g", "Glycerin", "", "2"]]), ingredients: ings });
assert.ok(r.items.find((i) => i.key === "dup")); assert.ok(r.items.find((i) => i.key === "phase"));
r = formulaChecks({ lines: [], ingredients: ings }); assert.equal(r.verdict.key, "empty");
// version change
r = formulaChecks({ lines: L([["a", "Aqua", "A", "90"], ["g", "Glycerin", "A", "10"]]), ingredients: ings, prevLines: [{ ingredient_id: "a", ingredient_name: "Aqua", percentage: 95 }, { ingredient_id: "s", ingredient_name: "Homosalate", percentage: 5 }], versionNo: 2, formula: {} });
assert.deepEqual(r.diff.added.map((x) => x.name), ["Glycerin"]); assert.deepEqual(r.diff.removed.map((x) => x.name), ["Homosalate"]); assert.deepEqual(r.diff.changed[0], { name: "Aqua", from: 95, to: 90 });
assert.equal(r.items.find((i) => i.key === "why").level, "warn");
// template guess
assert.equal(guessTemplate([{ template_name: "Serum", product_category: "skin_care" }, { template_name: "Cream", product_category: "skin_care" }], { product_name: "skinoperf Vola serum" }).template_name, "Serum");

// trial
const t = trialChecks({ trial: { formula_id: "f", batch_size: 100, batch_size_unit: "g", decision: null }, items: [{ id: "1" }, { id: "2" }], weighed: { 1: { w: true } }, params: [{ parameter_name: "Texture", is_mandatory: true }], evals: [] });
assert.equal(t.items.find((i) => i.key === "weighed").title, "1 of 2 weighed"); assert.equal(t.items.find((i) => i.key === "eval").level, "warn");
console.log("npd-check tests passed");
