import test from "node:test"; import assert from "node:assert/strict";
import { partyGaps, suggestAsk, suggestCommon, sameParty, askMessage, answerText, takeOver, orderFormUrl } from "../src/lib/askParty.js";
import { checkAnswers, wantsAffidavit, fileKind } from "../supabase/functions/order-form/check.js";
const ks = (o) => partyGaps(o).map((g) => g.k).join();
test("missing from party", () => {
  assert.equal(ks({}), "mrp,trademark,advance");
  assert.equal(ks({ mrp: "499", tm_registered: "No", advance_state: "awaited" }), "affidavit");
  assert.equal(ks({ mrp_option: "without", tm_registered: "Yes", advance_received_date: "2026-12-01" }), "");
});
test("ticks what is empty, one link for the same party", () => {
  assert.deepEqual(suggestAsk({ mrp: "5", tm_registered: "Yes" }), ["advance", "po"]);
  assert.deepEqual(suggestCommon([{ tm_registered: "Yes", gst_no: "x", delivery_address: "y" }]), ["care"]);
  assert.deepEqual(sameParty([{ id: 1, party_id: "a" }, { id: 2, party_id: "a" }, { id: 3, party_id: "b" }], { id: 1, party_id: "a" }).map((o) => o.id), [2]);
});
test("message carries the link and never a rate", () => {
  const m = askMessage([{ brand_name: "A", pack_size: "30 ML", order_qty: "500", order_price: "77", order_value: 38500 }], orderFormUrl("x".repeat(32)));
  assert.match(m.body, /https:\/\/hub\.velite\.in\/#\/order-form\/x{32}/); assert.match(m.body, /A 30 ML, 500 pcs/); assert.doesNotMatch(m.body + m.subject, /77|38500/);
});
const form = { orders: [{ id: "1", ask: ["confirm", "mrp", "trademark", "advance", "po"], needs_affidavit: true }], common: ["gst", "affidavit"] };
const go = (a, x = {}) => checkAnswers(form, { orders: { 1: { confirm: "yes", ...a } }, ...x }, "2026-12-26");
test("answers are checked", () => {
  assert.deepEqual(go({ mrp: "₹ 1,499/-" }).answers.orders["1"].mrp, "1499");
  assert.equal(go({ no_mrp: true }).answers.orders["1"].mrp, "WITHOUT MRP");
  assert.ok(go({ mrp: "soon" }).errors["1.mrp"]);
  assert.ok(checkAnswers(form, { orders: { 1: { confirm: "no" } } }).errors["1.wrong"]);
  assert.ok(checkAnswers(form, {}).errors["1.confirm"]);
  const e = go({ paid: "yes", amount: "x", date: "2027-01-01" }).errors; assert.ok(e["1.amount"] && e["1.date"]);
  assert.ok(go({ paid: "yes", amount: "5", date: "2026-02-31" }).errors["1.date"]);
  assert.deepEqual(go({ paid: "yes", amount: "25,000", date: "2026-12-20", utr: " U 1 " }).errors, {});
  assert.ok(go({}, { gst: "123" }).errors.gst); assert.equal(go({}, { gst: "03abcde1234f1z5" }).answers.gst, "03ABCDE1234F1Z5");
  assert.ok(checkAnswers({ orders: [{ id: "1", ask: ["po"] }], common: [] }, {}).errors.none);
});
test("a question that is not asked is ignored", () => { const r = checkAnswers({ orders: [{ id: "1", ask: ["confirm"] }], common: [] }, { orders: { 1: { confirm: "yes", mrp: "9" }, 2: { mrp: "9" } }, gst: "x" }); assert.deepEqual(r, { answers: { orders: { 1: { confirm: "yes" } } }, errors: {} }); });
test("affidavit only when the brand is not registered", () => {
  assert.equal(wantsAffidavit(form, {}), false); assert.equal(wantsAffidavit(form, { orders: { 1: { trademark: "none" } } }), true); assert.equal(wantsAffidavit(form, { orders: { 1: { trademark: "registered" } } }), false);
  assert.equal(wantsAffidavit({ orders: [{ id: "1", ask: [], needs_affidavit: true }], common: ["affidavit"] }), true);
});
test("file kinds", () => { assert.equal(fileKind([0x25, 0x50, 0x44, 0x46])[0], "pdf"); assert.equal(fileKind([0x4d, 0x5a, 0, 0]), null); });
test("a party answer is taken over only where the box was not touched", () => {
  const f = takeOver({ mrp: "", po_number: "typed", brand_name: "A" }, { mrp: null, po_number: null }, { mrp: "499", po_number: "P1" });
  assert.deepEqual(f, { mrp: "499", po_number: "typed", brand_name: "A" });
});
test("plain words", () => { assert.equal(answerText({ field: "advance", answer: { paid: "yes", amount: 25000, date: "2026-12-20", utr: "U" } }), "Party says paid ₹25,000 on 20-12-2026 · UTR U"); });
