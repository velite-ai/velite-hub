import test from "node:test";
import assert from "node:assert/strict";
import { computeReadiness, withReserved, shortLines } from "../src/lib/tpReadiness.js";

const M = [{ purchase_key: "B", material_name: "Bottle A 100ml", stock_qty: 1200, is_active: true, print_kind: "Unprinted" }, { purchase_key: "C", material_name: "Cap A", stock_qty: 5000, is_active: true }, { purchase_key: "OLD", material_name: "Old jar", stock_qty: 9000, is_active: false }];
const o = (id, qty, date) => ({ id, brand_name: `P${id}`, pack_size: "100ML", order_qty: String(qty), actual_order_date: date });
const p = (order_id, item_type, required_qty, x = {}) => ({ id: `${order_id}-${item_type}`, order_id, item_type, required_qty, ...x });
const run = (orders, packing, reserves = [], x = {}) => computeReadiness(orders, { materials: M, packing, reserves, ...x });

test("Ready or short comes from the order's own list and Purchase stock, without any BOM", () => {
  const r = run([o("1", 1000, "2026-10-01")], [p("1", "BOTTLE A 100ML ", 1000), p("1", "Cap A", 1000)]).get("1");
  assert.equal(r.status, "ready"); assert.equal(r.lines.length, 2); assert.equal(r.rawWhy, "No formula chosen (Product Master)");
});
test("the oldest order gets the stock first; a reservation goes before it", () => {
  const os = [o("new", 1000, "2026-11-01"), o("old", 1000, "2026-10-01")], ps = [p("new", "Bottle A 100ml", 1000), p("old", "Bottle A 100ml", 1000)];
  let r = run(os, ps); assert.equal(r.get("old").status, "ready"); assert.equal(shortLines(r.get("new"))[0].short, 800);
  r = run(os, ps, [{ order_id: "new", purchase_key: "B", qty: 1000 }]);
  assert.equal(r.get("new").status, "ready"); assert.equal(shortLines(r.get("old"))[0].short, 800);
});
test("a general name, a switched-off item and a missing quantity are named, not called short", () => {
  const r = run([o("1", 100, "2026-10-01")], [p("1", "MONO CARTONS", 100, { available_qty: 0 }), p("1", "Old jar", 100), p("1", "Cap A", 0)]).get("1");
  assert.equal(r.status, "cannot"); assert.deepEqual(r.reasons, ["2 items are not chosen from the Purchase list", "1 item has no quantity"]);
});
test("party material is not checked; stock typed by hand never makes an item enough", () => {
  assert.equal(run([o("1", 100, "2026-10-01")], [p("1", "Party jar", 100, { by_party: true })]).get("1").status, "ready");
  assert.equal(run([o("1", 100, "2026-10-01")], [p("1", "MONO CARTONS", 100, { available_qty: 500 })]).get("1").status, "cannot");
});
test("an item listed twice shares one reservation and one stock", () => {
  const r = run([o("1", 1000, "2026-10-01"), o("0", 700, "2026-09-01")], [p("1", "Bottle A 100ml", 500), { ...p("1", "Bottle A 100ml", 500), id: "twin" }, p("0", "Bottle A 100ml", 700)], [{ order_id: "1", purchase_key: "B", qty: 500 }]);
  assert.equal(r.get("0").lines[0].allocated, 700); assert.equal(r.get("1").lines.reduce((a, l) => a + l.allocated, 0), 500);
});
test("packing stage done: nothing is compared and its stock is free for others", () => {
  const r = run([o("1", 1000, "2026-10-01"), o("2", 1200, "2026-11-01")], [p("1", "Bottle A 100ml", 1000), p("2", "Bottle A 100ml", 1200)], [{ order_id: "1", purchase_key: "B", qty: 1000 }], { stages: [{ order_id: "1", stage: "packing", done_date: "2026-12-01" }] });
  assert.equal(r.get("1").status, "ready"); assert.equal(r.get("2").status, "ready");
});
test("a reserved item missing from the list is put back with the order's quantity, once", () => {
  const os = [o("1", 380, "2026-10-01"), o("2", 500, "2026-10-01")], ps = [p("2", "Bottle A 100ml", 500)], rs = [{ order_id: "1", purchase_key: "B", qty: 38 }, { order_id: "2", purchase_key: "B", qty: 500 }];
  const w = withReserved(ps, rs, M, os);
  assert.equal(w.length, 2); assert.equal(w[1].required_qty, 380); assert.equal(w[1]._reserved, true); assert.equal(w[1].id, null); assert.equal(w[1].kind, "unprinted");
  assert.equal(withReserved(w, rs, M, os).length, 2);
});
test("no items on the order yet: cannot check", () => assert.deepEqual(run([o("1", 100, "2026-10-01")], []).get("1").reasons, ["No packing items on the order yet"]));
