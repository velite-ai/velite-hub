// NPD formula checks: "is this formula ready for a trial?" Pure functions, no database access.
// Every check has a level: bad (stops the trial), warn (look at it), ok (fine), info (good to know).
import { r2, usageWarning } from "./npd.js";
export const ikey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// Ingredient groups found by name when the ingredient list carries no tags (only 39 of 378 ingredients are tagged today).
const WORDS = {
  Preservative: ["preservative", "phenoxyethanol", "paraben", "benzoate", "sorbate", "ethylhexylglycerin", "benzyl alcohol", "dehydroacetic", "chlorphenesin", "isothiazolinone", "caprylyl glycol", "sodium benzoate", "salicylic acid", "hydroxyacetophenone", "formaldehyde", "imidazolidinyl", "dmdm"],
  Emulsifier: ["emulsifier", "polysorbate", "ceteareth", "glucoside", "glyceryl stearate", "peg-100", "lecithin", "sorbitan", "polyglyceryl", "olivate", "steareth", "emulsifying wax", "sucrose"],
  "Co-emulsifier": ["co-emulsifier", "cetyl alcohol", "stearyl alcohol", "cetearyl alcohol", "glyceryl stearate", "behenyl alcohol"],
  Humectant: ["humectant", "glycerin", "propanediol", "butylene glycol", "propylene glycol", "sorbitol", "sodium pca", "hyaluron", "urea", "panthenol", "pentylene glycol"],
  Thickener: ["thickener", "thickner", "carbomer", "xanthan", "hydroxyethylcellulose", "hydroxypropylcellulose", "acrylates", "gum", "cellulose", "sclerotium", "polyacrylate", "aristoflex", "carrageenan"],
  Antioxidant: ["antioxidant", "tocopherol", "vitamin e", "bht", "ascorb"],
  Solvent: ["solvent", "aqua", "water", "ethanol", "alcohol denat"],
};
const GROUP_ALIASES = { "co-emulsifier": "Co-emulsifier", coemulsifier: "Co-emulsifier", thickner: "Thickener", surfactant: "Surfactant", "uv filter": "UV filter" };
export const hasGroup = (line, ing, tagNames, group) => {
  const g = GROUP_ALIASES[String(group).toLowerCase()] || group;
  if (ing && (ing.tags || []).some((t) => (tagNames[t] || "").toLowerCase() === String(g).toLowerCase())) return "tag";
  const text = `${line.role_note || ""} ${line.ingredient_name || ""} ${line.trade_name || ""} ${ing?.inci_name || ""} ${ing?.main_type || ""}`.toLowerCase();
  const words = WORDS[g]; return words && words.some((w) => text.includes(w)) ? "name" : null;
};

export const AVAIL = { commercially_available: ["Commercially available", "ok"], sample_available: ["Sample only (not commercial)", "warn"], proposed: ["Proposed (not yet available)", "warn"] };

// Which template to check against: the one saved for the project, else a guess from the category / product name.
export function guessTemplate(templates, project) {
  const text = `${project?.product_name || ""} ${project?.brand_name || ""}`.toLowerCase(); const by = (n) => templates.find((t) => String(t.template_name).toLowerCase().includes(n));
  return (/serum|ampoule/.test(text) && by("serum")) || (/shampoo|conditioner/.test(text) && by("shampoo")) || (/lip/.test(text) && by("lip")) || (/gel/.test(text) && by("gel")) || (/cream|lotion|moistur/.test(text) && by("cream")) || templates.find((t) => t.product_category === project?.product_category) || null;
}

