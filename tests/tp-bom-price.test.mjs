import test from "node:test";
import assert from "node:assert/strict";
import { moveBlockers, moveWarnings, moveMessage, priceFill, linkedPriceFor } from "../src/lib/tpRules.js";

const o = { batch_status: "Under Printing", order_qty: "2000", qty: 2000, order_price: null, order_value: 0 };
test("an empty price or quantity warns but does not block", () => {
  const next = { ...o, batch_status: "Can be processed" };
  assert.deepEqual(moveBlockers(o, next), []);
  assert.deepEqual(moveWarnings(o, next), ["price"]);
  assert.deepEqual(moveWarnings(o, { ...next, qty: null, order_qty: "" }), ["quantity", "price"]);
  assert.deepEqual(moveWarnings(o, o), []);
  assert.deepEqual(moveWarnings(o, { ...o, batch_status: "On Hold" }), []);
});
test("closing still needs the dispatch details", () => {
  const b = moveBlockers(o, { ...o, batch_status: "Order Closed" });
  assert.deepEqual(b[0].fill, ["dispatch date", "invoice number", "dispatched quantity"]);
  assert.deepEqual(moveBlockers(o, { ...o, batch_status: "Order Closed", dispatch_date: "2026-12-22", invoice_no: "1", dispatched_qty: 5 }), []);
});
test("the BOM price fills only an empty price and never touches an entered value", () => {
  assert.deepEqual(priceFill(o, 42), { order_price: "42", order_value: 84000 });
  assert.deepEqual(priceFill({ ...o, order_qty: "", qty: null }, 42), { order_price: "42", order_value: 0 });
  assert.equal(priceFill({ ...o, order_price: "36.5" }, 42), null);
  assert.equal(priceFill({ ...o, order_value: 91250 }, 42), null);
  assert.equal(priceFill(o, 0), null); assert.equal(priceFill(o, undefined), null);
});
test("messages say what was filled and what is missing", () => {
  assert.equal(moveMessage("Batch status updated.", null, ["price"]), "Batch status updated. Still missing: price.");
  assert.match(moveMessage("Done.", { order_price: "42" }, []), /₹42 filled from the BOM/);
});
test("a linked formula is offered with its own name", () => {
  const maps = [{ product_key: "DERMEDALOTION|100ML", formula_code: "COL" }];
  const got = linkedPriceFor({ brand: "Dermeda Lotion", pack: "100 ml" }, maps, [{ code: "COL", name: "COLEXI LOTION" }], [{ code: "COL", sell_price: 38 }]);
  assert.deepEqual(got, { price: "38", code: "COL", name: "COLEXI LOTION" });
  assert.equal(linkedPriceFor({ brand: "Dermeda Lotion", pack: "100 ml" }, maps, [], [{ code: "COL", sell_price: 0 }]), null);
});
