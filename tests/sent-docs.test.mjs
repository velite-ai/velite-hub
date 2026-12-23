import test from "node:test";
import assert from "node:assert/strict";
import { filterSent, sendsOf, sentDocRows } from "../src/lib/sentDocs.js";
const o = (id, x = {}) => ({ id, company_name: "ACME", brand_name: "GEL", pack_size: "50G", invoice_no: `V-${id}`, dispatch_date: "2026-12-20", ...x });
const wa = (id, at, name, path, x = {}) => ({ order_id: id, direction: "out", status: "sent", phone: "98", created_at: at, sent_by_name: "P", body: name ? `📎 ${name}\n\nHello` : "Hello", doc_path: path, ...x });
const mail = (id, at, docs, x = {}) => ({ order_id: id, status: "sent", sent_at: at, to_addrs: ["a@b.c"], attachments: docs, ...x });
const base = { orders: [], entries: [], lines: [], mails: [], was: [] };
test("invoice and bilty on WhatsApp together are one sending; a second send later is another", () => {
  const s = sendsOf([], [wa("a", "2026-12-21T05:00:01Z", "Bilty-1.pdf", "a/bilty-1"), wa("a", "2026-12-21T05:00:00Z", "Invoice-1.pdf", "a/invoice-1"), wa("a", "2026-12-22T05:00:00Z", "Invoice-1.pdf", "a/invoice-2")]);
  assert.equal(s.length, 2); assert.equal(s[0].docs[0].path, "a/invoice-2"); assert.deepEqual(s[1].docs.map((d) => d.kind), ["invoice", "bilty"]);
});
test("a replaced invoice: the one sent stays, the new one says not sent", () => {
  const [r] = sentDocRows({ ...base, orders: [o("a", { order_status: "Closed", invoice_path: "a/invoice-2" })], mails: [mail("a", "2026-12-21T19:00:00Z", [{ kind: "invoice", name: "Invoice.pdf", path: "a/invoice-1" }])] });
  assert.deepEqual(r.files.map((f) => [f.path, f.sent]), [["a/invoice-1", true], ["a/invoice-2", false]]); assert.equal(r.shared, true); assert.equal(r.date, "2026-12-22"); // Indian day
});
test("failed mail, or a message without a file, is not shared", () => {
  const rows = sentDocRows({ ...base, orders: [o("a"), o("b")], mails: [mail("a", "2026-12-21T05:00:00Z", [], { status: "failed" })], was: [wa("b", "2026-12-21T05:00:00Z", null, null)] });
  assert.deepEqual(rows.map((r) => r.shared), [false, false]); assert.equal(filterSent(rows, { show: "none" }).length, 2);
});
test("old supplied orders without files are left out; deleted ones too", () => {
  assert.equal(sentDocRows({ ...base, orders: [o("a", { dispatch_date: "2026-11-01" }), o("b", { dispatch_date: null }), o("c", { deleted_at: "x", invoice_path: "c/i" })] }).length, 0);
});
test("a bill with two orders is one line, and its orders are not repeated", () => {
  const rows = sentDocRows({ ...base, orders: [o("a"), o("b", { brand_name: "SOAP" })], entries: [{ id: "e", source: "tp", party_name: "ACME", ref_no: "V-9", dispatched_on: "2026-12-21", invoice_path: "e/invoice-1" }, { id: "x", source: "fr", dispatched_on: "2026-12-21" }], lines: [{ entry_id: "e", order_id: "a" }, { entry_id: "e", order_id: "b" }], mails: [mail("a", "2026-12-21T05:00:00Z", [{ kind: "invoice", name: "I", path: "e/invoice-1" }], { entry_id: "e" })] });
  assert.equal(rows.length, 1); assert.equal(rows[0].product, "GEL 50G, SOAP 50G"); assert.equal(rows[0].files.length, 1);
});
test("search by invoice, LR and several words; dates", () => {
  const rows = sentDocRows({ ...base, orders: [o("a", { lr_no: "LDH77" }), o("b", { company_name: "ZED" })], was: ["a", "b"].map((i) => wa(i, "2026-12-21T05:00:00Z", "Invoice-1.pdf", `${i}/invoice-1`)) });
  for (const q of ["v-a", "ldh77", "acme gel"]) assert.equal(filterSent(rows, { q }).length, 1, q); assert.equal(filterSent(rows, { from: "2026-12-22" }).length, 0); assert.equal(filterSent(rows, { to: "2026-12-21" }).length, 2);
});
