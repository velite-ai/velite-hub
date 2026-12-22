// Product Master: is a product on the orders the same product as its BOM formula? The BOM formula code is the common code of a product.
import { approvalHint, confident, disagrees, keyOf, sizeOf, squash, suggest, tokens } from "./bomNeed.js";

const fill = (f) => Number(f?.fill_ml) || sizeOf(f?.name);
const bare = (name) => squash(String(name ?? "").replace(/\s*\d+(\.\d+)?\s*(ml|gm|g|kg|ltr|l|mg|pcs|tabs)\.?\s*$/i, ""));
const twin = (a, b) => a.code === b.code || (bare(a.name) === bare(b.name) && fill(a) === fill(b)); // the same product entered twice in the BOM

// The questions for the database (tpo_bom_prices): one per approval number used on the group's orders.
export const asksOf = (g) => (g.approvals.length ? g.approvals : [""]).map((a) => ({ brand_name: g.brand, pack_size: g.pack, retention_approval_number: a }));

// Another BOM product of the same size that starts with the order's own brand word and fits its name at least as well as the linked one
export function closer(g, cur, formulas) {
  const brand = tokens(g.brand)[0], all = suggest(g.brand, g.pack, formulas, formulas.length), now = all.find((x) => x.code === cur.code)?.score || 0;
  const x = all.find((s) => s.sizeOk && s.score >= now && s.code !== cur.code && tokens(s.name)[0] === brand && !twin(s, cur)); return x ? formulas.find((f) => f.code === x.code) : null;
}
// link = the tpo_product_formula row (or undefined); answers = the database answers for asksOf(g).
// state: done (a person confirmed it) · exact (name, approval number and pack all agree) · look (linked, but a person should look)
//        check (something disagrees) · none (not linked). offer = the formula code to propose, note = why, in plain words.
export function productState(g, link, answers, formulas, approvals) {
  const F = (code) => formulas.find((f) => f.code === code);
  const code = link?.formula_code || null, cur = code ? F(code) : null, hint = approvalHint(g, approvals, formulas);
  const hits = answers.filter((a) => a?.status === "ok").map((a) => F(a.code)).filter(Boolean), why = answers.find((a) => a && a.status !== "ok" && a.message)?.message || "";
  if (code && link.confirmed_formula === code) return { state: "done", cur, code, offer: null, note: cur ? "" : "This formula is no longer in the BOM." };
  const agreed = hits.length === answers.length && hits.length > 0 && hits.every((h) => twin(h, hits[0]));
  if (!code) {
    const sug = suggest(g.brand, g.pack, formulas), offer = agreed ? hits[0].code : hint?.code && hint.sizeOk ? hint.code : confident(sug) ? sug[0].code : null;
    return { state: agreed ? "exact" : "none", cur: null, code, offer, note: agreed ? "" : why };
  }
  const check = (note, offer = null) => ({ state: "check", cur, code, offer, note });
  if (!cur) return check("The linked formula is no longer in the BOM.", hits[0]?.code || null);
  const other = hits.find((h) => !twin(h, cur));
  if (other) return check(`By name, approval number and pack, the BOM product is ${other.name}.`, other.code);
  const size = sizeOf(g.pack) ?? sizeOf(g.brand);
  if (size != null && fill(cur) != null && Math.abs(size - fill(cur)) > 0.01) return check("The pack size is different.", hint?.sizeOk ? hint.code : null);
  if (disagrees(hint, code, formulas)) return check(`Approval ${hint.approvalNo} belongs to ${hint.name} in the BOM.`, hint.code);
  const near = agreed ? null : closer(g, cur, formulas); if (near) return check(`The BOM also has ${near.name}. Which one is it?`, near.code);
  return agreed ? { state: "exact", cur, code, offer: null, note: "" } : { state: "look", cur, code, offer: null, note: answers.some((x) => x?.status === "no_product") ? "The names are written differently." : why };
}
const ORDER = { check: 0, none: 1, look: 2, exact: 3, done: 4 };
export const byState = (a, b) => ORDER[a.st.state] - ORDER[b.st.state] || a.label.localeCompare(b.label);
export const linkRow = (g, code) => ({ product_key: g.key || keyOf(g.brand, g.pack), brand_name: g.brand, pack_size: g.pack, formula_code: code || null, confirmed_formula: code || null });
