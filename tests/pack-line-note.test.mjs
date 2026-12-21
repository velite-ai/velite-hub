import test from "node:test"; import assert from "node:assert/strict";
import { lineNote } from "../src/lib/packLineNote.js";
test("notes a line that differs from the order quantity", () => {
  const L = (q, x = {}) => ({ item_type: "BOTTLE", required_qty: q, ...x });
  assert.equal(lineNote(L("3000"), "3000"), ""); assert.equal(lineNote(L(3000), "3,000"), "");
  assert.match(lineNote(L("2000"), "3000"), /^1,000 fewer than the order \(3,000\)/);
  assert.match(lineNote(L("3200"), "3000"), /^200 more than the order \(3,000\)/);
  assert.match(lineNote(L("0"), "1050"), /^1,050 fewer/);
});
test("no note for party material, empty lines, empty quantity or an unknown order quantity", () => {
  assert.equal(lineNote({ item_type: "X", required_qty: "5", by_party: true }, "100"), "");
  assert.equal(lineNote({ item_type: "", required_qty: "5" }, "100"), "");
  assert.equal(lineNote({ item_type: "X", required_qty: "" }, "100"), "");
  assert.equal(lineNote({ item_type: "X", required_qty: "5" }, ""), ""); assert.equal(lineNote({ item_type: "X", required_qty: "5" }, "abc"), "");
});
