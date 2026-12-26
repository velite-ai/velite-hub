import test from "node:test";
import assert from "node:assert/strict";
import { apnFirm, apnKey, byApproval, findApproval, findListed, formulaLabel, headBlockers, litres, matches, readDensity } from "../src/lib/prodGeneric.js";

test("the company follows the approval number", () => {
  assert.equal(apnFirm("VP-12"), "VP"); assert.equal(apnFirm("rvh 15"), "VH"); assert.equal(apnFirm("VH-3"), "VH"); assert.equal(apnFirm("V-7"), ""); assert.equal(apnKey("RVH - 15"), "RVH15");
});
test("an approval number is taken from the sheet only when there is exactly one", () => {
  assert.equal(findApproval([["Approval No: RVH-15"], ["Ingredient"]]), "RVH-15");
  assert.equal(findApproval([["RVH-15"], ["rvh 15"]]).replace("-", ""), "RVH15");
  assert.equal(findApproval([["RVH-15"], ["RVH-16"]]), ""); assert.equal(findApproval([["MVP 3"]]), "");
});
test("details needed before saving; an existing generic formula keeps its name", () => {
  assert.deepEqual(headBlockers({ approval: "RVH-8", firm: "VH", name: "Lotion", density: "0.98" }), []);
  assert.equal(headBlockers({ approval: "VP-8", firm: "VH", name: "Lotion" })[0], "Approval number VP-8 belongs to VP, not VH");
  assert.equal(headBlockers({ approval: "", firm: "", name: "" }).length, 3);
  assert.deepEqual(headBlockers({ approval: "RVH-8", firm: "VH", name: "" }, { id: 1 }), []);
});
test("density and litres", () => {
  assert.equal(readDensity("").value, null); assert.equal(readDensity("").error, ""); assert.ok(readDensity("5").error); assert.ok(readDensity("abc").error);
  assert.equal(litres(98, 0.98), 100); assert.equal(litres(100, null), null);
});
test("search by brand and by a loosely typed approval number; natural order", () => {
  const x = { name: "Moisturising Lotion", approval_no: "RVH-8", brands: ["EXECALM LOTION"], kind: "generic" };
  assert.ok(matches(x, "execalm") && matches(x, "rvh 8") && matches(x, "") && !matches(x, "sunscreen"));
  assert.deepEqual([{ approval_no: "RVH-10" }, { approval_no: "RVH-2" }].sort(byApproval).map((a) => a.approval_no), ["RVH-2", "RVH-10"]);
  assert.equal(findListed("rvh8", [{ no: "RVH-8" }]).no, "RVH-8"); assert.equal(formulaLabel(x), "Moisturising Lotion · generic · RVH-8");
});
