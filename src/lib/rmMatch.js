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
  if (al && rms.some((r) => r.id === al.rm_id && !isJunkRm(r))) return { rm_id: c(al.rm_id), how: "remembered" };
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
// Generic words that say little about which material it is.
const STOP = new Set(["extract", "powder", "oil", "liquid", "solution", "and", "of", "the", "pure", "gel"]);
const sig = (s) => [...words(s)].filter((w) => !STOP.has(w) && !/^\d+$/.test(w));
const bigrams = (k) => { const o = []; for (let i = 0; i < k.length - 1; i++) o.push(k.slice(i, i + 2)); return o; };
// Letter-by-letter similarity of two names (0 to 1): catches spelling slips and word order ("Xanthan Gum" / "Xanthane gum", "Licorice Extract" / "Extract licorice").
export function dice(a, b) {
  const x = bigrams(rmKey(a)), y = bigrams(rmKey(b)); if (!x.length || !y.length) return 0;
  const m = new Map(); y.forEach((g) => m.set(g, (m.get(g) || 0) + 1)); let hit = 0;
  x.forEach((g) => { if (m.get(g) > 0) { hit++; m.set(g, m.get(g) - 1); } });
  return (2 * hit) / (x.length + y.length);
}
// A BOM item whose name has fewer than two letters (like "4" or "18") is a stray entry: it is never suggested and is listed for checking in the BOM app.
export const isJunkRm = (r) => String(r?.name ?? "").replace(/[^A-Za-z]/g, "").length < 2;
export function suggest(ingredient, rms, n = 4) {
  const k = rmKey(ingredient); if (!k) return [];
  const w = sig(ingredient);
  return rms.filter((r) => !isJunkRm(r)).map((r) => {
    const rk = rmKey(r.name);
    let word = 0; if (w.length) { const rw = new Set([...sig(r.name), ...sig(r.inci)]); let hit = 0; w.forEach((x) => { if (rw.has(x)) hit++; }); word = hit / w.length; }
    const contain = k.length >= 4 && rk.length >= 4 && (rk.includes(k) || k.includes(rk)) ? 1 : 0;
    return { r, s: Math.max(word >= 0.5 ? 0.5 + word / 2 : 0, contain, dice(ingredient, r.name) >= 0.6 ? dice(ingredient, r.name) : 0) };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.r);
}
export const rmLabel = (r) => `${r.id} · ${r.name}`;
