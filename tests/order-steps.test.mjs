import test from "node:test";
import assert from "node:assert/strict";
import { ORDER_STEPS, stepStates } from "../src/lib/orderSteps.js";

test("empty order: nothing started", () => {
  const s = stepStates({}, 0);
  assert.equal(s.order.state, "none");
  assert.equal(s.packing.state, "todo");
  assert.equal(ORDER_STEPS.length, 8);
});
test("order step lists what is missing", () => {
  const s = stepStates({ company_name: "A", brand_name: "B" }, 0);
  assert.equal(s.order.state, "todo");
  assert.match(s.order.note, /quantity/);
  assert.equal(stepStates({ company_name: "A", brand_name: "B", order_qty: "10", order_value: "500" }).order.state, "done");
});
test("dispatch partial vs done, production flow", () => {
  assert.equal(stepStates({ dispatch_date: "2026-12-01" }).dispatch.state, "todo");
  assert.equal(stepStates({ dispatch_date: "d", invoice_no: "i", dispatched_qty: "5" }).dispatch.state, "done");
  assert.equal(stepStates({ batch_status: "Under Production" }).production.state, "todo");
  assert.equal(stepStates({ batch_status: "Production Done" }).production.state, "done");
  assert.equal(stepStates({ batch_status: "No Status" }).production.state, "none");
});
