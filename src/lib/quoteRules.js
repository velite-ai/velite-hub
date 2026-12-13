// Quote rules shared by the screens and the PDF: printed vs unprinted packing, cost per piece, earlier prices, the terms list.
export const PRINTED_CATS = new Set(["Carton", "Label", "Product insert / leaflet", "Carton / box", "Hologram / security sticker"]);
export const isPrinted = (cat) => PRINTED_CATS.has(String(cat || ""));

export const STATUS = {
  requested: ["Waiting for price", "#d97706"], approved: ["Approved, to share", "#2563eb"], sent: ["Shared", "#0d9488"],
  accepted: ["Accepted", "#16a34a"], lost: ["Lost", "#dc2626"], expired: ["Expired", "#b45309"], cancelled: ["Cancelled", "#94a3b8"],
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;

// Cost per piece for one line, from the BOM cost parts (exported by the BOM app) and the packing the quote uses.
// Materials (raw material only) + chosen packing (+ printed packing only when the quote includes it) + processing + wastage on materials and packing. Box items stay a separate line.
// Packing rate: the latest Purchase-app rate (before GST) plus the chosen markup %, where the packing item has a Purchase match (picked for this quote, or remembered);
// otherwise the BOM rate. `items` lists each packing line with where its rate came from.
export function lineCost(costRow, packaging, rates, includePrinted, purchase, markupPct) {
  const c = costRow?.cost; if (!c) return null;
  let un = 0, pr = 0; const missing = [], fromPurchase = [], items = [];
  for (const p of packaging || []) {
    let rate = 0, src = "none", base = 0, date = null;
    if (purchase?.[p.id] && num(purchase[p.id].rate) > 0) {
      base = num(purchase[p.id].rate); date = purchase[p.id].date; rate = base * (1 + num(markupPct) / 100); src = "purchase";
      fromPurchase.push({ name: p.name, base, date, rate: r2(rate) });
    } else if (num(rates?.[p.id]) > 0) { rate = num(rates[p.id]); src = "bom"; }
    else missing.push(p.name);
    const v = num(p.qty_pc ?? 1) * rate;
    const printed = p.printed ?? isPrinted(p.category);
    if (printed) pr += v; else un += v;
    items.push({ id: p.id, name: p.name, category: p.category, qty: num(p.qty_pc ?? 1), rate: r2(rate), base, date, src, value: v, printed });
  }
  const pm = un + (includePrinted ? pr : 0);
  const waste = num(c.wastage_pct) / 100 * (num(c.rm_pc) + pm);
  const parts = { rm: num(c.rm_pc), unprinted: un, printed: pr, processing: num(c.processing_pc), waste, box: num(c.box_pc) };
  const total = parts.rm + pm + parts.processing + waste;
  return { parts, total: r2(total), totalWithBox: r2(total + parts.box), missing, fromPurchase, items, wastePct: num(c.wastage_pct) };
}

// The price build-up shown to the approver:
// A = (material cost + processing + wastage on material) + margin %;  total = A + packing + miscellaneous items.  The final price is typed by the approver.
export function quoteBuild(lc, marginPct, misc, includePrinted) {
  if (!lc) return null;
  const m = num(marginPct);
  const wasteMat = lc.wastePct / 100 * lc.parts.rm;
  const making = lc.parts.rm + lc.parts.processing + wasteMat;
  const margin = making * m / 100;
  const A = making + margin;
  const packing = lc.items.filter((x) => includePrinted || !x.printed).reduce((t, x) => t + x.value, 0);
  const miscTotal = (misc || []).reduce((t, x) => t + num(x.amt), 0);
  const costBefore = making + packing + miscTotal;
  return { rm: lc.parts.rm, processing: lc.parts.processing, wasteMat, wastePct: lc.wastePct, making, marginPct: m, margin, A, packing, miscTotal, total: A + packing + miscTotal, costBefore };
}

// Earlier quotes (Zoho history, 816 of them) for a product: to this customer, and to everyone.
export function earlierPrices(history, name, zohoIds) {
  const key = String(name || "").trim().toLowerCase(); if (!key) return { mine: [], all: [] };
  const same = (n) => { const x = String(n || "").trim().toLowerCase(); return x === key || (x.length >= 6 && key.length >= 6 && (x.includes(key) || key.includes(x))); };
  const hit = history.filter((h) => same(h.item_name) && num(h.price) > 0);
  const row = (h) => ({ no: h.quote_number, date: h.quote_date, price: num(h.price), qty: num(h.qty), who: h.customer_name });
  const sort = (a, b) => String(b.date).localeCompare(String(a.date));
  const all = hit.map(row).sort(sort);
  const mine = all.filter((x) => hit.find((h) => h.quote_number === x.no && zohoIds.includes(h.zoho_customer_id)));
  return { mine, all };
}

// The terms printed on a quote: chosen terms in order, numbered from 1. Printed-packaging variants are one-or-the-other.
export function termsFor(terms, includePrinted, picked) {
  return terms.filter((t) => t.kind === "term" && t.is_active && (picked ? picked.includes(t.id) : t.default_on)).map((t) => t.body);
}
export const inr = (n) => n == null || n === "" ? "" : "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n) => Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dmy = (d) => d ? String(d).slice(0, 10).split("-").reverse().join("/") : "";
