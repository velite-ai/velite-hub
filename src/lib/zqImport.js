// Quotes history: turns the three Zoho Invoice exports (Quotes, Customers/Contacts, Items) into rows for zq_import. Nothing is sent anywhere until the owner presses Load.
import { parseCsv } from "./tpCsv";

const clean = (s) => String(s ?? "").replace(/^﻿/, "").trim();
const num = (v) => { const t = clean(v).replace(/^[A-Za-z]{3}\s+/, "").replace(/,/g, ""); if (t === "") return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
const day = (v) => { const t = clean(v); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null; };

// header row + data rows -> array of {column: value}
export function readTable(text) {
  const rows = parseCsv(String(text).replace(/^﻿/, ""));
  if (!rows.length) return [];
  const head = rows[0].map(clean);
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export function whatIs(table) {
  const h = table[0] ? Object.keys(table[0]) : [];
  if (h.includes("Quote Number")) return "quotes";
  if (h.includes("Invoice Number")) return "invoices";
  if (h.includes("Item ID") && h.includes("Rate")) return "items";
  if (h.includes("Display Name") && h.includes("EmailID")) return "contacts";
  return null;
}

export function contactRows(table) {
  return table.filter((r) => clean(r["Customer ID"]) && clean(r["Display Name"])).map((r) => ({
    zoho_id: clean(r["Customer ID"]), display_name: clean(r["Display Name"]), company_name: clean(r["Company Name"]),
    email: clean(r["EmailID"]).toLowerCase(), phone: clean(r["MobilePhone"]) || clean(r["Phone"]) || clean(r["Billing Phone"]),
    gstin: clean(r["GST Identification Number (GSTIN)"]).toUpperCase(), gst_treatment: clean(r["GST Treatment"]),
    address: [r["Billing Address"], r["Billing Street2"]].map(clean).filter(Boolean).join(", "), city: clean(r["Billing City"]), state: clean(r["Billing State"]), country: clean(r["Billing Country"]),
    place_of_supply: clean(r["Place of Supply"]),
  }));
}

export function itemRows(table) {
  return table.filter((r) => clean(r["Item ID"]) && clean(r["Item Name"])).map((r) => ({
    zoho_id: clean(r["Item ID"]), name: clean(r["Item Name"]), sku: clean(r["SKU"]), hsn: clean(r["HSN/SAC"]), description: clean(r["Description"]),
    rate: num(r["Rate"]), unit: clean(r["Usage unit"]), pack_size: clean(r["CF.Pack Size"]), packing_extra: clean(r["CF.Packing Material Cost Extra"]),
    tax_intra: num(r["Intra State Tax Rate"]), tax_inter: num(r["Inter State Tax Rate"]), active: clean(r["Status"]).toLowerCase() !== "inactive",
  }));
}

// one quote per Quote Number, its lines inside
export function quoteRows(table) {
  const by = new Map();
  for (const r of table) {
    const n = clean(r["Quote Number"]); if (!n) continue;
    if (!by.has(n)) by.set(n, {
      quote_number: n, zoho_id: clean(r["Quote ID"]), quote_date: day(r["Quote Date"]), expiry_date: day(r["Expiry Date"]), status: clean(r["Quote Status"]).toLowerCase() === "sent" ? "sent" : "draft",
      customer_name: clean(r["Customer Name"]), zoho_customer_id: clean(r["Customer ID"]), place_of_supply: clean(r["Place of Supply"]), gst_treatment: clean(r["GST Treatment"]),
      subtotal: num(r["SubTotal"]), total: num(r["Total"]), terms: clean(r["Terms & Conditions"]), notes: clean(r["Notes"]), lines: [],
    });
    const q = by.get(n);
    if (clean(r["Item Name"])) q.lines.push({
      item_name: clean(r["Item Name"]), description: clean(r["Item Desc"]), hsn: clean(r["HSN/SAC"]), qty: num(r["Quantity"]), unit: clean(r["Usage unit"]), price: num(r["Item Price"]),
      tax_name: clean(r["Item Tax"]), tax_pct: num(r["Item Tax %"]), line_total: num(r["Item Total"]), pack_size: clean(r["Item.CF.Pack Size"]),
    });
  }
  return [...by.values()];
}

export const chunks = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
