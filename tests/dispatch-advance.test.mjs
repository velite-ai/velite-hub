import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceMaps, advanceParties, adjustOffer, parseAmount } from "../src/lib/dispatchAdvance.js";
import { readyRows, frReadyRows, byParty, buildTick } from "../src/lib/dispatchReady.js";
const a = (kind, amount, x = {}) => ({ source: "tp", party_key: "P", party_name: "ACME", kind, amount, created_at: "2026-12-20", ...x });
const day = "2026-12-23";
test("left = advance - adjusted; cancelled lines and the other type do not count", () => {
  const l = [a("advance", 50000), a("adjust", "30000.50", { order_id: "o" }), a("advance", 9, { cancelled_at: "x" }), a("advance", 7, { source: "fr" })];
  const m = advanceMaps(l, "tp"); assert.equal(m.left.get("P"), 19999.5); assert.equal(m.byOrder.get("o"), 30000.5);
  const p = advanceParties(l, "tp"); assert.equal(p.length, 1); assert.equal(p[0].left, 19999.5); assert.equal(p[0].lines.length, 3);
});
test("the offer is the smaller of pending and advance left", () => {
  assert.equal(adjustOffer({ value: 100, received: 20 }, 50), 50); assert.equal(adjustOffer({ value: 100, received: 70 }, 50), 30); assert.equal(adjustOffer({ value: 100, received: 120 }, 50), 0);
  assert.equal(parseAmount("₹1,50,000"), 150000); assert.equal(parseAmount("abc"), null); assert.equal(parseAmount("0"), null);
});
test("third-party: the adjusted advance lowers the pending and clears the payment warning", () => {
  const rows = (adv) => readyRows({ orders: [{ id: "o", party_id: "P", company_name: "ACME", brand_name: "B" }], packed: [{ order_id: "o", boxes: 5, packed_on: "2026-12-22" }], entries: [], lines: [], info: [{ order_id: "o", pi_state: "shared", invoice_value: 100000, received: 40000 }], day, advances: adv });
  const part = rows([a("advance", 90000), a("adjust", 25000, { order_id: "o" })])[0];
  assert.equal(part.paid, 40000); assert.equal(part.advance, 25000); assert.equal(part.received, 65000); assert.equal(byParty([part])[0].pending, 35000);
  assert.ok(part.warnings.some((w) => w.key === "pay"));
  const full = rows([a("adjust", 60000, { order_id: "o" })])[0]; assert.equal(full.warnings.length, 0);
  assert.equal(buildTick({ party: "ACME", orders: [full], qty: { o: "5" }, how: "", names: [], day }).row.received, 100000);
});
test("franchisee: console payment and advance are added", () => {
  const r = frReadyRows({ frOrders: [{ id: "f", party_code: "C", party_name: "X", net_payable: 1000, payment_amount: 200, status: "New" }], packed: [{ fr_order_id: "f", boxes: 1, packed_on: "2026-12-22" }], entries: [], info: [], day, advances: [a("adjust", 300, { source: "fr", party_key: "C", fr_order_id: "f" })] })[0];
  assert.equal(r.paid, 200); assert.equal(r.received, 500);
});

import { editPlan } from "../src/lib/dispatchAdvance.js";
test("correcting an advance: totals, the adjustments that change, and what is refused", () => {
  const L = [{ id: "a", kind: "advance", amount: 40000 }, { id: "u", kind: "adjust", amount: 40000 }, { id: "x", kind: "advance", amount: 999, cancelled_at: "z" }];
  assert.deepEqual(editPlan(L, "a", 48000), { got: 48000, used: 40000, left: 8000, change: {}, bad: false });
  assert.deepEqual(editPlan(L, "a", 48000, { u: "48,000" }), { got: 48000, used: 48000, left: 0, change: { u: 48000 }, bad: false });
  assert.equal(editPlan(L, "a", 30000).left, -10000); assert.deepEqual(editPlan(L, "a", 40000, { u: "40000" }).change, {}); assert.equal(editPlan(L, "a", 40000, { u: "" }).bad, true); assert.equal(editPlan(L, "a", 40000, { u: "0" }).bad, true); });
