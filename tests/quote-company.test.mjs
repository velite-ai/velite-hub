import test from "node:test";
import assert from "node:assert/strict";
import { approvalFirm, companyFor } from "../src/lib/quoteRules.js";
const cs = [{ id: "h", short_code: "VH", is_active: true }, { id: "p", short_code: "VP", is_active: true }];
test("the approval number says which company", () => {
  for (const x of ["VP086", "vp 86", " VP-086"]) assert.equal(approvalFirm(x), "VP");
  for (const x of ["RVH-17", "RVH- 117", "rvh-1"]) assert.equal(approvalFirm(x), "VH");
  for (const x of ["", null, "VP", "R", "ABC1"]) assert.equal(approvalFirm(x), null);
});
test("one company for the quote, or mixed", () => {
  assert.equal(companyFor(["VP086", ""], cs).company.id, "p"); assert.equal(companyFor(["RVH-1", "RVH- 2"], cs).company.id, "h");
  assert.equal(companyFor(["VP086", "RVH-1"], cs).mixed, true); assert.equal(companyFor(["VP086", "RVH-1"], cs).company, null);
  assert.deepEqual(companyFor([""], cs), { company: null, mixed: false, no: null });
});
