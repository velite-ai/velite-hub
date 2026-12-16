// Proforma invoice rules: GST split, totals, round-off and amount in words (Indian style).
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const defaultGst = (hsn) => (String(hsn || "").startsWith("3004") ? 5 : 18);
export const inr = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const two = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : ""));
const three = (n) => (n >= 100 ? ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + two(n % 100) : "") : two(n));
export function inWords(amount) {
  const rupees = Math.floor(Math.round(Number(amount) * 100) / 100), paise = Math.round((Number(amount) - rupees) * 100);
  if (!rupees && !paise) return "Zero Rupees Only";
  const parts = []; let n = rupees;
  const cr = Math.floor(n / 10000000); n %= 10000000; const lk = Math.floor(n / 100000); n %= 100000; const th = Math.floor(n / 1000); n %= 1000;
  if (cr) parts.push(three(cr) + " Crore"); if (lk) parts.push(two(lk) + " Lakh"); if (th) parts.push(two(th) + " Thousand"); if (n) parts.push(three(n));
  return (parts.join(" ") || "Zero") + " Rupees" + (paise ? " and " + two(paise) + " Paise" : "") + " Only";
}

// Is the sale outside the company's state? GSTIN's first two digits win, else the state name.
export function isInterstate(partyGstin, partyState, companyStateCode = "03") {
  const g = String(partyGstin || "").trim();
  if (/^\d{2}/.test(g)) return g.slice(0, 2) !== companyStateCode;
  const s = String(partyState || "").trim().toLowerCase();
  if (!s) return false;
  return !/punjab/.test(s);
}

// lines: [{qty, rate, gst}], extras: [{amount, gst}] -> totals. Tax is worked per GST rate.
export function piTotals(lines, extras, interstate) {
  const goods = r2(lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0));
  const items = [...lines.map((l) => ({ amt: (Number(l.qty) || 0) * (Number(l.rate) || 0), gst: Number(l.gst) || 0 })), ...extras.map((e) => ({ amt: Number(e.amount) || 0, gst: Number(e.gst) || 0 }))];
  const byRate = {};
  for (const it of items) { byRate[it.gst] = (byRate[it.gst] || 0) + it.amt; }
  const taxable = r2(items.reduce((a, i) => a + i.amt, 0));
  const tax = Object.entries(byRate).map(([g, base]) => ({ rate: Number(g), base: r2(base), amount: r2(base * Number(g) / 100) })).sort((a, b) => a.rate - b.rate);
  const taxTotal = r2(tax.reduce((a, t) => a + t.amount, 0));
  const raw = taxable + taxTotal, grand = Math.round(raw);
  return { goods, taxable, tax, taxTotal, interstate, roundOff: r2(grand - raw), grand: grand };
}

// Indian financial year label, e.g. "2026-27"
export function financialYear(d = new Date()) { const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String((y + 1) % 100).padStart(2, "0")}`; }

export const PI_TERMS = [
  "Goods once sold will not be taken back or exchanged.",
  "Payment in advance; goods will be dispatched after the payment is received.",
  "Interest @24% p.a. will be charged if payment is not made within 15 days.",
  "Subject to Ludhiana (Punjab) jurisdiction only.",
  "This is a software generated document; signature is not required.",
];
