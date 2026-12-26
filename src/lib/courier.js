// Courier rules (phase 1): types, tracking, weights, warnings and reading the old sheets. No screen code here so it can be tested.
export const TYPES = {
  fr_goods: { label: "Franchisee goods", c: "#5b21b6", pays: "Party, in the invoice" }, tp_goods: { label: "Third-party goods", c: "#1e40af", pays: "Party, in the invoice" },
  fr_sample: { label: "Franchisee samples", c: "#a21caf", pays: "Velite" }, tp_sample: { label: "Third-party samples", c: "#0369a1", pays: "Velite" },
  enquiry: { label: "New enquiry", c: "#b45309", pays: "Velite" }, vendor: { label: "Vendor", c: "#0f766e", pays: "Velite" }, lab: { label: "Testing lab", c: "#be123c", pays: "Velite" }, other: { label: "Documents / others", c: "#475569", pays: "Velite" },
};
export const KINDS = { franchisee: "Franchisee", third_party: "Third-party", enquiry: "New enquiry", vendor: "Vendor", lab: "Testing lab", other: "Other" };
export const isGoods = (t) => t === "fr_goods" || t === "tp_goods";
// the type follows from who it goes to; the person can still change it
export const typeFor = (kind, goods = false) => ({ franchisee: goods ? "fr_goods" : "fr_sample", third_party: goods ? "tp_goods" : "tp_sample", enquiry: "enquiry", vendor: "vendor", lab: "lab" }[kind] || "other");
export const VENDORS = ["Trackon", "DTDC", "India Post", "Delhivery", "Professional", "Blue Dart"];
export const PACKING = ["Box", "Case", "Envelope"];
// the return address on the label, as on the old Word labels
const RET = "C/o Sanjiv Verma, Grewal Nagar, Hambran 141110", MOB = "+91 82838 19727";
export const SENDERS = ["Velite Healthcare", "Velite India", "Velite Pharmaceuticals", "Velite Sciences Pvt Ltd"].map((name) => ({ name, address: RET, phone: MOB }));
export const senderFor = (type) => (type === "fr_goods" || type === "fr_sample" ? "Velite India" : "Velite Healthcare");

export const key = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const s = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
export const vendorOf = (t) => { const x = s(t); return !x ? null : /track ?on/i.test(x) ? "Trackon" : /dtdc/i.test(x) ? "DTDC" : /(india|indian|speed) ?post|^post/i.test(x) ? "India Post" : /delhivery/i.test(x) ? "Delhivery" : /professional/i.test(x) ? "Professional" : /blue ?dart/i.test(x) ? "Blue Dart" : x; };
// the docket number tells the courier company, so it need not be chosen
export const guessVendor = (d) => { const k = key(d); return /^[A-Z]\d{8,10}$/.test(k) ? "DTDC" : /^(100|500)\d{9}$/.test(k) ? "Trackon" : /^[A-Z]{2}\d{9}IN$/.test(k) ? "India Post" : null; };
// direct = the page opens on this parcel; otherwise the number is copied and pasted there
export function trackOf(vendor, docket) {
  const d = key(docket); if (!d) return null; const v = vendorOf(vendor) || guessVendor(d);
  if (v === "Delhivery") return { url: `https://www.delhivery.com/track-v2/package/${encodeURIComponent(d)}`, direct: true };
  const url = { Trackon: "https://www.trackon.in/courier-tracking", DTDC: "https://www.dtdc.com/track-your-shipment/", "India Post": "https://www.indiapost.gov.in/", Professional: "https://www.tpcindia.com/", "Blue Dart": "https://www.bluedart.com/tracking" }[v];
  return url ? { url, direct: false } : null;
}
export const toKg = (n, unit) => { const x = Number(String(n ?? "").replace(/,/g, "").trim()); if (!String(n ?? "").trim() || !Number.isFinite(x) || x <= 0) return null; return Math.round((unit === "g" ? x / 1000 : x) * 1000) / 1000; };
export const kgText = (k) => (k == null || k === "" ? "" : Number(k) < 1 ? `${Math.round(Number(k) * 1000)} g` : `${Number(Number(k).toFixed(3))} kg`);

