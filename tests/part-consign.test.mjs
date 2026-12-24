import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import { partOf, partText, productText, sameDocket } from "../src/lib/partConsign.js"; import { billItems, billParts, billRow, withPart } from "../src/lib/dispatchBill.js";
import { dispatchMail, whatsappDocPreview, whatsappPreview } from "../src/lib/dispatchMail.js"; import { notSent, orderIdsOf, sentState } from "../src/lib/consignSent.js";
const o = { id: "o1", brand_name: "Zit Foam", pack_size: "100 ML", qty: 1000, order_status: "New", batch_status: "Production Done" };
const E = (id, x) => ({ id, source: "tp", tpo_order_id: "o1", dispatched_on: "2026-12-23", lr_no: `LR-${id}`, party_name: "P", ref_no: `V-${id}`, cases: 2, ...x }), L = (entry_id, units, order_id = "o1") => ({ entry_id, order_id, units });
test("the function's copy of the part wording is the same file", () => { assert.equal(fs.readFileSync("supabase/functions/tpo-wa-send/partConsign.js", "utf8"), fs.readFileSync("src/lib/partConsign.js", "utf8")); });
test("part and balance", () => {
  const es = [E("a111"), E("b222")], ls = [L("a111", 600), L("b222", 300)];
  assert.deepEqual(partOf(o, es[0], es, ls), { units: 600, ordered: 1000, balance: 100, suggested: true });
  assert.equal(partText(partOf(o, es[0], es, ls)), "600 of 1,000 pcs, balance 100 pcs");
  assert.equal(partOf(o, es[0], es, [L("a111", 600), L("b222", null)]).balance, null, "another consignment without pieces: the balance is not sure");
  assert.equal(partOf({ ...o, batch_status: "Order Closed" }, es[0], es, ls).balance, null); assert.equal(partOf({ ...o, qty: 400, ordered_qty: 1000 }, es[0], es, ls).balance, null);
  assert.equal(partOf(o, es[0], [es[0]], [L("a111", 1000)]), null); assert.equal(partOf(o, es[0], [es[0]], [L("a111", null)]), null);
  assert.equal(partOf(o, es[0], [es[0]], [L("a111", 980)]).suggested, false, "a small shortage is not a part supply");
  const wait = [E("a111"), E("c", { dispatched_on: null, lr_no: null }), E("d", { lr_no: "lr a111" })]; assert.equal(partOf(o, wait[0], wait, [L("a111", 950)]).suggested, false, "waiting or same-docket copies are not other parts"); });
test("wording in the email and on WhatsApp, and without the tick", () => {
  const es = [E("a111")], ls = [L("a111", 600)], items = billItems(es[0], ls, [o]), parts = billParts(es[0], ls, [o], es), row = billRow(es[0], items), p = withPart(row, parts);
  const m = dispatchMail(p); assert.match(m.body, /A part of your order has been dispatched/); assert.match(m.body, /Part consignment: 600 of 1,000 pcs, balance 400 pcs/); assert.match(m.subject, /^Part dispatch of your order/);
  assert.match(whatsappDocPreview(p, "Invoice"), /Product: Zit Foam 100 ML \(Part consignment: 600 of 1,000 pcs, balance 400 pcs\)\n/); assert.ok(whatsappPreview(p).includes(`Product: ${productText(items, parts)}\n`), "the preview is what the server sends");
  assert.doesNotMatch(dispatchMail(row).body + whatsappPreview(row), /part (of your|consignment)/i); });
test("a bill with two products says it only for the part one", () => {
  const o2 = { id: "o2", brand_name: "Gel", qty: 50 }, e = E("a111"), ls = [L("a111", 600), L("a111", 50, "o2")], items = billItems(e, ls, [o, o2]), parts = billParts(e, ls, [o, o2], [e]), p = withPart(billRow(e, items), parts);
  assert.equal(p.brand_name, "Zit Foam 100 ML – 600 pcs (part consignment of 1,000 pcs, balance 400 pcs), Gel – 50 pcs"); assert.equal(productText(items, parts), p.brand_name); assert.match(dispatchMail(p).body, /• Gel – 50 pcs/); });
test("same docket twice", () => { const es = [E("a", { lr_no: "5007 2097" }), E("b", { lr_no: "50072097" }), E("c", { lr_no: "50072097", cancelled_at: "x" }), E("d")]; assert.deepEqual(sameDocket("o1", es[0], es, []).map((x) => x.id), ["b"]); assert.deepEqual(sameDocket("o1", E("n", { lr_no: "" }), es, []), []); });
test("sent: from the consignment, or from the full order naming its LR / invoice", () => {
  const e = E("a111", { lr_no: "325029398" }), own = [{ entry_id: "a111", order_id: "o1", status: "sent", sent_at: "2026-12-24" }], full = [{ entry_id: null, order_id: "o1", direction: "out", status: "sent", body: "LR / tracking no.: 325029398\n", created_at: "2026-12-24" }];
  assert.equal(sentState(e, ["o1"], own, []).email.own, true); assert.equal(sentState(e, ["o1"], [], full).whatsapp.own, false); assert.equal(sentState(E("zzz9"), ["o1"], own, full).any, false); assert.equal(sentState(e, ["o1"], [{ ...own[0], status: "failed" }], []).any, false);
  assert.deepEqual(notSent([e, E("zzz9"), E("w", { dispatched_on: null }), E("f", { source: "fr" }), E("old", { dispatched_on: "2026-11-01" })], [], own, full).map((x) => x.id), ["zzz9"]); assert.deepEqual(orderIdsOf(e, []), ["o1"]); });
