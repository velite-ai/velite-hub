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
