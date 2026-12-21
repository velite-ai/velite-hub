import test from "node:test";
import assert from "node:assert/strict";
import { autoLink, suggest, rmKey, sameMap, visibleRms, dupGroups, similarTo } from "../src/lib/rmMatch.js";
const rms = [{ id: "RM001", name: "Carbopol Ultrez 21", inci: "Carbomer" }, { id: "RM002", name: "Niacinamide", inci: "Niacinamide" }, { id: "RM003", name: "Propanediol", inci: null }, { id: "RM004", name: "Glycerin", inci: "Glycerin" }, { id: "RM005", name: "GLYCERIN", inci: null }];
test("same name ignoring case, spacing, punctuation", () => { assert.equal(autoLink("niacin-amide ", rms).rm_id, "RM002"); assert.equal(autoLink(" NIACINAMIDE ", rms).rm_id, "RM002"); assert.equal(autoLink("Carbopol  Ultrez-21", rms).rm_id, "RM001"); });
test("same INCI name links when unique", () => { assert.equal(autoLink("Carbomer", rms).how, "same INCI name"); });
test("two items with the same name are never decided", () => { assert.equal(autoLink("Glycerin", rms).rm_id, null); });
test("remembered choice wins; ignored if item no longer exists", () => {
  assert.equal(autoLink("Pure water", rms, [{ key: rmKey("Pure water"), rm_id: "RM003" }]).rm_id, "RM003");
  assert.equal(autoLink("Pure water", rms, [{ key: rmKey("Pure water"), rm_id: "RM999" }]).rm_id, null);
});
test("suggestions are close names only", () => { assert.equal(suggest("Carbopol Ultrez", rms)[0].id, "RM001"); assert.equal(suggest("Zinc oxide", rms).length, 0); });
import { checkFormula } from "../src/lib/prodFormula.js";
test("unlinked ingredients block the upload when links are required", () => {
  const base = { name: "Gel", lines: [{ ingredient: "Water", unit: "KG", qty: 60 }, { ingredient: "Glycerin", unit: "KG", qty: 40, rm_id: "RM004" }], printedTotal: null };
  assert.equal(checkFormula(base).blockers.length, 0);
  const c = checkFormula(base, { requireLinks: true }); assert.equal(c.blockers.length, 1); assert.match(c.blockers[0], /1 ingredient is not linked/);
  base.lines[0].rm_id = "RM001"; assert.equal(checkFormula(base, { requireLinks: true }).blockers.length, 0);
  assert.equal(checkFormula(base, { requireLinks: true }).lines[0].rm_id, "RM001");
});

test("items marked as the same material count as one", () => {
  const same = sameMap([{ rm_id: "RM005", canonical_id: "RM004" }]);
  assert.equal(autoLink("Glycerin", rms, [], same).rm_id, "RM004");
  assert.equal(visibleRms(rms, same).some((r) => r.id === "RM005"), false);
  assert.equal(dupGroups(rms).length, 1); assert.equal(dupGroups(rms, same).length, 0);
});
test("similarTo lists exact punctuation matches and close names", () => {
  assert.equal(similarTo("glyc-erin", rms).exact.length, 2);
  assert.equal(similarTo("Zinc oxide", rms).exact.length, 0);
});
