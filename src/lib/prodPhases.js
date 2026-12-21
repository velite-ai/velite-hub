// Phases of a formula (A water phase, B oil phase …): grouping the batch sheet, checking an edit, carrying phases over to a new formula version.

const key = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// Next free phase letter: A, B, C … then A2, B2 … (at most 3 characters).
export function nextPhaseId(phases) {
  const used = new Set((phases || []).map((p) => p.id));
  for (const suffix of ["", "2", "3"]) for (let i = 0; i < 26; i++) { const id = String.fromCharCode(65 + i) + suffix; if (!used.has(id)) return id; }
  return "Z9";
}

// Group batch-sheet lines under their phases, in phase order; lines with no phase go last under "Other". With no phases there is one unnamed group.
export function groupLines(lines, phases) {
  const list = lines || [];
  if (!phases || phases.length === 0) return [{ id: null, name: null, note: null, lines: list }];
  const groups = phases.map((p) => ({ id: p.id, name: p.name, note: p.note || null, lines: list.filter((l) => l.phase === p.id) }));
  const known = new Set(phases.map((p) => p.id));
  const other = list.filter((l) => !l.phase || !known.has(l.phase));
  if (other.length) groups.push({ id: "", name: "Other", note: null, lines: other });
  return groups.filter((g) => g.lines.length > 0 || g.id !== "");
}

// Checks phases before saving. lines = the version's ingredient lines ({sr}). Returns { errors[], unassigned: [sr] }.
export function checkPhases(phases, lines) {
  const errors = []; const ids = new Set(); const seen = new Set(); const valid = new Set((lines || []).map((l) => Number(l.sr)));
  if ((phases || []).length > 12) errors.push("Use up to 12 phases");
  for (const p of phases || []) {
    const id = String(p.id || "").trim();
    if (!id) errors.push("Every phase needs a letter");
    else if (ids.has(id)) errors.push(`Phase ${id} is used twice`);
    ids.add(id);
    const name = String(p.name || "").trim();
    if (!name) errors.push(`Give phase ${id || "?"} a name`);
    else if (name.length > 40) errors.push(`The name of phase ${id} is too long`);
    if (String(p.note || "").length > 300) errors.push(`The note of phase ${id} is too long`);
    for (const sr of p.sr || []) { if (!valid.has(Number(sr))) errors.push(`Ingredient ${sr} is not in this version`); if (seen.has(Number(sr))) errors.push(`Ingredient ${sr} is in two phases`); seen.add(Number(sr)); }
  }
  return { errors, unassigned: [...valid].filter((s) => !seen.has(s)).sort((a, b) => a - b) };
}

// A new version may number or spell its lines differently: match the earlier phases to the new lines by ingredient name.
// Returns phases whose sr lists point at the new lines; ingredients that do not match stay unplaced.
export function carryForward(prevPhases, prevLines, newLines) {
  const byName = new Map(); for (const l of newLines || []) if (!byName.has(key(l.ingredient))) byName.set(key(l.ingredient), Number(l.sr));
  const nameOfSr = new Map((prevLines || []).map((l) => [Number(l.sr), key(l.ingredient)]));
  const taken = new Set();
  return (prevPhases || []).map((p) => ({ id: p.id, name: p.name, note: p.note || "", sr: (p.sr || []).map((s) => byName.get(nameOfSr.get(Number(s)))).filter((s) => s != null && !taken.has(s) && taken.add(s)) }));
}

// Which phase an ingredient is in (id or ""), for the editor's drop-downs.
export const phaseOf = (phases, sr) => (phases || []).find((p) => (p.sr || []).includes(Number(sr)))?.id || "";

// Move one ingredient to a phase ("" = none), keeping it in at most one phase.
export function assign(phases, sr, id) {
  return (phases || []).map((p) => { const rest = (p.sr || []).filter((s) => s !== Number(sr)); return p.id === id ? { ...p, sr: [...rest, Number(sr)].sort((a, b) => a - b) } : { ...p, sr: rest }; });
}
