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
  assert.deepEqual(orderWarnings({ pi: "shared", value: 0, received: 500, balance: 3 }).map((w) => w.key), ["inv"]);   // no invoice value typed yet
  assert.deepEqual(orderWarnings({ pi: "none", value: 1000, received: 0, balance: 3 }).map((w) => w.key), ["pi", "pay"]);
  assert.equal(orderWarnings({ pi: "shared", value: 1000, received: 400, balance: 3 })[0].text, "Part payment received");
  assert.equal(orderWarnings({ pi: "shared", value: 1, received: 1, balance: 3 }).length, 0);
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

import { buildTick, lorryGroups, howOf } from "../src/lib/dispatchReady.js";
const rw = (id, balance, pi = "shared") => ({ id, product: `P${id}`, party: "ACME", partyId: "p1", balance, pi, order: { brand_name: `B${id}` } });
test("tick: one bill for the party, a line per order", () => {
  const t = buildTick({ party: "ACME", orders: [rw("a", 10), rw("b", 5)], qty: { a: "6", b: "" }, how: "delhivery", names: ["DELHIVERY"], day: "2026-12-23", by: "X" });
  assert.equal(t.row.cases, 6); assert.equal(t.lines.length, 1); assert.equal(t.row.transporter, "DELHIVERY"); assert.equal(t.row.instruction, null); assert.equal(t.row.plan_date, "2026-12-23"); assert.equal(t.row.pi_shared, true); assert.equal(t.over, false);
});
test("tick: free text goes to instruction; PI not shared on any line; more than balance is allowed but flagged", () => {
  const t = buildTick({ party: "ACME", orders: [rw("a", 3), rw("b", 5, "none")], qty: { a: "4", b: "5" }, how: "BY HAND", names: ["DELHIVERY"], day: "d" });
  assert.equal(t.row.cases, 9); assert.equal(t.row.instruction, "BY HAND"); assert.equal(t.row.pi_shared, false); assert.equal(t.over, true); assert.equal(t.lines.length, 2);
});
test("tick: refuses nothing typed, zero, fractions, text", () => {
  for (const q of [{}, { a: "0" }, { a: "2.5" }, { a: "x" }, { a: "-1" }]) assert.ok(buildTick({ party: "A", orders: [rw("a", 5)], qty: q, how: "", names: [], day: "d" }).error);
});
test("lorry groups: by how to send, unwritten last", () => {
  const g = lorryGroups([{ party_name: "A", cases: 5, transporter: "VRL" }, { party_name: "B", cases: 3, transporter: "vrl" }, { party_name: "C", cases: 2 }, { party_name: "A", cases: 1, instruction: "BY HAND" }]);
  assert.deepEqual(g.map((x) => [x.label, x.boxes, x.bills]), [["BY HAND", 1, 1], ["VRL", 8, 2], ["How to send not written", 2, 1]]);
  assert.deepEqual(g[1].parties, ["A", "B"]); assert.equal(howOf({ transporter: "X", instruction: "X" }), "X");
});

import { frReadyRows, buildFrTicks, frOpen, frDispatched } from "../src/lib/dispatchReady.js";
const fo = (id, extra = {}) => ({ id, party_name: "FRP", party_code: "F1", status: "Proforma Sent", net_payable: 50000, payment_amount: 0, proforma_no: "PI-1", cases: 0, ...extra });
test("franchisee picker: everything not dispatched in the console", () => {
  assert.equal(frOpen(fo("a")), true);
  for (const x of [{ status: "Delivered" }, { status: "In Transit" }, { dispatched_at: "2026-12-01" }, { builty_no: "LR1" }, { status: "Cancelled" }]) assert.equal(frDispatched(fo("a", x)), true);
});
test("franchisee ready rows: packed - sent, console-dispatched orders drop out", () => {
  const packed = [{ fr_order_id: "a", boxes: 6, packed_on: "2026-12-20" }, { fr_order_id: "g", boxes: 4, packed_on: "2026-12-20" }];
  const entries = [{ id: "e", source: "fr", fr_order_id: "a", cases: 2, created_at: "2026-12-22T05:00:00Z", plan_date: "2026-12-23" }];
  const r = frReadyRows({ frOrders: [fo("a"), fo("g", { status: "Delivered" })], packed, entries, info: [], day: "2026-12-23" });
  assert.equal(r.length, 1); assert.equal(r[0].ready, 6); assert.equal(r[0].toGo, 2); assert.equal(r[0].balance, 4); assert.equal(r[0].kind, "fr"); assert.equal(r[0].pi, "shared");
});
test("franchisee: PI and payment typed here win over the console's", () => {
  const packed = [{ fr_order_id: "a", boxes: 3, packed_on: "2026-12-20" }];
  const r = frReadyRows({ frOrders: [fo("a", { payment_amount: 50000 })], packed, entries: [], info: [{ fr_order_id: "a", pi_state: "none", received: 100 }], day: "2026-12-23" })[0];
  assert.equal(r.pi, "none"); assert.equal(r.received, 100);
  const r2 = frReadyRows({ frOrders: [fo("a", { payment_amount: 50000 })], packed, entries: [], info: [{ fr_order_id: "a", invoice_value: 48000 }], day: "2026-12-23" })[0];
  assert.equal(r2.received, 50000); assert.equal(r2.value, 48000); assert.equal(r2.ordered, 50000); assert.equal(r2.warnings.length, 0);
});
test("franchisee invoice value: typed, else console invoice, else proforma, else order value", () => {
  const packed = [{ fr_order_id: "a", boxes: 3, packed_on: "2026-12-20" }];
  const row = (x, info = []) => frReadyRows({ frOrders: [fo("a", x)], packed, entries: [], info, day: "2026-12-23" })[0];
  let r = row({}); assert.equal(r.value, 50000); assert.equal(r.valueFrom, "order"); assert.ok(!r.warnings.some((w) => w.key === "inv")); assert.ok(r.warnings.some((w) => w.key === "pay"));
  r = row({ proforma_amount: 51000 }); assert.equal(r.value, 51000); assert.equal(r.valueFrom, "proforma");
  r = row({ proforma_amount: 51000, invoice_amount: 49500 }); assert.equal(r.value, 49500); assert.equal(r.valueFrom, "invoice");
  r = row({ invoice_amount: 49500 }, [{ fr_order_id: "a", pi_state: "shared", invoice_value: 48000 }]); assert.equal(r.value, 48000); assert.equal(r.valueFrom, "typed"); assert.equal(r.consoleValue, 49500);
  r = row({ invoice_amount: 49500 }, [{ fr_order_id: "a", pi_state: "shared", invoice_value: null }]); assert.equal(r.value, 49500);
  assert.equal(row({ net_payable: null }).value, 0);
});
test("franchisee tick: one bill per order; a second open bill is refused", () => {
  const rows = frReadyRows({ frOrders: [fo("a"), fo("b")], packed: [{ fr_order_id: "a", boxes: 5, packed_on: "2026-12-20" }, { fr_order_id: "b", boxes: 3, packed_on: "2026-12-20" }], entries: [], info: [], day: "2026-12-23" });
  const t = buildFrTicks({ orders: rows, qty: { a: "5", b: "3" }, how: "VRL", names: ["VRL"], day: "2026-12-23", by: "X" });
  assert.equal(t.rows.length, 2); assert.equal(t.rows[0].fr_order_id, "a"); assert.equal(t.rows[0].transporter, "VRL"); assert.equal(t.over, false);
  assert.ok(buildFrTicks({ orders: rows, qty: { a: "1" }, how: "", names: [], day: "d", openBills: [{ fr_order_id: "a" }] }).error);
  assert.ok(buildFrTicks({ orders: rows, qty: { a: "0" }, how: "", names: [], day: "d" }).error);
});

