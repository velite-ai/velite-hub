// Third-party orders, phase 1 rules (Dec 2026): what an order needs before it moves on or closes, the BOM price lookup and the change-log wording.
// The database enforces the closing rule too (tpo_orders_guard in supabase/tpo_bom_price_v1.sql); keep the two in step.
import { keyOf } from "./bomNeed.js";
import { qtyOf, ageDays, isOpen, isPlanning, MISSING } from "./tpOrders.js";

const blank = (v) => v == null || String(v).trim() === "";
// a price is there when order_price holds a non-zero digit, or the order value is above zero (older orders hold a value but no price)
export const hasPrice = (o) => /[1-9]/.test(String(o.order_price ?? "")) || Number(o.order_value) > 0;
export const hasQty = (o) => Number(o.qty) > 0 || qtyOf(o.order_qty) > 0;

// batch statuses that come after "Under Designing" (and the closed state)
export const PAST_DESIGNING = ["Under Printing", "Can be processed", "Under Production", "Production Done", "Order Closed"];

// What stops the move from `prev` to `next` (rows of tpo_orders): only closing an order without its dispatch details. Only a CHANGE of status is checked. [] = fine.
export function moveBlockers(prev, next) {
  const closing = (next.batch_status === "Order Closed" && prev?.batch_status !== "Order Closed") || (next.order_status === "Closed" && prev?.order_status !== "Closed");
  if (!closing) return [];
  const m = [blank(next.dispatch_date) && "dispatch date", blank(next.invoice_no) && "invoice number", !(Number(next.dispatched_qty) > 0) && "dispatched quantity"].filter(Boolean);
  return m.length ? [{ title: "Cannot close this order yet", fill: m }] : [];
}
// What is still empty after moving past Under Designing: a warning only, the status changes anyway.
export function moveWarnings(prev, next) {
  if (!PAST_DESIGNING.includes(next.batch_status) || prev?.batch_status === next.batch_status) return [];
  return [!hasQty(next) && "quantity", !hasPrice(next) && "price"].filter(Boolean);
}
// The price and value to save when an order has neither (never over something already entered). `price` = the BOM sell price. null = nothing to fill.
export const priceFill = (o, price) => (!(Number(price) > 0) || hasPrice(o) ? null : { order_price: String(Number(price)), order_value: valueOf(hasQty(o) ? (qtyOf(o.order_qty) || o.qty) : 0, price) ?? 0 });
// The message after a status change: what was filled from the BOM and what is still missing.
export function moveMessage(done, fill, missing) {
  return [done, fill && `Price ₹${fill.order_price} filled from the BOM, please check it.`, missing.length && `Still missing: ${missing.join(", ")}.`].filter(Boolean).join(" ");
}
export const blockText = (blockers) => blockers.map((b) => `${b.title}. Fill in: ${b.fill.join(", ")}.`).join(" ");

// Things that make an open order unreliable. Used by the Needs attention list.
export const ISSUES = {
  approval: MISSING.approval, eq: MISSING.eq, advDispatch: MISSING.advDispatch, value: MISSING.value,
  old: ["Older than 60 days", (o, today) => (ageDays(o, today) ?? 0) > 60],
};
export const issuesOf = (o, today) => Object.entries(ISSUES).filter(([, [, fn]]) => fn(o, today)).map(([k]) => k);
export const attentionRows = (orders, today) => orders.filter(isPlanning).map((o) => ({ o, issues: issuesOf(o, today) })).filter((x) => x.issues.length)
  .sort((a, b) => b.issues.length - a.issues.length || (ageDays(b.o, today) ?? 0) - (ageDays(a.o, today) ?? 0));

// Sell price of the BOM formula linked to this product in Product Master. Only a suggestion: the linked formula can carry another brand's name and price.
// maps = tpo_product_formula rows, formulas = bom_formulas rows, prices = bom_formula_prices rows. Returns {price, code, name} or null.
export function linkedPriceFor({ brand, pack }, maps, formulas, prices) {
  if (!String(brand || "").trim()) return null;
  const code = maps.find((m) => m.product_key === keyOf(brand, pack) && m.formula_code)?.formula_code;
  const row = code ? prices.find((x) => x.code === code) : null;
  return row && Number(row.sell_price) > 0 ? { price: String(Number(row.sell_price)), code, name: formulas.find((x) => x.code === code)?.name || code } : null;
}
export const valueOf = (qty, price) => { const q = qtyOf(qty), p = Number(String(price ?? "").replace(/,/g, "")); return q > 0 && p > 0 ? Math.round(q * p * 100) / 100 : null; };

