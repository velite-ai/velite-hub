// Address labels. jsPDF is passed in so the drawing can be tested without a browser.
import { safe } from "./npdSheet.js";
import { SENDERS, addressLines } from "./courier.js";
export const LABEL_SIZES = { a4x4: "A4 sheet, 4 labels", a4x2: "A4 sheet, 2 labels", roll: "Label printer, 4 × 6 inch" };
const G = { a4x4: { page: "a4", cols: 2, rows: 2, w: 297.6, h: 420.9 }, a4x2: { page: "a4", cols: 1, rows: 2, w: 595.3, h: 420.9 }, roll: { page: [288, 432], cols: 1, rows: 1, w: 288, h: 432 } };
// one label per box: "Box 2 of 3"
export const labelList = (rows, perBox = true) => rows.flatMap((r) => { const n = perBox && r.packing !== "Envelope" ? Math.max(1, Math.min(Number(r.boxes) || 1, 60)) : 1; return Array.from({ length: n }, (_, i) => ({ r, i: i + 1, n })); });
export function drawLabels({ jsPDF }, rows, size = "a4x4", perBox = true) {
  const g = G[size] || G.a4x4, doc = new jsPDF({ unit: "pt", format: g.page }), per = g.cols * g.rows;
  labelList(rows, perBox).forEach(({ r, i, n }, x) => {
    if (x && x % per === 0) doc.addPage(g.page); const c = x % per, X = (c % g.cols) * g.w + 12, Y = Math.floor(c / g.cols) * g.h + 12, W = g.w - 24, H = g.h - 24, big = size === "a4x2" ? 1.25 : 1;
    doc.setDrawColor(90).setLineWidth(0.8).rect(X, Y, W, H); const L = X + 14, R = W - 28, foot = Y + H - 62;
    const put = (t, y, pt, bold, lh = 1.22) => { doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(pt); const l = doc.splitTextToSize(safe(t), R); l.forEach((z, j) => doc.text(z, L, y + j * pt * lh)); return y + l.length * pt * lh; };
    // the text is made smaller until a long address fits above the return address
    const body = (k, draw) => { const h = (t, pt, b) => { doc.setFont("helvetica", b ? "bold" : "normal").setFontSize(pt); return doc.splitTextToSize(safe(t), R).length * pt * 1.22; }; let y = Y + 30; const add = (t, pt, b, gap = 0) => { if (!t) return; y += gap; y = draw ? put(t, y, pt * k, b) : y + h(t, pt * k, b); };
      add("TO,", 11, true); add(r.to_name, 15, true, 6); if (r.to_contact && !String(r.to_name).toUpperCase().includes(String(r.to_contact).toUpperCase())) add(`Attn: ${r.to_contact}`, 12, false); addressLines(r).forEach((t) => add(t, 12, false)); if (r.to_pin) add(`PIN CODE: ${r.to_pin}`, 15, true, 5); if (r.to_phone) add(`MOB: ${r.to_phone}`, 13, true, 2); return y; };
    let k = big; while (k > 0.45 && body(k, false) > foot - 18) k -= 0.05; body(k, true);
    doc.setFont("helvetica", "bold").setFontSize(9); if (n > 1) doc.text(`BOX ${i} OF ${n}`, X + W - 14, Y + 18, { align: "right" });
    const o = SENDERS.find((z) => z.name === r.sender) || SENDERS[0]; doc.setLineWidth(0.5).line(X, foot - 10, X + W, foot - 10);
    let y = put("IF UNDELIVERED, PLEASE RETURN TO:", foot + 4, 8, true); y = put(o.name.toUpperCase(), y + 2, 10, true); y = put(`${o.address}, Mob ${o.phone}`, y, 8.5, false);
    if (r.no) { doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(110); doc.text(`Courier C-${r.no}`, X + W - 14, Y + H - 6, { align: "right" }); doc.setTextColor(0); }
  });
  return doc;
}
