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
      fromPurchase.push({ name: p.name, base, date, rate: r2(rate), manual: !!purchase[p.id].manual });
    } else if (num(rates?.[p.id]) > 0) { rate = num(rates[p.id]); src = "bom"; }
    else missing.push(p.name);
    const v = num(p.qty_pc ?? 1) * rate;
    const printed = p.printed ?? isPrinted(p.category);
    if (printed) pr += v; else un += v;
    items.push({ id: p.id, name: p.name, category: p.category, qty: num(p.qty_pc ?? 1), rate: r2(rate), base, date, src, value: v, printed, manual: src === "purchase" && !!purchase[p.id].manual });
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
// Pack size matters: a 75ml price is not a 150ml price. With a pack given, only the same size counts in mine/all; other sizes are listed apart in `other`.
export function earlierPrices(history, name, zohoIds, pack) {
  const key = String(name || "").trim().toLowerCase(); if (!key) return { mine: [], all: [] };
  const same = (n) => { const x = String(n || "").trim().toLowerCase(); return x === key || (x.length >= 6 && key.length >= 6 && (x.includes(key) || key.includes(x))); };
  const want = packKey(pack);
  const named = history.filter((h) => same(h.item_name) && num(h.price) > 0);
  const sameSize = (h) => !want || !packKey(h.pack_size) || packKey(h.pack_size) === want;
  const hit = named.filter(sameSize);
  const row = (h) => ({ no: h.quote_number, date: h.quote_date, price: num(h.price), qty: num(h.qty), who: h.customer_name, pack: h.pack_size });
  const sort = (a, b) => String(b.date).localeCompare(String(a.date));
  const all = hit.map(row).sort(sort);
  const mine = all.filter((x) => hit.find((h) => h.quote_number === x.no && zohoIds.includes(h.zoho_customer_id)));
  const other = want ? named.filter((h) => !sameSize(h)).map(row).sort(sort) : [];
  return { mine, all, other };
}

// The terms printed on a quote: chosen terms in order, numbered from 1. Printed-packaging variants are one-or-the-other.
export function termsFor(terms, includePrinted, picked) {
  return terms.filter((t) => t.kind === "term" && t.is_active && (picked ? picked.includes(t.id) : t.default_on)).map((t) => t.body);
}
export const inr = (n) => n == null || n === "" ? "" : "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n) => Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dmy = (d) => d ? String(d).slice(0, 10).split("-").reverse().join("/") : "";

// "50gm", "50 g", "50G" -> "50g" ; "50ml" -> "50m": used to match the pack size of a quote line with the BOM products under an approval.
export const packKey = (t) => { const m = String(t || "").toLowerCase().replace(/\s/g, "").match(/^([\d.]+)([a-z]?)/); return m ? `${Number(m[1])}${m[2]}` : ""; };

// Purchase rates that look wrong: a rate more than 5 times the typical (median) rate of other items of the same type. Returns { purchaseKey: typicalRate }.
export function rateOutliers(items, rates) {
  const byType = {};
  for (const it of items || []) { const r = num(rates?.[it.key]?.rate); if (r > 0) (byType[it.type || "?"] ||= []).push(r); }
  const med = {}; for (const [t, a] of Object.entries(byType)) { if (a.length < 5) continue; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); med[t] = s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  const out = {};
  for (const it of items || []) { const r = num(rates?.[it.key]?.rate), m = med[it.type || "?"]; if (r > 0 && m > 0 && r > m * 5) out[it.key] = m; }
  return out;
}

// What is saved with an approved price: how it was built, so it can be read back and analysed later.
export function buildSnapshot({ qb, lc, misc, sell, formula, printed, pmMarkup, refCode }) {
  if (!qb || !lc) return null;
  const r4 = (n) => Math.round(num(n) * 10000) / 10000;
  return {
    v: 1, formula: formula || null, formula_auto: !!refCode, include_printed: !!printed, pm_markup_pct: num(pmMarkup),
    material: r4(qb.rm), processing: r4(qb.processing), wastage_pct: qb.wastePct, wastage: r4(qb.wasteMat), margin_pct: qb.marginPct, margin: r4(qb.margin), a: r4(qb.A),
    packing: lc.items.map((x) => ({ name: x.name, category: x.category || "", qty: x.qty, rate: x.rate, src: x.src, date: x.date || null, printed: !!x.printed, counted: !!printed || !x.printed })),
    packing_total: r4(qb.packing), misc: (misc || []).filter((x) => num(x.amt) !== 0 || String(x.name || "").trim()).map((x) => ({ name: String(x.name || "").trim(), amt: r4(x.amt) })), misc_total: r4(qb.miscTotal),
    total: r4(qb.total), cost_before_margin: r4(qb.costBefore), bom_sell_price: sell?.price > 0 ? num(sell.price) : null,
  };
}

// The company follows the approval number: VP... = Velite Pharmaceuticals, RVH-... = Velite Healthcare. Anything else says nothing.
export const approvalFirm = (no) => { const t = String(no || "").trim(); return /^VP\s*-?\s*\d/i.test(t) ? "VP" : /^R?VH\s*-?\s*\d/i.test(t) ? "VH" : null; };
// -> { company, mixed, no }: the one company these products belong to, or mixed when they belong to both
export function companyFor(approvals, companies) {
  const known = (approvals || []).filter(approvalFirm), codes = [...new Set(known.map(approvalFirm))];
  if (codes.length !== 1) return { company: null, mixed: codes.length > 1, no: null };
  return { company: (companies || []).find((c) => c.is_active && c.short_code === codes[0]) || null, mixed: false, no: String(known[0]).trim() };
}
