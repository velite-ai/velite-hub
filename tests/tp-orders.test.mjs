// Run with: node tests/tp-orders.test.mjs
import assert from "node:assert/strict";
import { availability, packingRoll, dashboardOf, isOpen, repeatedOrder, rateCheck, actualOrderDate, qtyOf, normName, addDays } from "../src/lib/tpOrders.js";

assert.equal(availability(100, 100), "Available"); assert.equal(availability(100, 150), "Available"); assert.equal(availability(100, 40), "Partial");
assert.equal(availability(100, 0), "Not Available"); assert.equal(availability(0, 0), "Not Available");
assert.equal(packingRoll([]), "Not Added");
assert.equal(packingRoll([{ availability_status: "Available" }, { availability_status: "Partial" }]), "Partial");
assert.equal(packingRoll([{ availability_status: "Available" }, { availability_status: "Partial" }, { availability_status: "Not Available" }]), "Not Available");
assert.equal(packingRoll([{ required_qty: 10, available_qty: 10 }]), "Available");
assert.equal(actualOrderDate("2026-10-01", "2026-10-05"), "2026-10-05"); assert.equal(actualOrderDate("2026-10-01", ""), "2026-10-01");
assert.equal(qtyOf("2,580 pcs"), 2580); assert.equal(qtyOf(""), 0); assert.equal(normName("Cutapro  Nano Gel 50 GM"), "CUTAPRONANOGEL50G");
assert.equal(addDays("2026-12-28", 7), "2027-01-04");

const today = "2026-12-08";
const base = { order_status: "New", batch_status: "No Status", packing_overall_status: "Available" };
const orders = [
  { id: 1, ...base, expected_dispatch_date: "2026-12-10" },                                         // due soon
  { id: 2, ...base, expected_dispatch_date: "2026-12-01" },                                         // delayed
  { id: 3, ...base, expected_dispatch_date: "2026-12-20", packing_overall_status: "Partial" },      // packing issue
  { id: 4, ...base, batch_status: "Order Closed", expected_dispatch_date: "2026-12-01", packing_overall_status: "Not Available" }, // finished: ignored everywhere
  { id: 5, ...base, order_status: "Dispatched", expected_dispatch_date: "2026-12-02" },             // dispatched: not delayed
  { id: 6, ...base, batch_status: "Under Production" },
  { id: 7, ...base, order_status: "Closed" }, { id: 8, ...base, deleted_at: "2026-12-01" },
];
const d = dashboardOf(orders, today);
assert.deepEqual(d.open.map((o) => o.id), [1, 2, 3, 5, 6]);
assert.deepEqual(d.due.map((o) => o.id), [1]); assert.deepEqual(d.delayed.map((o) => o.id), [2]);
assert.deepEqual(d.packingIssues.map((o) => o.id), [3]); assert.deepEqual(d.underProduction.map((o) => o.id), [6]);
assert.equal(isOpen(orders[3]), false);

// a copied order is found; the order itself is not its own copy
const o1 = { id: "a", company_name: "Papillon", brand_name: "Sebomoist Cream", order_qty: "2580", order_date: "2026-07-31" };
assert.equal(repeatedOrder([o1], { id: "b", company_name: "PAPILLON ", brand_name: "SEBOMOIST  CREAM", order_qty: "2,580", order_date: "2026-07-31" })?.id, "a");
assert.equal(repeatedOrder([o1], o1), null); assert.equal(repeatedOrder([o1], { id: "c", ...o1, order_qty: "2500" }), null);

// agreed rate: 1000 pcs at 52.50 ex GST (18%) = 52,500 or 61,950
const c = { rate_per_unit_ex_gst: 52.5, gst_percent: 18 };
assert.equal(rateCheck({ order_qty: "1000", order_value: 52500 }, c).state, "ok");
assert.equal(rateCheck({ order_qty: "1000", order_value: 61950 }, c).state, "ok");
assert.equal(rateCheck({ order_qty: "1000", order_value: 48000 }, c).state, "differs");
assert.equal(rateCheck({ order_qty: "1000", order_value: 0 }, c).state, "unknown"); assert.equal(rateCheck({ order_qty: "1000", order_value: 5 }, null).state, "unknown");
console.log("third-party order tests passed");
