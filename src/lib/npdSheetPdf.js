import { loadLogo } from "./quotePdf";
import { outputPdf } from "./npdPdf";
import { drawBatchSheet, drawFormulaSheet } from "./npdSheet";
// kind: "formula" | "batch"; mode: "download" | "print"
export async function npdSheetPdf(kind, data, fileName, mode) {
  const [{ jsPDF }, at, logo] = await Promise.all([import("jspdf"), import("jspdf-autotable"), loadLogo()]);
  outputPdf((kind === "batch" ? drawBatchSheet : drawFormulaSheet)({ jsPDF, autoTable: at.default || at.autoTable, logo }, data), fileName, mode);
}