export const live = (r) => !r.cancelled_at;
export const fromElsewhere = (r) => r.origin === "console" || r.origin === "dispatch";
export const stateOf = (r) => (r.cancelled_at ? "cancelled" : r.returned_on ? "returned" : r.delivered_on ? "delivered" : r.sent_on ? "sent" : "tosend");
export const STATE = { tosend: ["To send", "#b45309"], sent: ["Sent", "#1d4ed8"], delivered: ["Delivered", "#15803d"], returned: ["Came back", "#b91c1c"], cancelled: ["Cancelled", "#64748b"] };
// worth a look; never a block
export function warningsOf(r, rows = []) {
  const w = []; if (r.cancelled_at) return w;
  if (!s(r.to_address) && r.origin !== "sheet") w.push("Address missing"); else if (!r.sent_on && !s(r.to_pin) && !/\d{6}/.test(String(r.to_address || "").replace(/(\d{3}) (\d{3})/g, "$1$2"))) w.push("PIN code missing");
  if (r.sent_on && !key(r.docket_no)) w.push(fromElsewhere(r) ? `Docket not entered in ${r.origin === "console" ? "the Console" : "Dispatch"}` : "Docket missing");
  if (r.sent_on && r.origin !== "sheet" && r.weight_kg == null) w.push("Weight missing");
  if (key(r.docket_no) && rows.some((x) => x.id !== r.id && live(x) && key(x.docket_no) === key(r.docket_no))) w.push("Docket is on another courier too");
  if (Number(r.weight_kg) > 100) w.push("Weight above 100 kg: check kg or gram");
  return w;
}
// sent more than 5 days ago and nobody has said what happened. Couriers from before December 2026 are left out: the list starts clean.
export const LATE_FROM = "2026-12-01", LATE_DAYS = 5;
export const daysSince = (iso, today) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 864e5);
export const notDelivered = (rows, today) => rows.filter((r) => stateOf(r) === "sent" && r.sent_on >= LATE_FROM && daysSince(r.sent_on, today) > LATE_DAYS).sort((a, b) => a.sent_on.localeCompare(b.sent_on) || (a.no || 0) - (b.no || 0));
// the date a parcel reached or came back: not in the future, not before the first of the ticked couriers was sent
export const doneBad = (rows, on, today) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(on || "")) return "Please choose the date."; if (on > today) return "The date cannot be in the future."; const r = rows.find((x) => x.sent_on > on); return r ? `${r.to_name} was sent after this date. Please check the date.` : null; };
// what one courier company picks up on a day; "" = company not chosen
export function handover(rows, day) { const out = {}; rows.filter((r) => live(r) && r.sent_on === day).sort((a, b) => (a.no || 0) - (b.no || 0)).forEach((r) => { (out[r.vendor || ""] ||= []).push(r); }); return out; }
export const handoverRows = (list) => list.map((r, i) => [i + 1, r.docket_no || "", r.to_name, [placeOf(r), r.to_pin].filter(Boolean).join(" - "), `${r.boxes || 1} ${r.packing || ""}`.trim(), kgText(r.weight_kg)]);
export const handoverTotal = (list) => ["", "", `Total: ${list.length} courier${list.length === 1 ? "" : "s"}`, "", `${list.reduce((a, r) => a + (Number(r.boxes) || 1), 0)} pcs`, kgText(Math.round(list.reduce((a, r) => a + (Number(r.weight_kg) || 0), 0) * 1000) / 1000)];
export const placeOf = (r) => [r.to_city, r.to_state].map(s).filter(Boolean).join(", ");
export const monthsOf = (rows) => [...new Set(rows.filter((r) => live(r) && r.sent_on).map((r) => r.sent_on.slice(0, 7)))].sort().reverse();
export function pick(rows, { type = "all", month = "all", q = "", state = "all" } = {}) {
  const t = q.trim().toLowerCase(), k = key(q);
  return rows.filter((r) => (type === "all" || r.type === type) && (month === "all" || (r.sent_on || "").startsWith(month)) && (state === "all" || stateOf(r) === state)
    && (!t || [r.to_name, r.to_contact, r.to_city, r.contents, r.invoice_no, r.asked_by_name].some((x) => String(x || "").toLowerCase().includes(t)) || (k.length > 3 && key(r.docket_no).includes(k))));
}
export function byType(rows) { const out = {}; for (const t of Object.keys(TYPES)) { const x = rows.filter((r) => r.type === t); out[t] = { n: x.length, charge: x.reduce((a, r) => a + (Number(r.charge) || 0), 0), kg: x.reduce((a, r) => a + (Number(r.weight_kg) || 0), 0) }; } return out; }
export function shareText(r, day = (d) => d) {
  const t = trackOf(r.vendor, r.docket_no);
  return [`Dear ${s(r.to_contact) || s(r.to_name)},`, "", `Your ${isGoods(r.type) ? "goods have" : "parcel has"} been sent by ${r.vendor || "courier"}${r.sent_on ? ` on ${day(r.sent_on)}` : ""}.`, r.contents && !isGoods(r.type) ? `Contents: ${s(r.contents)}` : null, r.invoice_no ? `Invoice no.: ${r.invoice_no}` : null, `Docket no.: ${r.docket_no}`, t ? `Track here: ${t.url}` : null, "", r.sender].filter((x) => x !== null).join("\n");
}
// "TO" side of the label, one line each
export const addressLines = (r) => { const a = String(r.to_address || "").split(/\n+/).map(s).filter(Boolean); const all = key(a.join(" ")); const extra = [s(r.to_city), s(r.to_state)].filter((x) => x && !all.includes(key(x))); if (extra.length) a.push(extra.join(", ")); return a; };

