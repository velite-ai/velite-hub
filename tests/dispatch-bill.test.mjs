import test from "node:test";
import assert from "node:assert/strict";
import { billItems, billProduct, billRow, billGaps, billUnits } from "../src/lib/dispatchBill.js";
import { dispatchMail, whatsappPreview } from "../src/lib/dispatchMail.js";

const orders = [{ id: "o1", brand_name: "Sun Gel", pack_size: "50g" }, { id: "o2", brand_name: "Face Wash", pack_size: "100ml" }];
const bill = { id: "e1", party_name: "ABC Pharma", ref_no: "INV-9", dispatched_on: "2026-12-20", transporter: "TCI", lr_no: "LR1", invoice_path: "a.pdf", bilty_path: "b.pdf", tpo_order_id: "o1", cases: 5, units: null };

test("one bill, several orders: each product with its own quantity, no 'part supply' wording", () => {
  const lines = [{ entry_id: "e1", order_id: "o1", cases: 3, units: 500 }, { entry_id: "e1", order_id: "o2", cases: 2, units: 200 }, { entry_id: "other", order_id: "o2", cases: 9, units: 900 }];
  const items = billItems(bill, lines, orders);
  assert.equal(items.length, 2); assert.equal(billUnits(items), 700);
  assert.equal(billProduct(items), "Sun Gel 50g – 500 pcs, Face Wash 100ml – 200 pcs");
  const row = billRow(bill, items, { email: "p@x.in" });
  assert.equal(row.dispatched_qty, 700); assert.equal(row.invoice_no, "INV-9"); assert.equal(row.entry_id, "e1");
  const m = dispatchMail(row);
  assert.match(m.body, /Products:\n {2}• Sun Gel 50g – 500 pcs\n {2}• Face Wash 100ml – 200 pcs/);
  assert.match(m.body, /Quantity dispatched: 700 pcs/);
  assert.doesNotMatch(m.body + m.subject, /part supply/i);
  assert.equal(m.subject, "Dispatch of your order (Invoice INV-9)");
  assert.match(whatsappPreview(row), /Product: Sun Gel 50g – 500 pcs, Face Wash 100ml – 200 pcs/);
  assert.match(whatsappPreview(row), /Quantity: 700 pcs/);
});
test("a single-order bill reads like the order's own message", () => {
  const items = billItems({ ...bill, units: 300 }, [], orders);
  assert.deepEqual(items, [{ name: "Sun Gel 50g", units: 300, cases: 5 }]);
  const m = dispatchMail(billRow({ ...bill, units: 300 }, items));
  assert.match(m.body, /Product: Sun Gel 50g/); assert.match(m.subject, /Sun Gel 50g/);
});
test("a bill cannot be sent until dispatched, invoiced and pieces are known", () => {
  assert.deepEqual(billGaps({ ...bill, dispatched_on: null, ref_no: "" }, billItems(bill, [], orders)), ["mark it dispatched first", "invoice number", "pieces (Edit → Orders on this bill → Pieces)"]);
  assert.deepEqual(billGaps(bill, [{ name: "x", units: 5, cases: 1 }]), []);
});
