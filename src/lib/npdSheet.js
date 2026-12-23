// NPD: the Formula Sheet and the Trial Batch Sheet as A4 PDFs. The page is drawn here with the jsPDF tools passed in, so it can be tested without a browser (npdSheetPdf.js loads them).
export const SHEET_COMPANIES = ["Velite Healthcare", "Velite Pharmaceuticals"];
const TEAL = [13, 128, 118], PALE = [230, 244, 242], INK = [22, 30, 40], GREY = [100, 110, 122], LINE = [196, 204, 212], RED = [185, 28, 28], M = 34;
// the PDF font knows only Latin letters
const SWAP = { "β": "beta", "α": "alpha", "γ": "gamma", "µ": "u", "μ": "u", "≥": ">=", "≤": "<=", "–": "-", "—": "-", "−": "-", "‘": "'", "’": "'", "“": '"', "”": '"', "…": "...", "™": "(TM)", "₹": "Rs ", "•": "-", "→": "to" };
export const safe = (s) => String(s ?? "").replace(/[^\x00-\xff]|µ/g, (c) => SWAP[c] ?? (/\s/.test(c) ? " " : "?"));
const clean = (s) => safe(s).replace(/\s*\|\s*/g, ", ").trim();
const num = (v) => Number(v) || 0;
// ingredient (trade) name and INCI name, always two separate things
export function sheetNames(l) {
  const inci = clean(l.ingredient_name), trade = clean(l.trade_name); if (!trade) return [inci.replace(/\s+/g, " "), "-"];
  const x = inci.startsWith(`${trade}  `) ? inci.slice(trade.length) : inci; return [trade.replace(/\s+/g, " "), x.replace(/\s+/g, " ").trim() || "-"];
}
const dec = (n, max) => (String(Math.round(num(n) * 10 ** max) / 10 ** max).split(".")[1] || "").length;
export const pctPlaces = (lines) => Math.max(2, ...lines.map((l) => dec(l.percentage, 4)));
export const gramPlaces = (lines, g) => (lines.some((l) => { const q = (num(l.percentage) * g) / 100; return q < 1 && dec(q, 3) > 2; }) ? 3 : 2); // small amounts keep the third decimal
export const sumPct = (lines) => Math.round(lines.reduce((s, l) => s + num(l.percentage), 0) * 1e4) / 1e4;
export function sheetPhases(lines) { const m = new Map(); lines.forEach((l) => { const k = String(l.phase || "").trim() || "-"; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }); return [...m].sort((a, b) => a[0].localeCompare(b[0])); }
export function totalLabel(t, tail) { const d = Math.round((t - 100) * 1e4) / 1e4; return d === 0 ? "TOTAL" : `TOTAL: ${Math.max(0.01, Math.abs(d)).toFixed(2)}% ${d > 0 ? "above" : "below"} 100. ${tail}`; }
export const phText = (a, b) => { const x = String(a ?? "").trim(), y = String(b ?? "").trim(); return x && y ? `${x} to ${y}` : x ? `${x} or more` : y ? `up to ${y}` : ""; };

function start({ jsPDF, logo }, kind, ref, product, company, facts) {
  const doc = new jsPDF({ unit: "pt", format: "a4" }), W = doc.internal.pageSize.getWidth();
  if (logo) doc.addImage(logo.data, "PNG", M, 24, 98, (98 * logo.h) / logo.w);
  doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...TEAL).text(kind, W - M, 38, { align: "right" });
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...GREY).text(`${company}  |  New Product Development`, W - M, 52, { align: "right" });
  doc.setDrawColor(...TEAL).setLineWidth(1.5).line(M, 64, W - M, 64);
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(...INK); const pl = doc.splitTextToSize(safe(product), W - 2 * M - 150); doc.text(pl, M, 85);
  doc.setFontSize(13).text(safe(ref), W - M, 85, { align: "right" });
  const y = 95 + (pl.length - 1) * 17, cw = (W - 2 * M) / 4, h = 30, rows = Math.ceil(facts.length / 4);
  doc.setDrawColor(...LINE).setLineWidth(0.5).rect(M, y, W - 2 * M, rows * h);
  facts.forEach(([k, v], i) => { const x = M + (i % 4) * cw, yy = y + Math.floor(i / 4) * h; if (i % 4) doc.line(x, yy, x, yy + h); else if (i) doc.line(M, yy, W - M, yy);
    doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...GREY).text(k, x + 6, yy + 11);
    const s = safe(v) || "-"; doc.setFont("helvetica", "bold").setFontSize(9.5).setTextColor(...INK); if (doc.getTextWidth(s) > cw - 10) doc.setFontSize(7.5); doc.text(doc.splitTextToSize(s, cw - 10)[0], x + 6, yy + 23); });
  return { doc, W, H: doc.internal.pageSize.getHeight(), y: y + rows * h + 10 };
}
function finish({ doc, W, H }, ref, confidential, printed) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setDrawColor(...LINE).setLineWidth(0.5).line(M, H - 28, W - M, H - 28); doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY);
    doc.text(safe(`${ref}${confidential ? "  |  CONFIDENTIAL" : ""}`), M, H - 16); doc.text(`Printed ${printed}`, W - M - 130, H - 16, { align: "center" }); doc.text(`Page ${i} of ${n}`, W - M, H - 16, { align: "right" }); }
  return doc;
}
const base = { theme: "grid", margin: { left: M, right: M, top: 34, bottom: 40 }, rowPageBreak: "avoid", styles: { font: "helvetica", fontSize: 9, textColor: INK, lineColor: LINE, lineWidth: 0.5, cellPadding: { top: 4.5, bottom: 4.5, left: 5, right: 5 }, valign: "middle" }, headStyles: { fillColor: TEAL, textColor: 255, fontStyle: "bold", fontSize: 8.5 } };
const R = (content, styles) => ({ content, styles: { halign: "right", ...styles } });
const BAND = { fillColor: PALE, textColor: TEAL, fontStyle: "bold" };
function signs({ doc, W, H }, y, list) {
  if (y + 58 > H - 34) { doc.addPage(); y = 40; } const w = (W - 2 * M - 60) / list.length;
  list.forEach(([k, v], i) => { const x = M + i * (w + 60); doc.setDrawColor(...INK).setLineWidth(0.6).line(x, y + 34, x + w, y + 34); doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text(safe(v ? `${k}: ${v}` : k), x, y + 46); doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY).text("Signature and date", x, y + 56); });
}