// change log wording
export const FIELD_LABELS = {
  order_created: "Order created", order_date: "Order receipt date", advance_received_date: "Advance receipt date", po_number: "PO number", ordered_qty: "Quantity first ordered", close_reason: "Closing reason", closed_note: "Closing note", mrp_option: "MRP option", export_country: "Export country", expected_dispatch_date: "Expected dispatch date", actual_order_date: "Counted from",
  company_name: "Party", dealing_hand: "Dealing hand", brand_name: "Brand", pack_size: "Pack size", order_qty: "Quantity", qty: "Quantity (number)", order_price: "Price per piece", order_value: "Order value",
  mrp: "MRP", retention_approval_number: "Approval number", equivalent_product_id: "Equivalent product", batch_status: "Batch status", urgent: "Urgently required", pack_group: "Tube or Non-Tube", order_status: "Order status", packing_overall_status: "Packing status",
  advance_state: "Advance", advance_amount: "Advance amount", advance_remarks: "Advance remarks", dispatch_remarks: "Dispatch remarks", dispatch_date: "Dispatch date", invoice_no: "Invoice number", dispatched_qty: "Dispatched quantity", transporter: "Transporter", lr_no: "LR number", tracking_url: "Tracking link", delivered_date: "Delivered on", proof_path: "Proof of delivery", material_override_reason: "Reason production started short of material",
  remarks: "Remarks", packing_notes: "Packing notes", order_type: "Order type", classification: "Category", email_address: "Email", contact_no: "Contact no.", billing_address: "Billing address", delivery_address: "Delivery address",
  delivery_type: "Delivery type", dispatch_through: "Dispatch through", gst_no: "GST no.", deleted_at: "Removed", deleted_by_name: "Removed by", upload_url: "File link", composition: "Composition", instruction: "Instruction",
  party_id: "Linked party", product_id: "Linked product", ppc_id: "Agreed rate row", default_rate_per_unit_ex_gst: "Agreed rate", default_primary_pack: "Primary pack", default_shipper_with_box: "Shipper",
  tm_registered: "Trademark registered", tm_affidavit_received: "Trademark affidavit", tm_party_informed: "Party informed (trademark)", tm_reason: "Trademark reason", tm_status: "Trademark status", tm_app_no: "Trademark app no.",
};
export const fieldLabel = (k) => FIELD_LABELS[k] || (k.startsWith("reserve_") ? `Reserved: ${k.slice(8)}` : k.startsWith("packline_") ? `Packing line: ${k.slice(9)}` : k.startsWith("stage_") ? `Stage: ${STAGE_LABEL[k.slice(6)] || k.slice(6)}` : k.replace(/_/g, " "));
// fields that are only links or copies; hidden from the log unless "show all" is ticked
export const QUIET_FIELDS = new Set(["party_id", "product_id", "ppc_id", "default_rate_per_unit_ex_gst", "default_primary_pack", "default_shipper_with_box", "tm_source_id", "actual_order_date", "qty", "packing_overall_status"]);

// ---- stages (phase 2b) ----
export const STAGES = [["formula", "Formula approved"], ["artwork", "Artwork approved"], ["packing", "Packing material ready"], ["production", "Production"], ["qc", "QC release"], ["dispatch", "Dispatch"]];
export const STAGE_LABEL = Object.fromEntries(STAGES);
// suggested number of days BEFORE the expected dispatch date by which each stage should be done (editable per order)
export const STAGE_LEAD = { formula: 25, artwork: 20, packing: 10, production: 5, qc: 2, dispatch: 0 };
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const suggestDue = (dispatchISO) => (dispatchISO ? Object.fromEntries(STAGES.map(([k]) => [k, addDays(dispatchISO, -STAGE_LEAD[k])])) : {});
// the stage an order is at: the first one (in pipeline order) that is not done and has a due date; late when that date has passed
export function nextStage(stages) {
  const by = Object.fromEntries((stages || []).map((x) => [x.stage, x]));
  for (const [k] of STAGES) { const x = by[k]; if (x && x.due_date && !x.done_date) return x; }
  return null;
}
export const lateDays = (x, today) => (x && x.due_date && !x.done_date && x.due_date < today ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${x.due_date}T00:00:00Z`)) / 86400000) : 0);
// every late stage of the open orders, longest late first
export function lateStages(stageRows, openOrderIds, today) {
  return stageRows.filter((x) => openOrderIds.has(x.order_id) && lateDays(x, today) > 0).map((x) => ({ ...x, late: lateDays(x, today) })).sort((a, b) => b.late - a.late);
}
