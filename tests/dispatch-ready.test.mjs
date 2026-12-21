import { test } from "node:test";
import assert from "node:assert/strict";
import { readyRows, readyStats, byParty, parseSlip, orderWarnings, READY_FROM } from "../src/lib/dispatchReady.js";

const after = "2026-12-22T05:00:00Z", before = "2026-12-01T05:00:00Z";
const o = (id, party, extra = {}) => ({ id, company_name: party, party_id: party, brand_name: `P${id}`, order_value: 100000, order_status: "New", batch_status: "x", ...extra });
const base = { orders: [o("a", "ACME"), o("b", "ACME"), o("c", "ZED")], day: "2026-12-23", info: [], packed: [], entries: [], lines: [] };

test("nothing packed: nothing is ready (fresh start)", () => {
  assert.equal(readyRows(base).length, 0);
});
test("ready = packed; slips dated after the day are not counted", () => {
  const r = readyRows({ ...base, packed: [{ order_id: "a", boxes: 10, packed_on: "2026-12-22" }, { order_id: "a", boxes: 5, packed_on: "2026-12-24" }] });
  assert.equal(r.length, 1); assert.equal(r[0].ready, 10); assert.equal(r[0].balance, 10);
});
test("cancelled slips and closed orders are left out", () => {
  const r = readyRows({ ...base, orders: [o("a", "ACME", { order_status: "Closed" }), o("b", "ACME")], packed: [{ order_id: "a", boxes: 3, packed_on: "2026-12-22" }, { order_id: "b", boxes: 4, packed_on: "2026-12-22", cancelled_at: "x" }] });
  assert.equal(r.length, 0);
});
test("the card identity: Ready = Dispatched + Going today + Balance", () => {
  const entries = [
    { id: "e1", source: "tp", created_at: after, dispatched_on: "2026-12-22", plan_date: "2026-12-22" },   // sent yesterday
    { id: "e2", source: "tp", created_at: after, dispatched_on: "2026-12-23", plan_date: "2026-12-23" },   // sent today
    { id: "e3", source: "tp", created_at: after, plan_date: "2026-12-23" },                                // ticked today
    { id: "e4", source: "tp", created_at: after },                                                         // not ticked
  ];
  const lines = [{ entry_id: "e1", order_id: "a", cases: 10 }, { entry_id: "e2", order_id: "a", cases: 8 }, { entry_id: "e3", order_id: "a", cases: 6 }, { entry_id: "e4", order_id: "a", cases: 2 }];
  const rows = readyRows({ ...base, entries, lines, packed: [{ order_id: "a", boxes: 40, packed_on: "2026-12-20" }] });
  const r = rows[0];
  assert.equal(r.ready, 30); assert.equal(r.dispatched, 8); assert.equal(r.toGo, 6); assert.equal(r.balance, 16);
  const s = readyStats(rows); assert.equal(s.ready, s.dispatched + s.toGo + s.balance);
});
test("old bills (before the go-live) and cancelled bills are ignored", () => {
  const entries = [{ id: "e1", source: "tp", created_at: before, dispatched_on: "2026-12-10" }, { id: "e2", source: "tp", created_at: after, cancelled_at: "x", dispatched_on: "2026-12-10" }, { id: "e3", source: "fr", created_at: after, dispatched_on: "2026-12-10" }];
  const lines = ["e1", "e2", "e3"].map((id) => ({ entry_id: id, order_id: "a", cases: 5 }));
  const r = readyRows({ ...base, entries, lines, packed: [{ order_id: "a", boxes: 12, packed_on: "2026-12-20" }] });
  assert.equal(r[0].ready, 12);
  assert.ok(READY_FROM > before);
});
test("warnings only: PI and payment", () => {
  assert.deepEqual(orderWarnings({ pi: "shared", value: 1000, received: 1000, balance: 3 }), []);
  assert.deepEqual(orderWarnings({ pi: "none", value: 1000, received: 0, balance: 3 }).map((w) => w.key), ["pi", "pay"]);
  assert.equal(orderWarnings({ pi: "shared", value: 1000, received: 400, balance: 3 })[0].text, "Part payment received");
  assert.equal(orderWarnings({ pi: "shared", value: 0, received: 0, balance: 3 }).length, 0);
  assert.equal(orderWarnings({ pi: "shared", value: 10, received: 10, balance: -2 })[0].key, "over");
});
test("party rows add their orders up, parties with balance first", () => {
  const rows = readyRows({ ...base, packed: [{ order_id: "a", boxes: 4, packed_on: "2026-12-20" }, { order_id: "b", boxes: 6, packed_on: "2026-12-20" }, { order_id: "c", boxes: 1, packed_on: "2026-12-20" }] });
  const p = byParty(rows); assert.equal(p[0].party, "ACME"); assert.equal(p[0].balance, 10); assert.equal(p[0].orders.length, 2); assert.equal(p[1].party, "ZED");
});
test("packing slip: whole boxes above zero", () => {
  assert.ok(parseSlip({ boxes: "", packed_on: "2026-12-22" }).error);
  assert.ok(parseSlip({ boxes: "0", packed_on: "2026-12-22" }).error);
  assert.ok(parseSlip({ boxes: "9", packed_on: "" }).error);
  const ok = parseSlip({ boxes: "12", packed_on: "2026-12-22", slip_no: " S-5 " }); assert.equal(ok.row.boxes, 12); assert.equal(ok.row.slip_no, "S-5");
});