import { balanceRows, waitLevel, daysBetween, reasonsOf } from "../src/lib/dispatchReady.js";
test("waiting levels", () => { assert.equal(daysBetween("2026-12-20", "2026-12-23"), 3); assert.equal(daysBetween("2026-12-25", "2026-12-23"), 0); assert.deepEqual([2, 3, 6, 7].map(waitLevel), ["ok", "amber", "amber", "red"]); });
test("balance rows: reasons in words, oldest first, only balance above 0", () => {
  const rows = readyRows({ ...base, orders: [o("a", "ACME", { total_boxes: 20 }), o("b", "ZED"), o("c", "OLD")], packed: [{ order_id: "a", boxes: 10, packed_on: "2026-12-19" }, { order_id: "b", boxes: 4, packed_on: "2026-12-22" }, { order_id: "c", boxes: 1, packed_on: "2026-12-10" }],
    entries: [{ id: "e", source: "tp", created_at: "2026-12-22T05:00:00Z", dispatched_on: "2026-12-22" }], lines: [{ entry_id: "e", order_id: "c", cases: 1 }], info: [{ order_id: "b", pi_state: "shared", received: 100000, invoice_value: 90000 }] });
  const b = balanceRows(rows, "2026-12-23");
  assert.deepEqual(b.map((x) => x.party), ["ACME", "ZED"]);           // OLD is fully sent
  assert.equal(b[0].days, 4); assert.equal(b[0].level, "amber"); assert.equal(b[0].boxes, 10);
  assert.ok(b[0].reasons.includes("Invoice value not entered")); assert.ok(b[0].reasons.some((x) => x.startsWith("Rest of the order not packed yet (10 of 20")));
  assert.deepEqual(b[1].reasons, []); assert.equal(b[1].level, "ok");
  assert.equal(reasonsOf({ warnings: [], orderBoxes: null, packed: 3 }).length, 0);
});

test("invoice value is typed, not the order value; a bill carries it only when the whole balance goes", () => {
  const r1 = { id: "a", product: "P", party: "ACME", partyId: "p", balance: 10, pi: "shared", value: 90000, received: 90000, order: { brand_name: "B" } };
  const full = buildTick({ party: "ACME", orders: [r1], qty: { a: "10" }, how: "", names: [], day: "d" });
  assert.equal(full.row.amount, 90000); assert.equal(full.row.received, 90000);
  const part = buildTick({ party: "ACME", orders: [r1], qty: { a: "4" }, how: "", names: [], day: "d" });
  assert.equal(part.row.amount, null); assert.equal(part.row.received, null);
});

import { slipEditNotes, lastEdit } from "../src/lib/dispatchReady.js";
test("editing a slip: reminders only when something needs a look", () => {
  const row = { id: "o1", packed: 20, balance: 5 }, slip = { boxes: 20 }, f = (x) => ({ slip, row, today: "2026-12-23", form: { order_id: "o1", boxes: "20", packed_on: "2026-12-22", ...x } });
  assert.deepEqual(slipEditNotes(f({})), []); assert.deepEqual(slipEditNotes(f({ boxes: "15" })), []);
  assert.match(slipEditNotes(f({ boxes: "14" }))[0], /15 boxes are already sent.*only 14/);
  assert.equal(slipEditNotes(f({ order_id: "o2" })).length, 2); assert.match(slipEditNotes(f({ packed_on: "2026-12-24" }))[0], /after today/);
});
test("last edit of a slip", () => { assert.equal(lastEdit({}), null); assert.deepEqual(lastEdit({ edits: [{ by: "A", at: "x", was: { boxes: 8 } }] }), { by: "A", at: "x", boxes: 8 }); });