// lines: [{ ingredient_id, ingredient_name, trade_name, phase, percentage, role_note }]; ingredients: master list
export function formulaChecks({ lines, ingredients, template, tagNames = {}, prevLines = null, formula = {}, versionNo = 1 }) {
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const L = lines.filter((l) => String(l.ingredient_name || "").trim()).map((l) => ({ ...l, pct: Number(l.percentage) || 0, ing: l.ingredient_id ? byId.get(l.ingredient_id) : null }));
  const items = []; const add = (key, level, title, detail, extra = {}) => items.push({ key, level, title, detail, ...extra });
  const total = r2(L.reduce((s, l) => s + l.pct, 0));
  if (!L.length) add("empty", "bad", "No ingredients yet", "Add the ingredients, or import them from Excel.");
  else {
    const d = r2(total - 100);
    if (d === 0) add("total", "ok", "Total is 100%", `${L.length} ingredients`);
    else add("total", "bad", `Total is ${total.toFixed(2)}%, should be 100%`, d > 0 ? `${d.toFixed(2)}% too much: reduce a line or the water.` : `${(-d).toFixed(2)}% short: add it to the water or filler (use "Balance with…").`, { gap: r2(100 - total) });
  }
  const zero = L.filter((l) => !(l.pct > 0)); if (zero.length) add("zero", "bad", `${zero.length} line${zero.length > 1 ? "s" : ""} without a percentage`, zero.map((l) => l.ingredient_name).join(", "));
  const nophase = L.filter((l) => !String(l.phase || "").trim()); if (nophase.length) add("phase", "warn", `${nophase.length} line${nophase.length > 1 ? "s" : ""} without a phase`, nophase.map((l) => l.ingredient_name).join(", "));
  const dup = {}; L.forEach((l) => { const k = l.ingredient_id || ikey(l.ingredient_name); (dup[k] ||= []).push(l); });
  const dups = Object.values(dup).filter((a) => a.length > 1); if (dups.length) add("dup", "warn", `${dups.length} ingredient${dups.length > 1 ? "s" : ""} used on more than one line`, dups.map((a) => `${a[0].ingredient_name} (${a.map((x) => `${x.phase || "?"}: ${x.pct}%`).join(", ")})`).join("; "));
  const unl = L.filter((l) => !l.ing); if (unl.length) add("unlinked", "warn", `${unl.length} ingredient${unl.length > 1 ? "s" : ""} not in the Ingredients list`, `${unl.map((l) => l.ingredient_name).join(", ")}: no price, availability or usage range is known for these.`, { unlinked: unl.map((l) => l.ingredient_name) });
  // availability
  const av = {}; L.filter((l) => l.ing).forEach((l) => { const a = l.ing.availability_status || "unknown"; (av[a] ||= []).push(l.ingredient_name); });
  const notComm = Object.entries(av).filter(([k]) => k !== "commercially_available");
  if (L.length && !notComm.length && L.some((l) => l.ing)) add("avail", "ok", "All ingredients are commercially available", "");
  notComm.forEach(([k, names]) => add(`avail_${k}`, k === "unknown" ? "info" : "warn", k === "unknown" ? `Availability not recorded: ${names.length}` : `${(AVAIL[k] || [k])[0]}: ${names.length}`, names.join(", ")));
  // usage range
  const uw = L.map((l) => usageWarning({ percentage: l.pct, ingredient_name: l.ingredient_name }, l.ing)).filter(Boolean);
  if (uw.length) add("usage", "warn", `${uw.length} ingredient${uw.length > 1 ? "s" : ""} outside the usual use level`, uw.join("; ")); else if (L.some((l) => l.ing && (l.ing.usage_min != null || l.ing.usage_max != null))) add("usage", "ok", "Use levels are within the usual ranges", "");
  // required groups from the template (tags first, then names)
  const groups = [];
  if (template) {
    (template.required_categories || []).forEach((c) => {
      const hits = L.filter((l) => hasGroup(l, l.ing, tagNames, c.tag_name)); const byTag = hits.some((l) => hasGroup(l, l.ing, tagNames, c.tag_name) === "tag");
      const req = c.requirement_type || "optional"; const found = hits.length > 0;
      groups.push({ name: c.tag_name, req, found, names: hits.map((l) => l.ingredient_name), byName: found && !byTag });
      if (found) add(`grp_${c.tag_name}`, "ok", `${c.tag_name} present`, `${hits.map((l) => l.ingredient_name).slice(0, 4).join(", ")}${byTag ? "" : " (found by name)"}`);
      else add(`grp_${c.tag_name}`, req === "mandatory" ? "bad" : req === "conditional" ? "warn" : "info", `${c.tag_name} missing${req === "mandatory" ? "" : ` (${req})`}`, c.warning_message || c.condition_note || `${template.template_name} usually has a ${String(c.tag_name).toLowerCase()}.`);
    });
  } else if (L.length) {
    const water = L.filter((l) => /^(aqua|water|purified water|dm water)/i.test(l.ingredient_name)).reduce((s, l) => s + l.pct, 0);
    if (water >= 20 && !L.some((l) => hasGroup(l, l.ing, tagNames, "Preservative"))) add("pres", "bad", "No preservative found in a water-based formula", "Add a preservative system, or choose a formula type above to check more.");
  }
  // cost
  const priced = L.filter((l) => l.ing && Number(l.ing.price_per_kg) > 0); const costKg = r2(priced.reduce((s, l) => s + (l.pct / 100) * Number(l.ing.price_per_kg), 0));
  const coveredPct = r2(priced.reduce((s, l) => s + l.pct, 0)); const noPrice = L.filter((l) => !(l.ing && Number(l.ing.price_per_kg) > 0));
  const drivers = priced.map((l) => ({ name: l.ingredient_name, cost: (l.pct / 100) * Number(l.ing.price_per_kg), pct: l.pct })).sort((a, b) => b.cost - a.cost).slice(0, 5).map((d) => ({ ...d, share: costKg > 0 ? Math.round((d.cost / costKg) * 100) : 0 }));
  if (L.length) { if (!noPrice.length) add("cost", "ok", "Every ingredient has a price", `Raw material cost about ${costKg.toFixed(2)} per kg`); else add("cost", "warn", `${noPrice.length} ingredient${noPrice.length > 1 ? "s" : ""} without a price`, `${noPrice.map((l) => l.ingredient_name).slice(0, 6).join(", ")}${noPrice.length > 6 ? "…" : ""}: the cost shown is only for the priced ${coveredPct}% of the formula.`, { noPrice: noPrice.map((l) => l.ingredient_name) }); }
  // chemist notes
  if (formula.ph_min == null && formula.ph_max == null) add("ph", "info", "Target pH not set", "Add it in the chemist notes below."); else add("ph", "ok", "Target pH set", `${formula.ph_min ?? "?"} to ${formula.ph_max ?? "?"}`);
  if (versionNo > 1 && !String(formula.reason_for_change || "").trim()) add("why", "warn", "Reason for this version not written", "Say what changed from the previous version.");
  // change since the previous version
  let diff = null;
  if (prevLines) {
    const key = (l) => l.ingredient_id || ikey(l.ingredient_name); const pm = new Map(); prevLines.forEach((l) => pm.set(key(l), (pm.get(key(l)) || 0) + (Number(l.percentage) || 0)));
    const cm = new Map(); L.forEach((l) => cm.set(key(l), (cm.get(key(l)) || 0) + l.pct));
    const nameOf = new Map(); [...prevLines, ...L].forEach((l) => nameOf.set(key(l), l.ingredient_name));
    diff = { added: [], removed: [], changed: [] };
    cm.forEach((v, k) => { if (!pm.has(k)) diff.added.push({ name: nameOf.get(k), to: r2(v) }); else if (r2(pm.get(k)) !== r2(v)) diff.changed.push({ name: nameOf.get(k), from: r2(pm.get(k)), to: r2(v) }); });
    pm.forEach((v, k) => { if (!cm.has(k)) diff.removed.push({ name: nameOf.get(k), from: r2(v) }); });
  }
  const bad = items.filter((i) => i.level === "bad").length, warn = items.filter((i) => i.level === "warn").length;
  const score = Math.max(0, 100 - bad * 20 - warn * 6);
  const verdict = !L.length ? { key: "empty", label: "Nothing to check yet" } : bad ? { key: "bad", label: `${bad} thing${bad > 1 ? "s" : ""} to fix before a trial` } : warn ? { key: "warn", label: `Ready for a trial, with ${warn} thing${warn > 1 ? "s" : ""} to look at` } : { key: "ok", label: "Ready for a trial" };
  const phases = {}; L.forEach((l) => { const k = String(l.phase || "?").trim() || "?"; phases[k] = r2((phases[k] || 0) + l.pct); });
  return { items, score, verdict, total, bad, warn, cost: { perKg: costKg, per100g: r2(costKg / 10), coveredPct, drivers }, diff, groups, phases };
}

