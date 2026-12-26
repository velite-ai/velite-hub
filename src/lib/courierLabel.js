// Address labels. jsPDF is passed in so the drawing can be tested without a browser.
import { safe } from "./npdSheet.js";
import { SENDERS, addressLines } from "./courier.js";
export const LABEL_SIZES = { a4x4: "A4 sheet, 4 labels", a4x2: "A4 sheet, 2 labels", roll: "Label printer, 4 × 6 inch" };
const G = { a4x4: { page: "a4", cols: 2, rows: 2, w: 297.6, h: 420.9 }, a4x2: { page: "a4", cols: 1, rows: 2, w: 595.3, h: 420.9 }, roll: { page: [288, 432], cols: 1, rows: 1, w: 288, h: 432 } };
export const ENVELOPES = { env_dl: { name: "Long envelope (DL)", w_mm: 220, h_mm: 110 }, env_c5: { name: "Medium envelope (C5, half A4)", w_mm: 229, h_mm: 162 }, env_c4: { name: "Big envelope (C4, for A4 papers)", w_mm: 324, h_mm: 229 } };
const PT = 72 / 25.4, UNIT = { mm: 1, cm: 10, inch: 25.4 };
// a typed measure in mm, or null
export const toMm = (n, unit) => { const x = Number(String(n ?? "").trim() || NaN); return Number.isFinite(x) && x > 0 ? Math.round(x * (UNIT[unit] || 1) * 10) / 10 : null; };
export const sizeBad = (name, w, h) => (String(name || "").trim().length < 2 ? "Please type a name for this size." : w == null || h == null ? "Please type the width and height as numbers." : [w, h].some((x) => x < 40 || x > 450) ? `This size is ${w} × ${h} mm. It must be between 40 and 450 mm. Check mm, cm or inch.` : null);
// every size that can be chosen: the fixed ones, then those the team added
export const allSizes = (own = []) => [...Object.entries(LABEL_SIZES).map(([id, name]) => ({ id, name, kind: "label", ...G[id] })), ...Object.entries(ENVELOPES).map(([id, e]) => ({ id, kind: "envelope", ...e })), ...own.map((x) => ({ id: x.id, name: x.name, kind: x.kind, w_mm: Number(x.w_mm), h_mm: Number(x.h_mm), own: true }))]
  .map((x) => (x.w_mm ? { ...x, page: [x.w_mm * PT, x.h_mm * PT], cols: 1, rows: 1, w: x.w_mm * PT, h: x.h_mm * PT, text: `${x.name}, ${x.w_mm} × ${x.h_mm} mm` } : { ...x, text: x.name }));
