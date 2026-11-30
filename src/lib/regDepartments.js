// Regulatory watch: which Velite department should look at a notice. Pure functions, no database access.
// The department is worked out from the keyword tags (and the source); a reviewer can overwrite it (row.departments).

export const DEPARTMENTS = [
  { id: "regulatory", name: "Regulatory Affairs" },
  { id: "quality", name: "Quality / QC" },
  { id: "packaging", name: "Packaging & Labelling" },
  { id: "export", name: "Export / Trade" },
  { id: "pricing", name: "Pricing" },
  { id: "rnd", name: "R&D / Formulation" },
  { id: "other", name: "Other" },
];
export const DEPT_NAME = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, d.name]));

const TAG_DEPT = {
  "Manufacturing licence": ["regulatory"], "Sale licence": ["regulatory"], "GMP (Schedule M)": ["regulatory"], "Cosmetics rules": ["regulatory"], "Cosmetics": ["regulatory"],
  "Drugs & Cosmetics Act / Rules": ["regulatory"], "CDSCO portal / process": ["regulatory"], "Drug formulations": ["regulatory"],
  "Quality / claims enforcement": ["quality"], "Testing laboratories": ["quality"], "BIS standards": ["quality"], "Pharma": ["quality"], "Personal care / cosmetics standard": ["quality", "rnd"],
  "Labelling / Legal Metrology": ["packaging"], "Packaging / EPR": ["packaging"], "Packaging": ["packaging"],
  "Export / import": ["export"], "Export schemes / trade policy": ["export"], "Pharma / cosmetics trade codes": ["export"],
  "Drug pricing (NPPA / DPCO)": ["pricing"],
  "Ingredients / bans": ["rnd"], "Sunscreen / UV filters": ["rnd"], "Fragrance / essential oils": ["rnd"], "AYUSH / herbal": ["rnd"],
};
const ORDER = DEPARTMENTS.map((d) => d.id);

// Departments of one notice, main one first. A reviewer's choice (row.departments) wins over the keywords.
export function departmentsOf(row) {
  const own = (row.departments || []).filter((x) => DEPT_NAME[x]);
  if (own.length) return own;
  const found = new Set();
  for (const t of row.tags || []) for (const d of TAG_DEPT[t] || []) found.add(d);
  if (!found.size && String(row.source_id || "").startsWith("dgft")) found.add("export");
  if (!found.size) found.add("other");
  return [...found].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}

const days = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
// A notice is "recent" if published in the last 14 days or if BIS comments are still open.
export const isRecent = (r, today) => days(r.published_on, today) <= 14 || (!!r.comment_by && r.comment_by >= today);

// Sections, one per main department, in a fixed order; each with its notices newest first split into recent and older.
export function sectionsByDepartment(rows, today) {
  const m = new Map(ORDER.map((id) => [id, []]));
  for (const r of rows) m.get(departmentsOf(r)[0]).push(r);
  return ORDER.filter((id) => m.get(id).length).map((id) => {
    const list = m.get(id).slice().sort((a, b) => (b.published_on || "").localeCompare(a.published_on || ""));
    const recent = list.filter((r) => isRecent(r, today)), older = list.filter((r) => !isRecent(r, today));
    const open = list.filter((r) => r.comment_by && r.comment_by >= today).map((r) => r.comment_by).sort();
    return { id, name: DEPT_NAME[id], count: list.length, high: list.filter((r) => r.relevance === "high").length, nextDeadline: open[0] || null, recent, older };
  });
}

// How many notices each department has (by main department), for the chip row.
export function departmentCounts(rows) {
  const c = {}; for (const r of rows) { const d = departmentsOf(r)[0]; c[d] = (c[d] || 0) + 1; } return c;
}
