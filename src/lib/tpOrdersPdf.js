// Downloads the Orders list (as filtered on screen) as an A4 landscape PDF. The PDF font has no rupee sign, so amounts are written "Rs".
export async function downloadOrdersPdf({ head, rows, title, subtitle, fileName, colorOf }) {
  const [{ jsPDF }, at] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const autoTable = at.default || at.autoTable;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text(title, 28, 30);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90); doc.text(subtitle, 28, 44); doc.setTextColor(0);
  autoTable(doc, {
    head: [head], body: rows, startY: 52, margin: { left: 28, right: 28, bottom: 28 },
    styles: { font: "helvetica", fontSize: 7, cellPadding: 2.5, overflow: "linebreak", valign: "top" },
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontSize: 7, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [247, 249, 252] },
    columnStyles: { 3: { fontStyle: "bold", textColor: [30, 58, 138], fontSize: 7.5 } },
    didParseCell: (d) => { if (d.section === "body" && colorOf) { const c = colorOf(d.row.index, d.column.index); if (c) { d.cell.styles.textColor = c; d.cell.styles.fontStyle = "bold"; } } },
    didDrawPage: () => { doc.setFontSize(7.5); doc.setTextColor(120); doc.text(`Page ${doc.internal.getNumberOfPages()}`, W - 28, doc.internal.pageSize.getHeight() - 14, { align: "right" }); doc.setTextColor(0); },
  });
  doc.save(fileName);
}
