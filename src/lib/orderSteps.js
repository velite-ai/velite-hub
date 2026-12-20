// The stages of a Third-Party order sheet, in the order the work flows. Pure logic (no supabase) so it can be tested.
export const ORDER_STEPS = [
  ["order", "Order"], ["advance", "Advance"], ["approval", "Approval"], ["trademark", "Trademark"],
  ["packing", "Packing"], ["production", "Production"], ["dispatch", "Dispatch"], ["delivery", "Delivery"],
];
const has = (v) => String(v ?? "").trim() !== "";
// Production flow shown inside the Production stage.
export const PRODUCTION_FLOW = ["Under Designing", "Under Printing", "Can be processed", "Under Production", "Production Done"];

// state: "done" (green tick) | "todo" (amber, something is missing) | "none" (grey, not started) ; note = plain words for what is missing
export function stepStates(f, packLines = 0) {
  const s = {};
  const orderMiss = [!has(f.company_name) && "party", !has(f.brand_name) && "brand", !has(f.order_qty) && "quantity", !(Number(f.order_value) > 0) && "order value"].filter(Boolean);
  s.order = orderMiss.length ? { state: has(f.company_name) || has(f.brand_name) ? "todo" : "none", note: `Missing: ${orderMiss.join(", ")}` } : { state: "done", note: "" };
  s.advance = has(f.advance_state) || has(f.advance_received_date) ? { state: "done", note: "" } : { state: "none", note: "Advance not recorded yet" };
  s.approval = has(f.retention_approval_number) ? { state: "done", note: "" } : { state: "todo", note: "Approval number is empty" };
  s.trademark = has(f.tm_registered) ? { state: "done", note: "" } : { state: "none", note: "Trademark answer not given yet" };
  s.packing = packLines > 0 ? { state: "done", note: "" } : { state: "todo", note: "No packing material lines added" };
  const b = f.batch_status;
  s.production = b === "Production Done" || b === "Order Closed" ? { state: "done", note: "" }
    : PRODUCTION_FLOW.includes(b) || b === "On Hold" || b === "Urgently Required" ? { state: "todo", note: `In progress: ${b}` } : { state: "none", note: "Production not started" };
  const dis = [has(f.dispatch_date), has(f.invoice_no), has(f.dispatched_qty)];
  s.dispatch = dis.every(Boolean) ? { state: "done", note: "" } : dis.some(Boolean) ? { state: "todo", note: "Dispatch date, invoice no. and dispatched quantity are all needed" } : { state: "none", note: has(f.expected_dispatch_date) ? "Not dispatched yet" : "Expected dispatch date not set" };
  s.delivery = (has(f.email_address) || has(f.contact_no)) && has(f.delivery_address) ? { state: "done", note: "" } : { state: "none", note: "Contact or delivery address missing" };
  return s;
}
