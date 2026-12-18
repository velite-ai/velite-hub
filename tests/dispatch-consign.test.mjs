import test from "node:test"; import assert from "node:assert/strict";
import { unitOf, orderProgress, progressText, addressOptions } from "../src/lib/dispatchConsign.js";

const order = { id: "o1", qty: 100, order_qty: "100 tubes" };
test("unit comes from the order's own text", () => { assert.equal(unitOf("5000 tubes"), "tubes"); assert.equal(unitOf("1,200"), ""); assert.equal(unitOf(null), ""); });
test("progress by pieces: sent, ready, balance, state", () => {
  const es = [{ tpo_order_id: "o1", units: 60, cases: 2, dispatched_on: "2026-12-01" }, { tpo_order_id: "o1", units: 30, cases: 1 }, { tpo_order_id: "o1", units: 5, cancelled_at: "x" }, { tpo_order_id: "o2", units: 99 }];
  const p = orderProgress(order, es);
  assert.equal(p.sentUnits, 60); assert.equal(p.waitUnits, 30); assert.equal(p.balanceUnits, 10); assert.equal(p.state, "part sent"); assert.equal(p.closesWhen, "pieces");
  assert.equal(progressText(p), "60 of 100 tubes sent, 30 ready");
});
test("progress by boxes when no pieces are entered", () => {
  const p = orderProgress({ id: "o1", qty: 0, total_boxes: 10 }, [{ tpo_order_id: "o1", cases: 4, dispatched_on: "d" }, { tpo_order_id: "o1", cases: 7 }]);
  assert.equal(p.closesWhen, "boxes"); assert.equal(p.over, true); assert.equal(p.balanceBoxes, 0); assert.equal(p.fullySent, false);
  assert.equal(orderProgress({ id: "o1", total_boxes: 4 }, [{ tpo_order_id: "o1", cases: 4, dispatched_on: "d" }]).state, "all sent");
});
test("ordered quantity is the original one after part supplies", () => {
  assert.equal(orderProgress({ id: "o1", qty: 40, ordered_qty: 100 }, []).ordered, 100);
  assert.equal(orderProgress({ id: "o1", qty: 40 }, []).state, "none");
});
test("ship-to options: master address first, no duplicates", () => {
  const o = addressOptions("Plot 1,  Indore", [{ id: "a", label: "Wh", address: "plot 1, indore" }, { id: "b", label: "Delhi", address: "Karol Bagh" }]);
  assert.deepEqual(o.map((x) => x.key), ["main", "b"]);
  assert.deepEqual(addressOptions("", []), []);
});

import { orderParts, itemsText, linesUnits } from "../src/lib/dispatchConsign.js";
test("one bill with several orders: each order sees only its own line", () => {
  const entries = [{ id: "b1", cases: 5, dispatched_on: "2026-12-01", tpo_order_id: "o1" }, { id: "b2", cases: 1, tpo_order_id: "o2" }];
  const lines = [{ entry_id: "b1", order_id: "o1", cases: 3, units: 60 }, { entry_id: "b1", order_id: "o2", cases: 2, units: 30 }];
  const a = orderProgress({ id: "o1", qty: 100 }, entries, lines), b = orderProgress({ id: "o2", qty: 50 }, entries, lines);
  assert.equal(a.sentUnits, 60); assert.equal(a.sentBoxes, 3);
  assert.equal(b.sentUnits, 30); assert.equal(b.waitBoxes, 1); assert.equal(orderParts("o2", entries, lines).length, 2);
  assert.deepEqual(itemsText(entries[0], lines, [{ id: "o1", brand_name: "Gel" }, { id: "o2", brand_name: "Lotion" }]), ["Gel: 3 boxes · 60 pcs", "Lotion: 2 boxes · 30 pcs"]);
  assert.equal(linesUnits(entries[0], lines), 90);
});
