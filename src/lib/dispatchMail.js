// The dispatch email sent to a party: wording and checks. Pure functions. No prices, no internal remarks.
import { fmtDate } from "./dates";
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const parseEmails = (s) => { const parts = String(s || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); return { list: [...new Set(parts.filter((x) => EMAIL.test(x)))], bad: parts.filter((x) => !EMAIL.test(x)) }; };
// what is still missing before a dispatch email makes sense
export const dispatchGaps = (o) => [!o.dispatch_date && "dispatch date", !String(o.invoice_no || "").trim() && "invoice number", !(Number(o.dispatched_qty) > 0) && "dispatched quantity"].filter(Boolean);
export function dispatchMail(o) {
  const L = [
    ["Product", [o.brand_name, o.pack_size].filter(Boolean).join(" · ")],
    ["Invoice number", o.invoice_no], ["Dispatch date", o.dispatch_date ? fmtDate(o.dispatch_date) : ""],
    ["Quantity dispatched", o.dispatched_qty ? `${Number(o.dispatched_qty).toLocaleString("en-IN")} pcs` : ""],
    ["Transporter / courier", o.transporter], ["LR / tracking number", o.lr_no], ["Track online", /^https?:\/\//i.test(o.tracking_url || "") ? o.tracking_url : ""],
  ].filter(([, v]) => String(v || "").trim());
  const subject = `Dispatch of your order${o.brand_name ? ` – ${o.brand_name}` : ""}${o.invoice_no ? ` (Invoice ${o.invoice_no})` : ""}`;
  const body = `Dear ${o.company_name || "Sir / Madam"},\n\nGreetings from Velite.\n\nYour order has been dispatched. The details are:\n\n${L.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nPlease let us know once the goods are received. For any query, just reply to this email.\n\nThank you for your business.\n\nRegards,\nVelite Third-Party Team`;
  return { subject, body };
}
