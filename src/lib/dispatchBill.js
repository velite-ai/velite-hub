// A bill (consignment) as the party sees it: one invoice and builty, one or several products. Pure functions.
import { itemLine, partOf, partText, productText } from "./partConsign.js";
const num = (v) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const clean = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim();

// the products on a bill: from its order lines, else the single order it is tied to, else its own product text
export function billItems(entry, lines, orders) {
  const mine = (lines || []).filter((l) => l.entry_id === entry.id);
  const byId = new Map((orders || []).map((o) => [o.id, o]));
  const nameOf = (o) => [clean(o?.brand_name), clean(o?.pack_size)].filter(Boolean).join(" ");
  if (mine.length) return mine.map((l) => ({ name: nameOf(byId.get(l.order_id)) || clean(entry.product) || "Item", units: num(l.units), cases: num(l.cases) }));
  const o = byId.get(entry.tpo_order_id);
  return [{ name: nameOf(o) || clean(entry.product) || "Item", units: num(entry.units), cases: num(entry.cases) }];
}
export const billUnits = (items) => items.reduce((t, x) => t + x.units, 0);
// "Brand A 50g – 500 pcs, Brand B 30g – 200 pcs"; a single product is just its name.
export const billProduct = (items) => productText(items);
// for each product of the bill: which part of its order it is (null = the whole order, or not known). Same order as billItems.
export function billParts(entry, lines, orders, entries) {
  const byId = new Map((orders || []).map((o) => [o.id, o])), mine = (lines || []).filter((l) => l.entry_id === entry.id);
  return (mine.length ? mine.map((l) => l.order_id) : [entry.tpo_order_id]).map((id) => partOf(byId.get(id), entry, entries, lines || []));
}
// the same bill, saying that it is a part consignment (the products that are a part; the sender can switch this off)
export function withPart(row, parts) {
  const items = row.items || []; if (!(parts || []).some(Boolean)) return row;
  if (items.length > 1) return { ...row, brand_name: productText(items, parts), itemLines: items.map((x, i) => itemLine(x, parts[i])), part: true };
  return { ...row, part: true, part_text: partText(parts[0]) };
}

// what the existing Send-to-party screens expect (the same fields as an order), built from the bill
export function billRow(entry, items, party = {}) {
  return {
    id: entry.id, entry_id: entry.id, items, itemLines: items.length > 1 ? items.map((x) => itemLine(x)) : null,
    company_name: entry.party_name, brand_name: billProduct(items), pack_size: "", invoice_no: clean(entry.ref_no), dispatched_qty: billUnits(items),
    dispatch_date: entry.dispatched_on, transporter: clean(entry.transporter), lr_no: clean(entry.lr_no), invoice_path: entry.invoice_path || "", bilty_path: entry.bilty_path || "",
    email_address: party.email || "", contact_no: party.phone || "", party_id: entry.tpo_party_id || party.id || null,
  };
}
// why a bill cannot be sent yet (empty list = ready)
export const billGaps = (entry, items) => [!entry.dispatched_on && "mark it dispatched", !clean(entry.ref_no) && "invoice number", !(billUnits(items) > 0) && "pieces"].filter(Boolean);