// ---- names: "M/s NEO NEEDS" and "Neo Needs Pvt. Ltd." are one party
const DROP = new Set("MS MR MRS MISS DR DRS SMT PVT LTD PRIVATE LIMITED LLP PHARMA PHARMACEUTICAL PHARMACEUTICALS PHARMACEUTICA PH THE NEW COURIER ADDRESS FINAL LABEL FOR COURIERS ONLINE MANUAL1 COPY OF INDIA CO".split(" "));
export const nameKey = (n) => { const w = String(n ?? "").toUpperCase().replace(/\bM\s*\/\s*S\b/g, " ").replace(/\([^)]*\)/g, " ").replace(/[^A-Z0-9&]+/g, " ").trim().split(" "); const keep = w.filter((x) => x && !DROP.has(x)); return (keep.length ? keep : w).join(""); };
// how many letters differ (spelling mistakes in the old sheet)
function offBy(a, b) { if (Math.abs(a.length - b.length) > 2) return 9; let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; }
export function matchName(name, list) { // list: [{ k: nameKey, ... }]
  const k = nameKey(name); if (k.length < 3) return null; const same = list.filter((x) => x.k === k); if (same.length) return same.find((x) => x.id) || same[0];
  const spelt = k.length >= 7 ? list.filter((x) => x.k.length >= 7 && offBy(x.k, k) <= (k.length >= 11 ? 2 : 1)) : []; if (spelt.length && new Set(spelt.map((x) => x.kind)).size === 1) return spelt.find((x) => x.id) || spelt[0];
  const near = list.filter((x) => Math.min(x.k.length, k.length) >= 6 && (x.k.startsWith(k) || k.startsWith(x.k) || (x.k.length >= 9 && k.includes(x.k)))); return new Set(near.map((x) => x.kind)).size === 1 ? near[0] : null;
}
// addresses of the same party found elsewhere in the Hub: same name first, then a longer or shorter form of it. The PIN is read from the address when it is not written apart.
export function addressIdeas(name, found) {
  const k = nameKey(name), seen = new Set(); if (k.length < 2) return [];
  const near = (x) => { const n = nameKey(x.name); return n === k ? 2 : Math.min(n.length, k.length) >= 6 && (n.startsWith(k) || k.startsWith(n)) ? 1 : 0; };
  return (found || []).map((x) => ({ ...x, near: near(x), pin: s(x.pin) || (String(x.address || "").replace(/\b(\d{3})[ -](\d{3})\b/g, "$1$2").match(/(?<!\d)[1-9]\d{5}(?!\d)/) || [""])[0] })).filter((x) => x.near && s(x.address).length > 9)
    .sort((a, b) => b.near - a.near).filter((x) => { const h = key(x.address).slice(0, 40); if (seen.has(h)) return false; seen.add(h); return true; }).slice(0, 4);
}
const VEND = /poly ?tech|traxi[mn]|lamitube|jasco|print(er|ing)|poly ?tube|packing|packag|propack|\bepl\b|plast|3d techno|carton|kaizen|label/i, LAB = /analytic|laborator|test(ing)? (house|centre|lab)|research lab/i;
export const kindGuess = (name) => (LAB.test(name || "") ? "lab" : VEND.test(name || "") ? "vendor" : null);