// f: { code, version, product, company, client, category, status, date, preparedBy, ph, confidential, printed, notes, reason, grams (optional batch), lines }
export function drawFormulaSheet(tools, f) {
  const { autoTable } = tools, c = start(tools, "FORMULA SHEET", `Version ${f.version}`, f.product, f.company, [["Project no.", f.code], ["Client", f.client || "Internal"], ["Category", f.category], ["Status", f.status], ["Formula date", f.date], ["Prepared by", f.preparedBy], ["Target pH", f.ph], ["Ingredients", f.lines.length]]);
  const d = pctPlaces(f.lines), t = sumPct(f.lines), g = num(f.grams), gd = gramPlaces(f.lines, g), gr = (ls) => ((sumPct(ls) * g) / 100).toFixed(gd);
  const role = f.lines.some((l) => l.role_note || l.remarks), body = []; let n = 0;
  for (const [ph, ls] of sheetPhases(f.lines)) {
    body.push([{ content: `PHASE ${safe(ph)}`, colSpan: 3, styles: BAND }, ...(role ? [{ content: "", styles: BAND }] : []), R(sumPct(ls).toFixed(d), BAND), ...(g ? [R(gr(ls), BAND)] : [])]);
    for (const l of ls) { const [a, b] = sheetNames(l); body.push([{ content: ++n, styles: { halign: "center" } }, { content: a, styles: { fontStyle: "bold" } }, b, ...(role ? [[l.role_note, l.remarks].filter(Boolean).map(clean).join("; ")] : []), R(num(l.percentage).toFixed(d)), ...(g ? [R(gr([l]))] : [])]); }
  }
  const T = { fontStyle: "bold", fontSize: 10.5, textColor: t === 100 ? INK : RED };
  body.push([{ content: totalLabel(t, "Correct the formula before the trial."), colSpan: role ? 4 : 3, styles: T }, R(t.toFixed(d), T), ...(g ? [R(gr(f.lines), T)] : [])]);
  const cols = { 0: { cellWidth: 30 }, 1: { cellWidth: role ? 125 : 160 } }; if (role) cols[3] = { cellWidth: 85 }; cols[role ? 4 : 3] = { cellWidth: 54 }; if (g) cols[role ? 5 : 4] = { cellWidth: 72 };
  autoTable(c.doc, { ...base, startY: c.y, head: [["No.", "Ingredient name", "INCI name", ...(role ? ["Role"] : []), R("% w/w"), ...(g ? [R(`For ${+(g / 1000).toFixed(4)} kg (g)`)] : [])]], body, columnStyles: cols });
  const notes = [["Change from the last version", f.reason], ["Chemist notes", f.notes]].filter((x) => String(x[1] || "").trim());
  if (notes.length) autoTable(c.doc, { ...base, startY: c.doc.lastAutoTable.finalY + 10, rowPageBreak: "auto", body: notes.map(([k, v]) => [{ content: k, styles: { fontStyle: "bold", valign: "top" } }, safe(v).trim()]), columnStyles: { 0: { cellWidth: 110 } } });
  signs(c, c.doc.lastAutoTable.finalY + 12, [["Prepared by", f.preparedBy], ["Checked by"]]);
  return finish(c, `${f.code}  |  Formula V${f.version}`, f.confidential, f.printed);
}

