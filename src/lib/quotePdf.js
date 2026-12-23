// The quote as a PDF in Velite's usual layout (logo, company block, customer block, table of products with material cost, note, terms).
// The PDF font has no rupee sign, so the price column says INR in its heading.
import logo from "../assets/velite-logo.png";
import { money, dmy } from "./quoteRules";

export const loadLogo = () => new Promise((res) => {
  const img = new Image(); img.onload = () => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0); res({ data: c.toDataURL("image/png"), w: img.naturalWidth, h: img.naturalHeight }); };
  img.onerror = () => res(null); img.src = logo;
});

export async function buildQuotePdf({ req, company, lines, note, terms }) {
  const [{ jsPDF }, at, lg] = await Promise.all([import("jspdf"), import("jspdf-autotable"), loadLogo()]);
  const autoTable = at.default || at.autoTable;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), M = 42;
  if (lg) { const w = 128, h = w * lg.h / lg.w; doc.addImage(lg.data, "PNG", M, 36, w, h); }
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(30, 41, 59); doc.text(company?.name || "Velite", W - M, 52, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(71, 85, 105);
  let y = 66; for (const t of doc.splitTextToSize(company?.address || "", 230)) { doc.text(t, W - M, y, { align: "right" }); y += 11; }
  if (company?.gstin) { doc.text(`GSTIN ${company.gstin}`, W - M, y, { align: "right" }); y += 11; }
  const top = Math.max(y, 36 + (lg ? 128 * lg.h / lg.w : 40)) + 14;
  doc.setDrawColor(210); doc.line(M, top, W - M, top);
  doc.setFontSize(12); doc.setTextColor(30, 41, 59); doc.text("QUOTATION", W / 2, top + 4, { align: "center", baseline: "middle" });
  // customer block (left) and number / date (right)
  let cy = top + 30; doc.setFontSize(9); doc.setTextColor(71, 85, 105); doc.text("To,", M, cy); cy += 15;
  doc.setFont("helvetica", "bold"); doc.setFontSize(12.5); doc.setTextColor(15, 23, 42); doc.text(req.contact_person || req.customer_name || "", M, cy); cy += 15;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(71, 85, 105);
  for (const l of [req.company_line, req.city, req.state, req.country]) if (l && String(l).trim()) { doc.text(String(l).trim(), M, cy); cy += 12; }
  autoTable(doc, { startY: top + 22, margin: { left: W - M - 190, right: M }, theme: "grid", styles: { fontSize: 9, cellPadding: 5, textColor: 60 }, columnStyles: { 0: { fillColor: [241, 245, 249], cellWidth: 80 } },
    body: [["Quote#", req.quote_no || "(draft)"], ["Quote Date", dmy(req.quote_date)], ["Valid for", `${req.valid_days || 15} days`]] });
  const startY = Math.max(cy, doc.lastAutoTable.finalY) + 22;
  autoTable(doc, {
    startY, margin: { left: M, right: M }, theme: "grid",
    head: [["S.no", "Item & Description", "Pack Size", "Qty", "Material Cost (INR)"]],
    body: lines.map((l, i) => [String(i + 1), { content: l.product_name + (l.description ? "\n" + l.description : ""), _d: l.product_name.length }, l.pack_size || "", `${Number(l.qty || 0).toLocaleString("en-IN")} ${l.unit || "pcs"}`, money(l.price)]),
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 6, valign: "top", textColor: 40, lineColor: [226, 232, 240] },
    headStyles: { fillColor: [241, 245, 249], textColor: 71, fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 34, halign: "center" }, 2: { cellWidth: 62 }, 3: { cellWidth: 62, halign: "right" }, 4: { cellWidth: 80, halign: "right" } },
    didParseCell: (d) => { if (d.section === "body" && d.column.index === 1) d.cell.styles.fontSize = 8; },
    didDrawCell: () => {},
  });
  let ny = doc.lastAutoTable.finalY + 18;
  const room = (h) => { if (ny + h > doc.internal.pageSize.getHeight() - 50) { doc.addPage(); ny = 50; } };
  if (note) { doc.setFontSize(9); doc.setTextColor(40); const t = doc.splitTextToSize(note, W - 2 * M - 120); room(t.length * 11 + 6); doc.text(t, M + 14, ny); ny += t.length * 11 + 14; }
  room(30); doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(15, 23, 42); doc.text("Terms & Conditions", M, ny); ny += 14;
  doc.setFontSize(8.2); doc.setTextColor(40);
  terms.forEach((t, i) => { const w = doc.splitTextToSize(`${i + 1}. ${t}`, W - 2 * M); room(w.length * 10 + 3); doc.text(w, M, ny); ny += w.length * 10 + 3; });
  const n = doc.getNumberOfPages(); for (let p = 1; p <= n; p++) { doc.setPage(p); doc.setFontSize(8); doc.setTextColor(150); doc.text(String(p), W - M, doc.internal.pageSize.getHeight() - 24, { align: "right" }); }
  return doc;
}
export async function downloadQuotePdf(args) { const doc = await buildQuotePdf(args); doc.save(`${args.req.quote_no || "Quote-draft"}.pdf`); }
