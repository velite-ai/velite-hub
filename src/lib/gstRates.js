// HSN and GST rate of each product (Quotes > HSN & GST rates). A product is known by its approval number; one without a number by its name.
export const GST_RATES = [0, 5, 18, 40];
const norm = (t) => String(t || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const nameKey = (t) => String(t || "").toLowerCase().replace(/\s*[0-9]+(\.[0-9]+)?\s*(ml|gm|g|kg|ltr|l|mg|pcs|tabs)\.?\s*$/, "").replace(/[^a-z0-9]/g, "");
export const gstKey = (approvalNo, name) => norm(approvalNo) || "N:" + nameKey(name);
export const hsnOk = (h) => /^(\d{4}|\d{6}|\d{8})$/.test(String(h || "").trim());
const has = (v) => v !== "" && v != null;
export const isConfirmed = (r) => has(r?.gst) && has(r?.hsn);

// What a proforma line starts with: Accounts' rate, else the Zoho suggestion, else empty (never a guess)
export function lineGst(list, line) {
  const r = (list || []).find((x) => x.key === gstKey(line.approval_no, line.product_name));
  if (isConfirmed(r)) return { hsn: r.hsn, gst: Number(r.gst), src: "confirmed" };
  if (r && has(r.sug_hsn) && has(r.sug_gst)) return { hsn: r.sug_hsn, gst: Number(r.sug_gst), src: "suggested" };
  return { hsn: "", gst: "", src: "none" };
}
// The one rate this HSN has in the list (confirmed ones count first); null when it has none or more than one
export function hsnRate(list, hsn) {
  const h = String(hsn || "").trim(); if (!hsnOk(h)) return null;
  const one = (a) => { const s = [...new Set(a.map(Number))]; return s.length === 1 ? s[0] : null; };
  const c = (list || []).filter((r) => isConfirmed(r) && r.hsn === h).map((r) => r.gst);
  return c.length ? one(c) : one((list || []).filter((r) => r.sug_hsn === h && has(r.sug_gst)).map((r) => r.sug_gst));
}
// Things Accounts should look at twice. v = {hsn, gst} as shown; firm from the approval number
export function gstDoubts(r, v) {
  const out = [], h = String(v.hsn || "").trim(), g = has(v.gst) ? Number(v.gst) : null, med = /^30/.test(h), vh = /^R?VH/i.test(String(r.approval_no || "")), vp = /^VP/i.test(String(r.approval_no || ""));
  if (h && !hsnOk(h)) out.push("HSN must be 4, 6 or 8 digits");
  if (h && vh && med) out.push("Velite Healthcare product with a medicine HSN");
  if (h && vp && !med) out.push("Velite Pharmaceuticals product with a cosmetic HSN");
  if (g != null && med && g === 18) out.push("Medicine HSN with 18%");
  if (r.sug_many && !isConfirmed(r)) out.push("Zoho has more than one HSN or rate for this product");
  return out;
}
// Notes shown above a proforma: rates not confirmed yet, changed by hand, or an HSN that looks wrong
export function gstWarnings(list, lines, rows) {
  return rows.flatMap((x, i) => {
    const w = lineGst(list, lines[i]), n = lines[i].product_name, out = [];
    if (w.src === "confirmed" && has(x.gst) && Number(x.gst) !== w.gst) out.push(`${n}: Accounts confirmed ${w.gst}%, but ${x.gst}% is typed.`);
    else if (w.src === "confirmed" && x.hsn !== w.hsn) out.push(`${n}: Accounts confirmed HSN ${w.hsn}, but ${x.hsn || "nothing"} is typed.`);
    if (w.src === "suggested") out.push(`${n}: HSN and GST are from Zoho and not confirmed by Accounts yet. Please check them.`);
    if (w.src === "none") out.push(`${n}: Accounts has not given an HSN and GST rate yet. Please type them.`);
    if (x.hsn && !hsnOk(x.hsn)) out.push(`${n}: the HSN ${x.hsn} does not look right (4, 6 or 8 digits).`);
    return out;
  });
}
