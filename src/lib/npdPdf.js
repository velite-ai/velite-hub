// NPD: any table as an A4 PDF, downloaded or sent to the printer. (The PDF font has no rupee sign; NPD lists carry no amounts.)
export async function npdPdf({ title, subtitle, head, rows, fileName, landscape = true, totalRow, columnStyles, extra, mode = "download", footer = "Velite NPD", fontSize, minRowHeight, grid }) {
  const [{ jsPDF }, at] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const autoTable = at.default || at.autoTable;
  const doc = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text(title, 28, 30);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90);
  const sub = doc.splitTextToSize(subtitle || "", W - 56); doc.text(sub, 28, 44); doc.setTextColor(0);
  const startY = 48 + sub.length * 11;
  autoTable(doc, {
    head: [head], body: totalRow ? [...rows, totalRow] : rows, startY, margin: { left: 28, right: 28, bottom: 32 },
    styles: { font: "helvetica", fontSize: fontSize || (landscape ? 7.5 : 9), cellPadding: fontSize ? 5 : 3, overflow: "linebreak", valign: fontSize ? "middle" : "top", ...(minRowHeight ? { minCellHeight: minRowHeight } : {}), ...(grid ? { lineWidth: 0.4, lineColor: [203, 213, 225] } : {}) },
    headStyles: { fillColor: [13, 148, 136], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [245, 248, 250] }, columnStyles: columnStyles || {},
    didParseCell: (d) => { if (totalRow && d.section === "body" && d.row.index === rows.length) d.cell.styles.fontStyle = "bold"; },
    didDrawPage: () => { doc.setFontSize(7.5); doc.setTextColor(120); doc.text(footer, 28, H - 14); doc.text(`Page ${doc.internal.getNumberOfPages()}`, W - 28, H - 14, { align: "right" }); doc.setTextColor(0); },
  });
  if (extra) extra(doc, autoTable);
  outputPdf(doc, fileName, mode);
}
export function outputPdf(doc, fileName, mode) {
  if (mode === "download") { doc.save(fileName); return; }
  printBlob(doc.output("blob"));
}
// load the PDF in a hidden frame and open the browser's print box (falls back to a new tab)
export function printBlob(blob) {
  const url = URL.createObjectURL(blob);
  const fr = document.createElement("iframe"); fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"; fr.src = url;
  fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { window.open(url, "_blank"); } setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 60000); };
  document.body.appendChild(fr);
}
