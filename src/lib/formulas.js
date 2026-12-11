import { useMemo } from "react";
import { useData, useTable } from "./data";

// Formulas (ingredient lists and kg) are kept apart from the rest of the BOM copy: bom_formula_ingredients can only be read by people listed in formula_access.
// Packing, batch size and names stay in bom_formulas for everyone with Third-Party access, so packing checks keep working.
// Until the database has the formula_access table (before the migration is applied) everything works as before ("legacy").
export function useFormulas() {
  const { me } = useData();
  const base = useTable("bom_formulas", { order: "code", ascending: true });
  const acc = useTable("formula_access", { order: "created_at", ascending: true });
  const legacy = /schema cache|does not exist/i.test(acc.error || "");
  const can = legacy || acc.rows.some((r) => r.user_id === me.id);
  const ing = useTable("bom_formula_ingredients", { enabled: can && !legacy, order: "code", ascending: true });
  const rows = useMemo(() => {
    if (legacy || !can) return base.rows.map((f) => ({ ...f, ingredients: legacy ? f.ingredients : [] }));
    const m = new Map(ing.rows.map((x) => [x.code, x.ingredients]));
    return base.rows.map((f) => ({ ...f, ingredients: m.get(f.code) ?? [] }));
  }, [base.rows, ing.rows, can, legacy]);
  const loading = base.loading || acc.loading || (can && !legacy && ing.loading);
  const reload = () => { base.reload(); acc.reload(); if (can && !legacy) ing.reload(); };
  return { rows, loading, reload, error: base.error, can, legacy, access: acc };
}