// Trial: is it ready for a decision?
export function trialChecks({ trial, items, weighed = {}, params = [], evals = [] }) {
  const out = []; const add = (key, level, title, detail = "") => out.push({ key, level, title, detail });
  add("formula", trial.formula_id ? "ok" : "bad", trial.formula_id ? "Formula linked" : "No formula linked", trial.formula_id ? "" : "Edit the trial and choose the formula version.");
  add("size", Number(trial.batch_size) > 0 ? "ok" : "bad", Number(trial.batch_size) > 0 ? `Batch size ${trial.batch_size} ${trial.batch_size_unit || ""}` : "Batch size not set", Number(trial.batch_size) > 0 ? "" : "The batch sheet needs it.");
  if (items.length) { const done = items.filter((i) => weighed[i.id]?.w).length; add("weighed", done === items.length ? "ok" : done ? "warn" : "info", done === items.length ? "All ingredients weighed" : `${done} of ${items.length} weighed`, done === items.length ? "" : "Tick each line on the Batch Sheet as it is weighed."); }
  const given = new Set(evals.filter((e) => e.rating_value != null || String(e.text_value || "").trim() || e.numeric_value != null).map((e) => String(e.parameter_name).toLowerCase()));
  const mand = params.filter((p) => p.is_mandatory); const missing = mand.filter((p) => !given.has(String(p.parameter_name).toLowerCase()));
  if (mand.length) add("eval", missing.length ? "warn" : "ok", missing.length ? `${missing.length} of ${mand.length} required checks not entered` : "All required checks entered", missing.map((p) => p.parameter_name).join(", "));
  else add("eval", given.size ? "ok" : "info", given.size ? `${given.size} checks entered` : "No evaluation entered yet");
  const dec = trial.decision; add("decision", dec ? "ok" : "info", dec ? "Decision recorded" : "No decision yet", dec ? "" : "Choose one on the Decision tab when the evaluation is done.");
  const bad = out.filter((i) => i.level === "bad").length, warn = out.filter((i) => i.level === "warn").length;
  return { items: out, score: Math.max(0, 100 - bad * 25 - warn * 10), bad, warn };
}