// one label per box: "Box 2 of 3"
export const labelList = (rows, perBox = true) => rows.flatMap((r) => { const n = perBox && r.packing !== "Envelope" ? Math.max(1, Math.min(Number(r.boxes) || 1, 60)) : 1; return Array.from({ length: n }, (_, i) => ({ r, i: i + 1, n })); });
export function drawLabels({ jsPDF }, rows, size = "a4x4", perBox = true) {
  const all = allSizes(), g = typeof size === "object" ? size : all.find((x) => x.id === size) || all[0], dir = Array.isArray(g.page) && g.w > g.h ? "landscape" : "portrait";
  const doc = new jsPDF({ unit: "pt", format: g.page, orientation: dir }), per = g.cols * g.rows, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const z = g.w_mm ? clamp(Math.min(g.w / 270, g.h / 260), 0.62, 1.5) : 1; // small print of a size the team added
  labelList(rows, perBox).forEach(({ r, i, n }, x) => {
    if (x && x % per === 0) doc.addPage(g.page, dir); if (g.kind === "envelope") return envelope(doc, g, r, i, n);
    const c = x % per, X = (c % g.cols) * g.w + 12 * z, Y = Math.floor(c / g.cols) * g.h + 12 * z, W = g.w - 24 * z, H = g.h - 24 * z, big = g.id === "a4x2" ? 1.25 : g.w_mm ? z * 1.35 : 1;
    doc.setDrawColor(90).setLineWidth(0.8).rect(X, Y, W, H); const L = X + 14 * z, R = W - 28 * z, foot = Y + H - 62 * z;
    const put = (t, y, pt, bold, lh = 1.22) => { doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(pt); const l = doc.splitTextToSize(safe(t), R); l.forEach((z, j) => doc.text(z, L, y + j * pt * lh)); return y + l.length * pt * lh; };
    // the text is made smaller until a long address fits above the return address
    const body = (k, draw) => { const h = (t, pt, b) => { doc.setFont("helvetica", b ? "bold" : "normal").setFontSize(pt); return doc.splitTextToSize(safe(t), R).length * pt * 1.22; }; let y = Y + 30 * z; const add = (t, pt, b, gap = 0) => { if (!t) return; y += gap; y = draw ? put(t, y, pt * k, b) : y + h(t, pt * k, b); };
      add("TO,", 11, true); add(r.to_name, 15, true, 6); if (r.to_contact && !String(r.to_name).toUpperCase().includes(String(r.to_contact).toUpperCase())) add(`Attn: ${r.to_contact}`, 12, false); addressLines(r).forEach((t) => add(t, 12, false)); if (r.to_pin) add(`PIN CODE: ${r.to_pin}`, 15, true, 5); if (r.to_phone) add(`MOB: ${r.to_phone}`, 13, true, 2); return y; };
    let k = big; while (k > (g.w_mm ? 0.3 : 0.45) && body(k, false) > foot - 18 * z) k -= g.w_mm ? 0.03 : 0.05; body(k, true);
    doc.setFont("helvetica", "bold").setFontSize(9 * z); if (n > 1) doc.text(`BOX ${i} OF ${n}`, X + W - 14 * z, Y + 18 * z, { align: "right" });
    const o = SENDERS.find((z) => z.name === r.sender) || SENDERS[0]; doc.setLineWidth(0.5).line(X, foot - 10 * z, X + W, foot - 10 * z);
    let y = put("SENT BY (IF UNDELIVERED, PLEASE RETURN):", foot + 4 * z, 8 * z, true); y = put(o.name.toUpperCase(), y + 2 * z, 10 * z, true); y = put(`${o.address}, Mob ${o.phone}`, y, 8.5 * z, false);
    if (r.no) { doc.setFont("helvetica", "normal").setFontSize(7.5 * z).setTextColor(110); doc.text(`Courier C-${r.no}`, X + W - 14 * z, Y + H - 6 * z, { align: "right" }); doc.setTextColor(0); }
  });
  return doc;
}
// an envelope: sent by at the top left, send to in the middle right. No frame, so a small shift in the printer does not show.
function envelope(doc, g, r, i, n) {
  const tall = g.h > g.w, z = Math.max(0.5, Math.min(1.5, tall ? g.w / 330 : Math.min(g.w / 600, g.h / 300))), m = 26 * z, o = SENDERS.find((x) => x.name === r.sender) || SENDERS[0];
  const run = (lines, x, y, w, draw) => { lines.forEach(([t, pt, bold, gap = 0]) => { if (!t) return; doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(pt); y += gap; doc.splitTextToSize(safe(t), w).forEach((l) => { y += pt * 1.22; if (draw) doc.text(l, x, y); }); }); return y; };
  const fy = run([["SENT BY:", 8 * z, true], [o.name.toUpperCase(), 11 * z, true, 1], [o.address, 9 * z], [`Mob ${o.phone}`, 9 * z]], m, m - 6 * z, g.w * (tall ? 0.7 : 0.42), true);
  const x = g.w * (tall ? 0.16 : 0.4), w = g.w - x - m, top = Math.max(g.h * 0.36, fy + 14 * z), who = r.to_contact && !String(r.to_name).toUpperCase().includes(String(r.to_contact).toUpperCase()) ? `Attn: ${r.to_contact}` : "";
  const to = (k) => [["SEND TO:", 10 * k, true], [r.to_name, 16 * k, true, 2 * k], [who, 12.5 * k], ...addressLines(r).map((t) => [t, 12.5 * k]), [r.to_pin && `PIN CODE: ${r.to_pin}`, 15 * k, true, 3 * k], [r.to_phone && `MOB: ${r.to_phone}`, 13 * k, true, 1 * k]];
  let k = z; while (k > 0.4 * z && run(to(k), x, top, w, false) > g.h - m * 0.7) k -= 0.04 * z; run(to(k), x, top, w, true);
  doc.setFont("helvetica", "normal").setFontSize(7.5 * z).setTextColor(110); if (r.no) doc.text(`Courier C-${r.no}`, m, g.h - m * 0.7); doc.setTextColor(0);
  if (n > 1) doc.setFont("helvetica", "bold").setFontSize(10 * z).text(`BOX ${i} OF ${n}`, g.w - m, m + 4 * z, { align: "right" });
}
