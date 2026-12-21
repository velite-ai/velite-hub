// Linking a formula's ingredient names to the raw materials of the BOM app. Pure logic (no supabase).
export const rmKey = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const words = (s) => new Set(String(s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

// rms: [{id,name,inci}], aliases: [{key,rm_id}]. Returns {rm_id, how} when it is certain, else {rm_id:null}.
// Certain = remembered earlier choice, or exactly one raw material with the same name (spacing / case / punctuation ignored), or exactly one with the same INCI name.
export function autoLink(ingredient, rms, aliases = []) {
  const k = rmKey(ingredient); if (!k) return { rm_id: null };
  const al = aliases.find((a) => a.key === k);
  if (al && rms.some((r) => r.id === al.rm_id)) return { rm_id: al.rm_id, how: "remembered" };
  const byName = rms.filter((r) => rmKey(r.name) === k); if (byName.length === 1) return { rm_id: byName[0].id, how: "same name" };
  if (byName.length > 1) return { rm_id: null };
  const byInci = rms.filter((r) => rmKey(r.inci) === k); if (byInci.length === 1) return { rm_id: byInci[0].id, how: "same INCI name" };
  return { rm_id: null };
}
// Close names to show as suggestions (never linked without a click).
export function suggest(ingredient, rms, n = 4) {
  const w = words(ingredient); if (!w.size) return [];
  return rms.map((r) => { const rw = new Set([...words(r.name), ...words(r.inci)]); let hit = 0; w.forEach((x) => { if (rw.has(x)) hit++; });
    const k = rmKey(ingredient), rk = rmKey(r.name); const sub = k.length > 3 && (rk.includes(k) || k.includes(rk)) ? 1 : 0;
    return { r, s: hit / Math.max(w.size, 1) + sub }; }).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.r);
}
export const rmLabel = (r) => `${r.id} · ${r.name}`;
