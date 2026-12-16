// Proforma invoice for advance payment, in the layout of Velite's billing-software sample.
import logo from "../assets/velite-logo.png";
import { inr, inWords } from "./proformaRules";

const loadLogo = () => new Promise((res) => {
  const img = new Image(); img.onload = () => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0); res({ data: c.toDataURL("image/png"), w: img.naturalWidth, h: img.naturalHeight }); };
  img.onerror = () => res(null); img.src = logo;
});
const dmy = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString("en-GB").replace(/\//g, "-"); };

export async function buildProformaPdf(doc0) {
  const x = doc0, c = x.company || {}, p = x.party || {}, t = x.totals;
  const [{ jsPDF }, at, lg] = await Promise.all([import("jspdf"), import("jspdf-autotable"), loadLogo()]);
  const autoTable = at.default || at.autoTable;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 36;
  if (lg) { const w = 110, h = w * lg.h / lg.w; doc.addImage(lg.data, "PNG", M, 30, w, h); }
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(20); doc.text(c.name || "Velite", W - M, 44, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.2); doc.setTextColor(60);
  let y = 57; for (const l of [...doc.splitTextToSize(c.address || "", 260), c.phone && `Phone: ${c.phone}`, c.email && `Email: ${c.email}`, c.dl_no && `D.L. No.: ${c.dl_no}`, c.gstin && `GSTIN: ${c.gstin}`].filter(Boolean)) { doc.text(l, W - M, y, { align: "right" }); y += 10.5; }
  y = Math.max(y, 30 + (lg ? 110 * lg.h / lg.w : 40)) + 8; doc.setDrawColor(190); doc.line(M, y, W - M, y);
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(20); doc.text(x.title || "PROFORMA INVOICE FOR ADVANCE PAYMENT", W / 2, y + 17, { align: "center" });
  autoTable(doc, { startY: y + 28, margin: { left: M, right: M }, theme: "grid", styles: { fontSize: 8.5, cellPadding: 4, textColor: 30, lineColor: 200 }, columnStyles: { 0: { cellWidth: (W - 2 * M) / 2 }, 1: { cellWidth: (W - 2 * M) / 2 } },
    body: [[{ content: ["To,", p.name, p.address, p.state && `State: ${p.state}`, p.gstin && `GSTIN: ${p.gstin}`, p.pan && `PAN: ${p.pan}`, p.dl_no && `D.L. No.: ${p.dl_no}`, p.phone && `Phone: ${p.phone}`].filter(Boolean).join("\n"), styles: { fontStyle: "normal" } },
      { content: [`Invoice No.: ${x.pi_no || "(draft)"}`, `Date: ${dmy(x.pi_date)}`, x.quote_no && `Against quotation: ${x.quote_no}`, x.meta?.transport && `Transport: ${x.meta.transport}`, x.meta?.delivery && `Delivery: ${x.meta.delivery}`, x.meta?.remarks && `Remark: ${x.meta.remarks}`].filter(Boolean).join("\n") }]] });
  const rows = x.lines.map((l, i) => [i + 1, l.name, l.hsn || "", l.batch || "", l.mfg || "", l.exp || "", l.qty, l.free || "", inr(l.rate), `${l.gst}%`, inr(l.qty * l.rate)]);
  for (const e of x.extras || []) rows.push(["", e.label, e.hsn || "", "", "", "", "", "", "", `${e.gst}%`, inr(e.amount)]);
  autoTable(doc, { startY: doc.lastAutoTable.finalY + 10, margin: { left: M, right: M }, theme: "grid",
    head: [["S.N.", "Product", "HSN", "Batch", "Mfg", "Exp", "Qty", "Free", "Rate", "GST%", "Amount"]], body: rows,
    styles: { font: "helvetica", fontSize: 8, cellPadding: 3.5, textColor: 30, lineColor: 200, valign: "top" }, headStyles: { fillColor: [241, 245, 249], textColor: 50, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 24, halign: "center" }, 2: { cellWidth: 48 }, 3: { cellWidth: 40 }, 4: { cellWidth: 34 }, 5: { cellWidth: 34 }, 6: { cellWidth: 34, halign: "right" }, 7: { cellWidth: 28, halign: "right" }, 8: { cellWidth: 46, halign: "right" }, 9: { cellWidth: 32, halign: "right" }, 10: { cellWidth: 56, halign: "right" } } });
  let ny = doc.lastAutoTable.finalY + 8;
  const room = (h) => { if (ny + h > H - 50) { doc.addPage(); ny = 50; } };
  const tb = [["Taxable value", inr(t.taxable)]];
  for (const g of t.tax) { if (t.interstate) tb.push([`IGST ${g.rate}% on ${inr(g.base)}`, inr(g.amount)]); else { tb.push([`CGST ${g.rate / 2}% on ${inr(g.base)}`, inr(g.amount / 2)]); tb.push([`SGST ${g.rate / 2}% on ${inr(g.base)}`, inr(g.amount / 2)]); } }
  if (t.roundOff) tb.push(["Round off", inr(t.roundOff)]);
  tb.push([{ content: "GRAND TOTAL (Rs)", styles: { fontStyle: "bold" } }, { content: inr(t.grand), styles: { fontStyle: "bold" } }]);
  room(tb.length * 16 + 60);
  autoTable(doc, { startY: ny, margin: { left: W - M - 250, right: M }, theme: "grid", body: tb, styles: { fontSize: 8.5, cellPadding: 3.5, textColor: 30, lineColor: 200 }, columnStyles: { 1: { halign: "right", cellWidth: 80 } } });
  ny = doc.lastAutoTable.finalY + 10; doc.setFont("helvetica", "bold"); doc.setFontSize(8.8); doc.setTextColor(20);
  const w = doc.splitTextToSize(`Amount in words: ${inWords(t.grand)}`, W - 2 * M); room(w.length * 11 + 4); doc.text(w, M, ny); ny += w.length * 11 + 8;
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(40);
  const bank = [c.bank_text && `Bank: ${c.bank_text}`, c.upi && `UPI: ${c.upi}`].filter(Boolean);
  for (const b of bank) { const bw = doc.splitTextToSize(b, W - 2 * M); room(bw.length * 11); doc.text(bw, M, ny); ny += bw.length * 11; }
  ny += 6; room(24); doc.setFont("helvetica", "bold"); doc.text("Terms & Conditions", M, ny); ny += 12; doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  (x.terms || []).forEach((tt, i) => { const tw = doc.splitTextToSize(`${i + 1}. ${tt}`, W - 2 * M); room(tw.length * 10 + 2); doc.text(tw, M, ny); ny += tw.length * 10 + 2; });
  const n = doc.getNumberOfPages(); for (let k = 1; k <= n; k++) { doc.setPage(k); doc.setFontSize(8); doc.setTextColor(150); doc.text(`Page ${k} of ${n}`, W - M, H - 22, { align: "right" }); }
  return doc;
}
