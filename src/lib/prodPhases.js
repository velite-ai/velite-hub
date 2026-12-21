// Phases of a formula (A water phase, B oil phase …): grouping the batch sheet, checking an edit, carrying phases over to a new formula version.

const round3 = (n) => Math.round(n * 1000) / 1000;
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
  const known = new Set(phases.map((p) => p.id));
  // a split ingredient shows once in every phase that holds a portion of it (qty = the portion, total = the whole line)
  const portions = (id) => list.filter((l) => (l.parts || []).some((x) => x.phase === id)).map((l) => {
    const x = l.parts.find((y) => y.phase === id); const first = l.parts.find((y) => known.has(y.phase));
    return { ...l, qty: x.qty, total: l.qty, portion: true, first: first?.phase === id, added_at: x.added_at, added_by: x.added_by };
  });
  const groups = phases.map((p) => ({ id: p.id, name: p.name, note: p.note || null, lines: [...list.filter((l) => l.phase === p.id), ...portions(p.id)].sort((a, b) => a.sr - b.sr) }));
  const other = list.filter((l) => (!l.phase || !known.has(l.phase)) && !(l.parts || []).some((x) => known.has(x.phase)));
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
  // portions of a split ingredient: at least two phases, none also whole, adding up to the formula line
  const lineQty = new Map((lines || []).map((l) => [Number(l.sr), Number(l.qty)]));
  const portions = new Map();
  for (const p of phases || []) {
    const here = new Set();
    for (const x of p.parts || []) {
      const sr = Number(x.sr); const q = Number(x.qty);
      if (!valid.has(sr)) { errors.push(`Ingredient ${sr} is not in this version`); continue; }
      if (seen.has(sr)) errors.push(`Ingredient ${sr} is both whole in a phase and split`);
      if (here.has(sr)) errors.push(`Ingredient ${sr} has two portions in phase ${p.id}`);
      here.add(sr);
      if (!Number.isFinite(q) || q <= 0) errors.push(`A portion of ingredient ${sr} must be more than 0`);
      portions.set(sr, [...(portions.get(sr) || []), q]);
    }
  }
  for (const [sr, qs] of portions) {
    const name = (lines || []).find((l) => Number(l.sr) === sr)?.ingredient || sr;
    const sum = qs.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    if (qs.length < 2) errors.push(`${name} is split but has only one portion`);
    else if (Math.abs(sum - lineQty.get(sr)) > 0.0005) errors.push(`The portions of ${name} add up to ${round3(sum)}, the formula has ${lineQty.get(sr)}`);
  }
  const placed = new Set([...seen, ...portions.keys()]);
  return { errors, unassigned: [...valid].filter((s) => !placed.has(s)).sort((a, b) => a - b) };
}

// A new version may number or spell its lines differently: match the earlier phases to the new lines by ingredient name.
// Returns phases whose sr lists point at the new lines; ingredients that do not match stay unplaced.
export function carryForward(prevPhases, prevLines, newLines) {
  const byName = new Map(); for (const l of newLines || []) if (!byName.has(key(l.ingredient))) byName.set(key(l.ingredient), Number(l.sr));
  const nameOfSr = new Map((prevLines || []).map((l) => [Number(l.sr), key(l.ingredient)]));
  const taken = new Set();
  // a split ingredient is carried over only when the new line has the same total; otherwise it is left unplaced to be split again
  const qtyOf = new Map((newLines || []).map((l) => [Number(l.sr), Number(l.qty)]));
  const partsBy = new Map();
  for (const p of prevPhases || []) for (const x of p.parts || []) { const n = byName.get(nameOfSr.get(Number(x.sr))); if (n != null) partsBy.set(n, (partsBy.get(n) || 0) + Number(x.qty)); }
  const okSplit = new Set([...partsBy].filter(([n, sum]) => Math.abs(sum - qtyOf.get(n)) <= 0.0005).map(([n]) => n));
  return (prevPhases || []).map((p) => ({ id: p.id, name: p.name, note: p.note || "", sr: (p.sr || []).map((s) => byName.get(nameOfSr.get(Number(s)))).filter((s) => s != null && !taken.has(s) && taken.add(s)),
    parts: (p.parts || []).map((x) => ({ sr: byName.get(nameOfSr.get(Number(x.sr))), qty: Number(x.qty) })).filter((x) => x.sr != null && okSplit.has(x.sr)) }));
}

// Which phase an ingredient is in (id or ""), for the editor's drop-downs.
export const phaseOf = (phases, sr) => (phases || []).find((p) => (p.sr || []).includes(Number(sr)))?.id || ((phases || []).some((p) => (p.parts || []).some((x) => Number(x.sr) === Number(sr))) ? "__split" : "");

// Move one ingredient to a phase ("" = none), keeping it in at most one phase.
export function assign(phases, sr, id) {
  return (phases || []).map((p) => { const rest = (p.sr || []).filter((s) => s !== Number(sr)); const parts = (p.parts || []).filter((x) => Number(x.sr) !== Number(sr)); return p.id === id ? { ...p, parts, sr: [...rest, Number(sr)].sort((a, b) => a - b) } : { ...p, parts, sr: rest }; });
}

// The portions of a split ingredient: [{id, qty}] (phase id, kg per 100 kg). Zero or empty portions are dropped.
export const portionsOf = (phases, sr) => (phases || []).flatMap((p) => (p.parts || []).filter((x) => Number(x.sr) === Number(sr)).map((x) => ({ id: p.id, qty: Number(x.qty) })));

// Split one ingredient between phases (it leaves any whole placement). portions = [{id, qty}].
export function setSplit(phases, sr, portions) {
  const use = new Map((portions || []).filter((x) => Number(x.qty) > 0).map((x) => [x.id, Number(x.qty)]));
  return (phases || []).map((p) => { const rest = (p.sr || []).filter((s) => s !== Number(sr)); const parts = (p.parts || []).filter((x) => Number(x.sr) !== Number(sr)); return use.has(p.id) ? { ...p, sr: rest, parts: [...parts, { sr: Number(sr), qty: use.get(p.id) }] } : { ...p, sr: rest, parts }; });
}

// How much of an ingredient is still to be given to a phase: line qty minus the drafted portions (rounded to 3 decimals).
export const leftToSplit = (lineQty, draft) => round3(Number(lineQty) - Object.values(draft || {}).reduce((a, v) => a + (Number(v) > 0 ? Number(v) : 0), 0));
