// Small CSV helpers (Excel opens the files directly). Cells starting with = + - @ are defused on export.
export const csvCell = (v) => { let t = String(v ?? ""); if (/^[=+@]/.test(t) || (/^-/.test(t) && !/^-?\d+(\.\d+)?$/.test(t))) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
export const toCsv = (rows) => "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
export function downloadCsv(name, rows) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
// Reads CSV text (comma, semicolon or tab separated; quotes allowed) into rows of strings.
export function parseCsv(text) {
  const t = String(text || "").replace(/^\ufeff/, ""); const first = t.split(/\r?\n/)[0] || "";
  const sep = [",", ";", "\t"].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}
// Turns rows into objects using the header row; header names are matched loosely (case, spaces and punctuation ignored).
export const headKey = (s) => String(s || "").toLowerCase().replace(/%/g, "percent").replace(/[^a-z0-9]/g, "");
// "70,5" (decimal comma) -> 70.5; "1,250" and "12.5%" are read as written; not a number -> null
export const numIn = (v) => { let t = String(v ?? "").replace(/%/g, "").trim(); if (!t) return null; if (/^-?\d+,\d{1,2}$/.test(t)) t = t.replace(",", "."); t = t.replace(/,/g, ""); const n = Number(t); return Number.isFinite(n) ? n : null; };
export function tableFrom(rows, aliases) {
  if (!rows.length) return { items: [], missing: Object.keys(aliases) };
  const idx = {}; rows[0].forEach((h, i) => { const k = headKey(h); for (const [name, list] of Object.entries(aliases)) if (idx[name] == null && list.includes(k)) idx[name] = i; });
  const items = rows.slice(1).map((r, n) => { const o = { _row: n + 2 }; for (const name of Object.keys(aliases)) o[name] = idx[name] == null ? "" : String(r[idx[name]] ?? "").trim(); return o; });
  return { items, missing: Object.keys(aliases).filter((n) => idx[n] == null) };
}
// 2026-12-31, 31-12-2026, 31/12/2026, 31.12.26 -> "2026-12-31" (null when empty or not a date)
export function isoDate(v) {
  const s = String(v || "").trim(); if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else { m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/); if (!m) return null; d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export const readFile = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsText(file); });
