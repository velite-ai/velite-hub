import test from "node:test";
import assert from "node:assert/strict";
import { asksOf, linkRow, productState } from "../src/lib/productMaster.js";

const F = [{ code: "ANA", name: "ANAROOT SHAMPOO 150ML", fill_ml: 150 }, { code: "JAYA", name: "DR.JAYA EXULT HAIR REVITALISING SHAMPOO 150ML", fill_ml: 150 }, { code: "SCRUF", name: "CLEARSCRUF CREAM 30GM", fill_ml: 30 }, { code: "ANA2", name: "ANAROOT SHAMPOO 150 ML", fill_ml: 150 }];
const A = [{ approval_no: "RVH-58", formula_code: "ANA", product_name: "Anaroot" }];
const g = (brand, pack, approvals = []) => ({ key: "k", brand, pack, approvals });
const ok = (code) => ({ status: "ok", code }), no = { status: "no_product", message: "Not in BOM" };
const S = (grp, link, ans) => productState(grp, link, ans, F, A);

test("exact when the BOM finds the same product, linked or not", () => {
  assert.equal(S(g("ANAROOT SHAMPOO", "150ML", ["RVH-58"]), { formula_code: "ANA" }, [ok("ANA")]).state, "exact");
  assert.deepEqual([S(g("ANAROOT SHAMPOO", "150ML"), undefined, [ok("ANA")])].map((x) => [x.state, x.offer])[0], ["exact", "ANA"]);
  assert.equal(S(g("ANAROOT SHAMPOO", "150ML"), { formula_code: "ANA2" }, [ok("ANA")]).state, "exact"); // entered twice in the BOM
});
test("a link to another product is flagged and the right one offered", () => {
  const st = S(g("DR.JAYA EXULT HAIR REVITALISING SHAMPOO", "150 ML", ["RVH-9"]), { formula_code: "ANA" }, [ok("JAYA")]);
  assert.equal(st.state, "check"); assert.equal(st.offer, "JAYA");
});
test("a different spelling needs a person, a different size is flagged", () => {
  assert.equal(S(g("CLEARSCURF CREAM", "30G"), { formula_code: "SCRUF" }, [no]).state, "look");
  assert.match(S(g("CLEARSCURF CREAM", "30G"), { formula_code: "SCRUF" }, [no]).note, /written differently/);
  assert.equal(S(g("CLEARSCURF CREAM", "50G"), { formula_code: "SCRUF" }, [no]).state, "check");
});
test("two approval numbers: exact only when both agree", () => {
  assert.equal(S(g("ANAROOT SHAMPOO", "150ML", ["RVH-58", "RVH-9"]), { formula_code: "ANA" }, [ok("ANA"), no]).state, "look");
});
test("confirmed counts only for the formula that was confirmed", () => {
  assert.equal(S(g("X", "30G"), { formula_code: "SCRUF", confirmed_formula: "SCRUF" }, [no]).state, "done");
  assert.notEqual(S(g("X", "30G"), { formula_code: "SCRUF", confirmed_formula: "ANA" }, [no]).state, "done");
});
test("not linked, no answers, no approval number", () => {
  assert.equal(S(g("SOMETHING NEW", "30G"), undefined, [no]).state, "none");
  assert.equal(S(g("SOMETHING NEW", "30G"), undefined, []).state, "none");
  assert.equal(asksOf(g("A", "1")).length, 1);
  assert.deepEqual(linkRow(g("A", "1"), "ANA"), { product_key: "k", brand_name: "A", pack_size: "1", formula_code: "ANA", confirmed_formula: "ANA" });
});