// f: as above plus { batchNo, grams, purpose, checkedBy, weighed: { [line id]: { w, actual } } }
export function drawBatchSheet(tools, f) {
  const { autoTable } = tools, g = num(f.grams), c = start(tools, "TRIAL BATCH SHEET", f.batchNo || "Trial", f.product, f.company, [["Project no.", f.code], ["Formula", `Version ${f.version}`], ["Trial date", f.date], ["Batch size", g ? `${+g.toFixed(3)} g` : ""], ["Purpose", f.purpose], ["Client", f.client || "Internal"], ["Prepared by", f.preparedBy], ["Target pH", f.ph]]);
  const { doc, W, H } = c, d = pctPlaces(f.lines), t = sumPct(f.lines), gd = gramPlaces(f.lines, g), gr = (ls) => (g ? ((sumPct(ls) * g) / 100).toFixed(gd) : ""), body = []; let n = 0;
  for (const [ph, ls] of sheetPhases(f.lines)) {
    body.push([{ content: `PHASE ${safe(ph)}`, colSpan: 3, styles: BAND }, R(sumPct(ls).toFixed(d), BAND), R(gr(ls), BAND), { content: "", colSpan: 3, styles: BAND }]);
    for (const l of ls) { const [a, b] = sheetNames(l), w = f.weighed?.[l.id] || {}; body.push([{ content: ++n, styles: { halign: "center" } }, { content: a, styles: { fontStyle: "bold" } }, { content: b, styles: { fontSize: 8 } }, R(num(l.percentage).toFixed(d)), R(gr([l]), { fontStyle: "bold", fontSize: 10 }), R(w.actual ?? ""), "", { content: "", tick: w.w ? 2 : 1 }].map((x) => (typeof x === "string" ? { content: x } : x))); }
  }
  const T = { fontStyle: "bold", fontSize: 10.5, textColor: t === 100 ? INK : RED }; body.push([{ content: totalLabel(t, "Check first."), colSpan: 3, styles: T }, R(t.toFixed(d), T), R(gr(f.lines), T), "", "", ""]);
  autoTable(doc, { ...base, startY: c.y, head: [["No.", "Ingredient name", "INCI name", R("% w/w"), R("Required (g)"), "Weighed (g)", "Lot no.", "Done"]], body, bodyStyles: { minCellHeight: 22 },
    columnStyles: { 0: { cellWidth: 26 }, 1: { cellWidth: 108 }, 3: { cellWidth: 46 }, 4: { cellWidth: 64 }, 5: { cellWidth: 60 }, 6: { cellWidth: 58 }, 7: { cellWidth: 34 } },
    didDrawCell: (x) => { const k = x.section === "body" && x.cell.raw?.tick; if (!k) return; const bx = x.cell.x + 12, by = x.cell.y + x.cell.height / 2 - 5; doc.setDrawColor(...GREY).setLineWidth(0.8).rect(bx, by, 10, 10); if (k === 2) doc.setDrawColor(...TEAL).setLineWidth(1.5).line(bx + 2, by + 5, bx + 4.5, by + 8).line(bx + 4.5, by + 8, bx + 8.5, by + 2); } });
  let y = doc.lastAutoTable.finalY + 10; if (y + 285 > H - 34) { doc.addPage(); y = 36; }
  autoTable(doc, { ...base, startY: y, head: [["Making notes (order of addition, what was done)", "Temp. (\u00b0C)", "Speed (rpm)", "Time (min)"]], body: Array.from({ length: 4 }, () => ["", "", "", ""]), bodyStyles: { minCellHeight: 20 }, columnStyles: { 1: { cellWidth: 62 }, 2: { cellWidth: 68 }, 3: { cellWidth: 62 } } });
  const k = (content) => ({ content, styles: { fontStyle: "bold", fillColor: [247, 249, 250] } });
  autoTable(doc, { ...base, startY: doc.lastAutoTable.finalY + 10, head: [[{ content: "Result of the trial", colSpan: 6 }]], bodyStyles: { minCellHeight: 21 }, columnStyles: Object.fromEntries([0, 1, 2, 3, 4, 5].map((i) => [i, { cellWidth: (W - 2 * M) / 6 }])),
    body: [[k(f.ph ? `pH (${safe(f.ph)})` : "pH"), "", k("Viscosity"), "", k("Final weight"), ""], [k("Appearance"), "", k("Colour"), "", k("Odour"), ""], [k("Remarks"), { content: "", colSpan: 5 }], [k("Decision"), { content: "", colSpan: 5, decide: true }]],
    didDrawCell: (x) => { if (!x.cell.raw?.decide) return; let bx = x.cell.x + 8; const by = x.cell.y + x.cell.height / 2 - 5; for (const s of ["Pass", "Change the formula", "Fail"]) { doc.setDrawColor(...GREY).setLineWidth(0.8).rect(bx, by, 10, 10); doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...INK).text(s, bx + 15, by + 8.5); bx += doc.getTextWidth(s) + 45; } } });
  signs(c, doc.lastAutoTable.finalY + 2, [["Prepared by", f.preparedBy], ["Checked by", f.checkedBy]]);
  return finish(c, `${f.batchNo || "Trial"}  |  ${f.code}  |  Formula V${f.version}`, f.confidential, f.printed);
}
