// Production formulas: reading a pasted / uploaded sheet and checking it before it is saved.
// A formula is stored per 100 kg of finished product. A total above 100 is allowed (water lost by evaporation).
export const normName = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const low = (s) => normName(s).toLowerCase();
const num = (v) => { if (typeof v === "number") return v; const t = String(v ?? "").replace(/,/g, "").trim(); if (t === "" || !/^-?\d*\.?\d+$/.test(t)) return NaN; return Number(t); };

// rows: array of arrays (cells). Returns { name, lines:[{sr,ingredient,unit,qty}], printedTotal, notes:[] }
export function parseRows(rows, sheetName = "") {
  const notes = [];
  let h = -1;
  for (let i = 0; i < rows.length; i++) if ((rows[i] || []).some((c) => low(c).includes("ingredient"))) { h = i; break; }
  if (h < 0) return { name: "", lines: [], printedTotal: null, notes: ["No heading row with “Ingredient” was found"] };
  const head = rows[h].map(low);
  const ci = head.findIndex((c) => c.includes("ingredient"));
  let cu = head.findIndex((c) => c === "unit" || c.startsWith("unit"));
  let cq = head.findIndex((c) => c.includes("required") || c.includes("qty") || c.includes("quantity"));
  if (cq < 0) cq = ci + 2; if (cu < 0) cu = ci + 1;
  let name = "";
  for (let i = h - 1; i >= 0 && !name; i--) for (const c of rows[i] || []) { const t = normName(c); if (t && !/^product name$/i.test(t) && !/^formula|^sr/i.test(t) && !/^(batch|date|version|rev|mfg|exp|code|total|qty|quantity|unit|no\b|s\.?\s?no)/i.test(t) && !/^[\d.,\s/-]+$/.test(t)) { name = t; break; } }
  if (!name && sheetName && !/^product name$/i.test(normName(sheetName)) && !/^sheet\d*$/i.test(normName(sheetName))) name = normName(sheetName);
  const lines = []; let printedTotal = null; let started = false;
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const ing = normName(r[ci]); const q = num(r[cq]);
    if (!ing) { if (started && Number.isFinite(q)) { printedTotal = q; break; } if (started && r.every((c) => normName(c) === "")) { continue; } continue; }
    started = true;
    lines.push({ sr: lines.length + 1, ingredient: ing, unit: normName(r[cu]).toUpperCase() || "KG", qty: q });
  }
  return { name, lines, printedTotal, notes };
}
export function parseText(text, sheetName = "") {
  const rows = String(text || "").split(/\r?\n/).map((l) => l.split(l.includes("\t") ? "\t" : ","));
  return parseRows(rows, sheetName);
}

// Returns { blockers:[], warnings:[], infos:[], lines (units converted), total }
export function checkFormula({ name, lines, printedTotal }, { requireLinks = false } = {}) {
  const blockers = [], warnings = [], infos = [];
  if (low(name).length < 2) blockers.push("The product name is missing");
  if (!lines || lines.length === 0) blockers.push("No ingredients found");
  const out = []; let total = 0; const seen = new Map();
  (lines || []).forEach((l, i) => {
    let q = Number(l.qty), u = String(l.unit || "KG").toUpperCase();
    if (!normName(l.ingredient)) blockers.push(`Row ${i + 1}: ingredient name is missing`);
    if (!Number.isFinite(q) || q <= 0) { blockers.push(`Row ${i + 1} (${l.ingredient}): quantity must be above zero`); q = 0; }
    if (u === "G" || u === "GM" || u === "GMS" || u === "GRAM") { q = q / 1000; u = "KG"; warnings.push(`${l.ingredient}: grams changed to KG`); }
    else if (u !== "KG" && u !== "KGS") blockers.push(`Row ${i + 1} (${l.ingredient}): unit “${l.unit}” is not KG`);
    const k = low(l.ingredient); if (seen.has(k)) warnings.push(`${l.ingredient} appears twice (rows ${seen.get(k)} and ${i + 1})`); else seen.set(k, i + 1);
    out.push({ sr: i + 1, ingredient: normName(l.ingredient), unit: "KG", qty: Math.round(q * 10000) / 10000, rm_id: l.rm_id || null }); total += q;
  });
  total = Math.round(total * 10000) / 10000;
  if (requireLinks) { const un = out.filter((l) => !l.rm_id).length; if (un) blockers.push(`${un} ingredient${un === 1 ? " is" : "s are"} not linked to a raw material of the BOM app (choose one below)`); }
  if (lines && lines.length) {
    if (total < 100) warnings.push(`Total is ${total} kg, below 100 kg: check for a missing ingredient`);
    else if (total > 110) warnings.push(`Total is ${total} kg, much above 100 kg: check the quantities`);
    else if (total > 100) infos.push(`Total ${total} kg: ${Math.round((total - 100) * 1000) / 1000} kg extra is taken as water lost by evaporation — input ${total} kg yields 100 kg`);
    if (printedTotal != null && Math.abs(printedTotal - total) > 0.001) warnings.push(`The sheet shows a total of ${printedTotal} but the rows add up to ${total}`);
  }
  return { blockers, warnings, infos, lines: out, total };
}
export const scale = (lines, kg) => lines.map((l) => ({ ...l, qty: Math.round(l.qty * kg / 100 * 1000) / 1000 }));