// ---- the COURIER_TRACKER sheet
export function sheetDate(v) {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const m = String(v ?? "").trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); if (!m || +m[2] > 12 || +m[1] > 31) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
// the sheet wrote "0.44GM" for 440 gram: a GM figure with a decimal point (or below 2) is a kg figure for goods. "7KG (6.32 KG)": the higher one was charged.
export function sheetWeight(t, goods = true) {
  const x = String(t ?? "").toUpperCase().replace(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/g, " ");
  const kg = [...x.matchAll(/(\d+(?:\.\d+)?)\s*KG/g)].map((m) => +m[1]); if (kg.length) return Math.max(...kg) || null;
  const g = x.match(/(\d+(?:\.\d+)?)\s*(GMS?|GRAMS?|GR?)\b/); if (g) return +g[1] ? (+g[1] < 2 || (goods && g[1].includes(".") && +g[1] < 100) ? +g[1] : +g[1] / 1000) : null;
  const b = x.match(/^\s*(?:SAMPLE'?S?\s*\/?)?\s*(\d*\.\d+)\s*$/); return b && +b[1] > 0 && +b[1] < 30 ? +b[1] : null;
}
// parties: names from the franchisee and third-party masters ("A / B" is two names), used only to tell the type
export const partyNames = (fr, tp) => [...fr.map((n) => ({ name: n, kind: "franchisee" })), ...tp.flatMap((n) => String(n).split(/[/\n]/).map((x) => ({ name: x, kind: "third_party" })))].filter((x) => nameKey(x.name).length > 2);
export function sheetDelivered(t) { const m = s(t).match(/^delivered.*?(\d{1,2})(?:st|nd|rd|th)\s+([a-z]{3})[a-z]*\s*'?\s*(\d{2,4})/i); const i = m ? "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[2].toLowerCase()) : -1; return i < 0 || i % 3 ? null : `20${m[3].slice(-2)}-${String(i / 3 + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
export function parseTracker(rows, addresses = [], from = "2026-01-01", parties = []) {
  const list = [...addresses, ...parties].map((a) => ({ k: nameKey(a.name), kind: a.kind, id: a.id })), seen = {}, out = [];
  const h = rows.findIndex((r) => (r || []).some((c) => /courier id/i.test(String(c ?? "")))); if (h < 0) return null;
  for (const r of rows.slice(h + 1)) {
    const name = s(r[2]); const on = sheetDate(r[1]) || sheetDate(r[9]); if (!name || !on || on < from) continue;
    let ref = `S:${s(r[0]) || name}/${on.slice(0, 7)}`; seen[ref] = (seen[ref] || 0) + 1; if (seen[ref] > 1) ref += `#${seen[ref]}`;
    const contents = String(r[4] ?? "").trim(), units = s(r[5]), docket = String(r[8] ?? "").replace(/\s*\n[\s\S]*/, "").replace(/\s*,\s*$/, "").trim(), goods = /B[IL]{2,3}\b/i.test(contents) && /CASE|BOX|\d/i.test(contents);
    const m = matchName(name, list), kind = m?.kind || kindGuess(name) || (!goods && /SAMPLE/i.test(contents) ? "enquiry" : null); const type = goods && !(kind === "third_party" || kind === "vendor" || kind === "lab") ? "fr_goods" : typeFor(kind, goods); // goods with a bill to an unknown name: nearly always a franchisee
    const sent = sheetDate(r[9]); const has = !!key(docket);
    out.push({ ref, type, sender: senderFor(type), name, place: s(r[3]) || null, contents: contents || null, packing: /ENV/i.test(units) ? "Envelope" : /CASE/i.test(units) ? "Case" : /BOX/i.test(units) ? "Box" : null, boxes: Math.min(parseInt(units, 10) || 0, 500) || null,
      asked_by: s(r[6]) || null, vendor: vendorOf(r[7]), service: /AIR/i.test(r[7] || "") ? "Air" : /SU[RF]/i.test(r[7] || "") ? "Surface" : null, docket: has ? docket : null, sent_on: has ? (sent && sent >= on && sent <= addDays(on, 30) ? sent : on) : null, on, weight_kg: sheetWeight(r[10], goods), note: s(r[10]) || null, delivered_on: has ? sheetDelivered(r[10]) : null, address_id: m?.id || null });
  }
  return out;
}
// Goods already here from the Console often have no docket no.: the same party, courier company and nearest date in the old sheet is the same courier.
// Orders before 9 Oct 2026 were all marked dispatched on 8 Oct, so for that day an earlier sheet date (up to 40 days) also fits. One sheet row joins one courier.
export function joinGoods(rows, goods) {
  const open = goods.filter((g) => fromElsewhere(g) && live(g) && !g.sheet_ref && !key(g.docket_no) && g.sent_on), taken = new Set(goods.map((g) => key(g.docket_no)).filter(Boolean)), pairs = [];
  const inv = (t) => (String(t || "").toUpperCase().match(/\bV-?\s?\d{4}\b/) || [""])[0].replace(/\D/g, "");
  rows.forEach((r, i) => { if (!isGoods(r.type) || !r.docket || taken.has(key(r.docket))) return; const on = r.sent_on || r.on;
    open.forEach((g, j) => { if (g.vendor !== r.vendor || !matchName(r.name, [{ k: nameKey(g.to_name), kind: "x" }])) return; const d = Math.round((Date.parse(on) - Date.parse(g.sent_on)) / 864e5), a = inv(`${r.contents} ${r.note}`), b = inv(g.invoice_no); if (a && b && a !== b) return;
      if ((a && a === b) || (d <= 4 && d >= (g.sent_on === "2026-10-08" ? -40 : -4))) pairs.push([a && a === b ? -1 : Math.abs(d), i, j]); }); });
  const ri = new Set(), gj = new Set(), out = rows.slice(); pairs.sort((x, y) => x[0] - y[0] || y[1] - x[1]).forEach(([, i, j]) => { if (ri.has(i) || gj.has(j)) return; ri.add(i); gj.add(j); out[i] = { ...rows[i], join_id: open[j].id }; });
  return out;
}
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// ---- the address list (Excel): Kind, Name, Contact, Address, City, State, PIN, Phone, Franchisee code, Third-party name, Check
export const ADDR_HEAD = ["Kind", "Name", "Contact", "Address", "City", "State", "PIN", "Phone", "Franchisee code", "Third-party name", "Check"];
export function parseAddresses(rows) {
  const h = rows.findIndex((r) => (r || []).some((c) => /^name$/i.test(s(c))) && (r || []).some((c) => /^address$/i.test(s(c)))); if (h < 0) return null;
  const at = (n) => rows[h].findIndex((c) => key(c) === key(n)); const ix = Object.fromEntries(ADDR_HEAD.map((n) => [n, at(n)])); const kinds = Object.entries(KINDS);
  return rows.slice(h + 1).map((r) => { const g = (n) => (ix[n] < 0 ? null : String(r[ix[n]] ?? "").trim() || null); const k = key(g("Kind"));
    return { kind: (kinds.find(([a, b]) => key(a) === k || key(b) === k) || ["other"])[0], name: g("Name"), contact: g("Contact"), address: g("Address"), city: g("City"), state: g("State"), pin: g("PIN"), phone: g("Phone"), fr_code: g("Franchisee code"), party: g("Third-party name"), needs_check: /^(y|yes|check)/i.test(g("Check") || "") }; }).filter((x) => x.name);
}
