// The dispatch email sent to a party: wording and checks. Pure functions. No prices, no internal remarks.
import { fmtDate } from "./dates.js";
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const parseEmails = (s) => { const parts = String(s || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); return { list: [...new Set(parts.filter((x) => EMAIL.test(x)))], bad: parts.filter((x) => !EMAIL.test(x)) }; };
// what is still missing before a dispatch email makes sense
export const dispatchGaps = (o) => [!o.dispatch_date && "dispatch date", !String(o.invoice_no || "").trim() && "invoice number", !(Number(o.dispatched_qty) > 0) && "dispatched quantity"].filter(Boolean);
export function dispatchMail(o) {
  const L = [
    ...(o.itemLines && o.itemLines.length > 1 ? [["Products", "\n" + o.itemLines.map((x) => `  • ${x}`).join("\n")]] : [["Product", [o.brand_name, o.pack_size].filter(Boolean).join(" · ")]]),
    ["Part consignment", o.part_text], ["Invoice number", o.invoice_no], ["Dispatch date", o.dispatch_date ? fmtDate(o.dispatch_date) : ""],
    ["Quantity dispatched", o.dispatched_qty ? `${Number(o.dispatched_qty).toLocaleString("en-IN")} pcs` : ""],
    ["Transporter / courier", o.transporter], ["LR / tracking number", o.lr_no], ["Track online", /^https?:\/\//i.test(o.tracking_url || "") ? o.tracking_url : ""],
  ].filter(([, v]) => String(v || "").trim());
  const subject = `${o.part ? "Part dispatch" : "Dispatch"} of your order${o.itemLines && o.itemLines.length > 1 ? "" : o.brand_name ? ` – ${o.brand_name}` : ""}${o.invoice_no ? ` (Invoice ${o.invoice_no})` : ""}`;
  const body = `Dear ${o.company_name || "Sir / Madam"},\n\nGreetings from Velite.\n\n${o.part ? "A part of your order" : "Your order"} has been dispatched. The details are:\n\n${L.map(([k, v]) => (String(v).startsWith("\n") ? `${k}:${v}` : `${k}: ${v}`)).join("\n")}\n\nThe invoice copy is attached to this email, with the bilty / LR copy where available.\n\nPlease let us know once the goods are received. For any query, just reply to this email.\n\nThank you for your business.\n\nRegards,\nVelite Third-Party Team`;
  return { subject, body };
}

const waProduct = (o, clean) => ([clean(o.brand_name), clean(o.pack_size)].filter(Boolean).join(" ") || "-") + (o.part_text ? ` (Part consignment: ${o.part_text})` : "");
// The WhatsApp version: the approved template third_party_order_dispatched (7 values). The server builds the same text; this is the preview.
const WA_TEXT = "Hello {{1}}, your order has been dispatched.\n\nProduct: {{2}}\nInvoice no.: {{3}}\nQuantity: {{4}} pcs\nDispatch date: {{5}}\nTransporter: {{6}}\nLR / tracking no.: {{7}}\n\nPlease reply to this message if you need any help. Thank you, Velite.";
export function whatsappPreview(o) {
  const clean = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim();
  const p = [clean(o.company_name) || "Sir / Madam", waProduct(o, clean), clean(o.invoice_no), String(Number(o.dispatched_qty) || ""),
    o.dispatch_date ? fmtDate(o.dispatch_date) : "", clean(o.transporter) || "-", clean(o.lr_no) || "-"];
  return WA_TEXT.replace(/\{\{(\d+)\}\}/g, (_, n) => p[Number(n) - 1] ?? "");
}
// With an invoice file on the order, WhatsApp sends the invoice (and the bilty) as the header document of this approved template (third_party_dispatch_document)
const WA_DOC_TEXT = "Hello {{1}}, your order has been dispatched.\n\nProduct: {{2}}\nInvoice no.: {{3}}\nDocument attached: {{4}}\nQuantity: {{5}} pcs\nDispatch date: {{6}}\nTransporter: {{7}}\nLR / tracking no.: {{8}}\n\nPlease reply to this message if you need any help. Thank you, Velite.";
export function whatsappDocPreview(o, label) {
  const clean = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim();
  const p = [clean(o.company_name) || "Sir / Madam", waProduct(o, clean), clean(o.invoice_no), label,
    String(Number(o.dispatched_qty) || ""), o.dispatch_date ? fmtDate(o.dispatch_date) : "", clean(o.transporter) || "-", clean(o.lr_no) || "-"];
  return WA_DOC_TEXT.replace(/\{\{(\d+)\}\}/g, (_, n) => p[Number(n) - 1] ?? "");
}
export const mobile10 = (s) => String(s || "").split(/[,/;]/)[0].replace(/\D/g, "").slice(-10);
