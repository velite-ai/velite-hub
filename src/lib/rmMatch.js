// Linking a formula's ingredient names to the raw materials of the BOM app. Pure logic (no supabase).
export const rmKey = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s) => new Set(String(s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

// rms: [{id,name,inci}], aliases: [{key,rm_id}]. Returns {rm_id, how} when it is certain, else {rm_id:null}.
// Certain = remembered earlier choice, or exactly one raw material with the same name (spacing / case / punctuation ignored), or exactly one with the same INCI name.
// `same` = Map(duplicate id -> the id it is the same as); items marked as the same material count as one.
export const sameMap = (rows) => new Map((rows || []).map((x) => [x.rm_id, x.canonical_id]));
export const visibleRms = (rms, same) => rms.filter((r) => !same.has(r.id));
const uniq = (arr) => [...new Set(arr)];
export function autoLink(ingredient, rms, aliases = [], same = new Map()) {
  const k = rmKey(ingredient); if (!k) return { rm_id: null };
  const c = (id) => same.get(id) || id;
  const al = aliases.find((a) => a.key === k);
  if (al && rms.some((r) => r.id === al.rm_id)) return { rm_id: c(al.rm_id), how: "remembered" };
  const byName = uniq(rms.filter((r) => rmKey(r.name) === k).map((r) => c(r.id))); if (byName.length === 1) return { rm_id: byName[0], how: "same name" };
  if (byName.length > 1) return { rm_id: null };
  const byInci = uniq(rms.filter((r) => rmKey(r.inci) === k).map((r) => c(r.id))); if (byInci.length === 1) return { rm_id: byInci[0], how: "same INCI name" };
  return { rm_id: null };
}
// Items whose names differ only in capitals, spaces or punctuation and that are not yet marked as the same material.
export function dupGroups(rms, same = new Map()) {
  const by = new Map(); for (const r of rms) { const k = rmKey(r.name); if (!k) continue; (by.get(k) || by.set(k, []).get(k)).push(r); }
  return [...by.values()].filter((g) => uniq(g.map((r) => same.get(r.id) || r.id)).length > 1);
}
// Items an owner must look at before adding a new raw material: same name ignoring punctuation, or close names.
export const similarTo = (name, rms, same = new Map()) => {
  const k = rmKey(name); const exact = rms.filter((r) => rmKey(r.name) === k);
  return { exact, close: suggest(name, visibleRms(rms, same)).filter((r) => !exact.includes(r)) };
};
// Close names to show as suggestions (never linked without a click).
export function suggest(ingredient, rms, n = 4) {
  const w = words(ingredient); if (!w.size) return [];
  return rms.map((r) => { const rw = new Set([...words(r.name), ...words(r.inci)]); let hit = 0; w.forEach((x) => { if (rw.has(x)) hit++; });
    const k = rmKey(ingredient), rk = rmKey(r.name); const sub = k.length > 3 && (rk.includes(k) || k.includes(rk)) ? 1 : 0;
    return { r, s: hit / Math.max(w.size, 1) + sub }; }).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.r);
}
export const rmLabel = (r) => `${r.id} · ${r.name}`;
