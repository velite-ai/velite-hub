// "Ask the party": which details of a third-party order only the party can give, and the message that carries the link. Pure functions.
const has = (v) => String(v ?? "").trim() !== "";

// The four that hold up planning; shown on the order as "Missing from party".
export function partyGaps(o) {
  const g = [];
  if (!has(o.mrp) && o.mrp_option !== "without") g.push({ k: "mrp", en: "MRP", hi: "MRP" });
  if (!has(o.tm_registered)) g.push({ k: "trademark", en: "Trademark", hi: "ट्रेडमार्क" });
  if (o.tm_registered === "No" && o.tm_affidavit_received !== "Yes") g.push({ k: "affidavit", en: "Trademark affidavit", hi: "ट्रेडमार्क एफिडेविट" });
  if (!has(o.advance_state) && !has(o.advance_received_date)) g.push({ k: "advance", en: "Advance payment", hi: "एडवांस पेमेंट" });
  return g;
}

export const ORDER_ASKS = [["mrp", "MRP"], ["trademark", "Trademark"], ["advance", "Advance payment"], ["po", "PO number"]];
export const COMMON_ASKS = [["affidavit", "Signed affidavit"], ["delivery", "Delivery address"], ["gst", "GST number"], ["care", "Customer care for the label"]];
export const ASK_LABEL = { confirm: "Order details", ...Object.fromEntries([...ORDER_ASKS, ...COMMON_ASKS]) };

const needsPaper = (o) => o.tm_registered !== "Yes" && o.tm_affidavit_received !== "Yes";
// what we already have, so the team sees it before asking again
export const haveNow = (o, k) => ({ mrp: o.mrp || (o.mrp_option === "without" ? "Without MRP" : ""), trademark: o.tm_registered ? (o.tm_registered === "Yes" ? "Registered" : "Not registered") : "",
  advance: { received: "Received", awaited: "Awaited", hold: "On hold", na: "Not applicable" }[o.advance_state] || (o.advance_received_date ? "Received" : ""), po: o.po_number || "",
  affidavit: needsPaper(o) ? "" : "Not needed", delivery: o.delivery_address || "", gst: o.gst_no || "", care: o.customer_care_info || "" })[k] || "";
// ticked at the start: whatever is empty
export const suggestAsk = (o) => ORDER_ASKS.map(([k]) => k).filter((k) => !has(haveNow(o, k)));
export const suggestCommon = (orders) => COMMON_ASKS.map(([k]) => k).filter((k) => orders.some((o) => !has(haveNow(o, k))));

const nm = (s) => String(s || "").trim().toLowerCase();
// the party's other open orders, for one link that covers them all
export const sameParty = (orders, o) => orders.filter((x) => x.id !== o.id && (o.party_id ? x.party_id === o.party_id : nm(x.company_name) === nm(o.company_name)));

export const orderFormUrl = (token) => `https://hub.velite.in/#/order-form/${token}`;
const names = (orders) => orders.map((o) => `• ${[o.brand_name, o.pack_size].filter(has).join(" ")}${has(o.order_qty) ? `, ${o.order_qty} pcs` : ""}`).join("\n");
export function askMessage(orders, url) {
  const many = orders.length > 1;
  return { subject: `Velite: details needed for your order${many ? "s" : ""} (${orders.slice(0, 2).map((o) => o.brand_name).join(", ")}${orders.length > 2 ? ` and ${orders.length - 2} more` : ""})`,
    body: `Dear Sir / Madam,\n\nThank you for your order${many ? "s" : ""}:\n${names(orders)}\n\nTo start planning, we need a few details from you. Please open this link and fill them in. It takes about 2 minutes and works on your phone, no password needed:\n\n${url}\n\nThe link is only for you and works for 14 days. If something is not ready today, you can open the same link again later.\n\nThank you,\nVelite` };
}

// one answer in plain words
export function answerText(r) {
  const a = r.answer || {};
  if (r.field === "confirm") return a.ok === "yes" ? "Party says the order is correct" : `Party says NOT correct: ${a.text}`;
  if (r.field === "trademark") return `${{ registered: "Registered", applied: "Applied, not registered yet", none: "Not applied" }[a.tm] || ""}${a.no ? ` · no. ${a.no}` : ""}`;
  if (r.field === "advance") return a.paid === "no" ? "Not paid yet" : `Party says paid ₹${Number(a.amount).toLocaleString("en-IN")} on ${String(a.date).split("-").reverse().join("-")}${a.utr ? ` · UTR ${a.utr}` : ""}`;
  if (r.field === "affidavit") return "Signed affidavit sent";
  return a.text || "";
}
export const waits = (r) => r.state === "differs" || r.state === "check";

// While the order is open on screen, a value that changed in the database is taken over, but only where the box was not touched.
export const PARTY_FIELDS = ["mrp", "tm_registered", "tm_affidavit_received", "tm_status", "tm_app_no", "advance_state", "advance_amount", "advance_received_date", "advance_remarks", "po_number", "delivery_address", "gst_no", "customer_care_info"];
export function takeOver(form, before, now) {
  const s = (v) => String(v ?? ""), out = {};
  for (const k of PARTY_FIELDS) if (s(before[k]) !== s(now[k]) && s(form[k]) === s(before[k])) out[k] = now[k] ?? "";
  return Object.keys(out).length ? { ...form, ...out } : form;
}
