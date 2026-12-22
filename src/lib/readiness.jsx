import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable } from "./data";
import { useFormulas } from "./formulas";
import { isPlanning } from "./tpOrders";
import { computeReadiness, withReserved } from "./tpReadiness";

// One shared readiness result for the whole Third-Party screen, plus the live stock refresh.
// The Purchase app's stock is copied into the Hub (purchase-sync, stock only) when the screen opens, every 5 minutes while it stays open, and on demand.
const Ctx = createContext(null);
export const useReadiness = () => useContext(Ctx);
const EVERY = 5 * 60 * 1000;

export function ReadinessProvider({ children }) {
  const { tpoOrders, tpoPacking, tpoPackingMaterials } = useData();
  const formulas = useFormulas();
  const maps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const links = useTable("bom_pm_link", { order: "bom_pm_id", ascending: true });
  const reserves = useTable("tpo_pm_reserve", { order: "created_at", ascending: true });
  const stages = useTable("tpo_order_stages", { order: "due_date", ascending: true });
  const pms = useTable("bom_packing_items", { order: "name", ascending: true });
  const rms = useTable("bom_raw_materials", { order: "name", ascending: true });
  const [live, setLive] = useState({ at: null, busy: false, error: "" });
  const busy = useRef(false); const reloadMats = useRef(tpoPackingMaterials.reload); reloadMats.current = tpoPackingMaterials.reload;

  const refresh = useCallback(async () => {
    if (busy.current) return; busy.current = true; setLive((x) => ({ ...x, busy: true }));
    try {
      const { data, error } = await supabase.functions.invoke("purchase-sync", { method: "POST", body: { stock_only: true } });
      if (error || !data?.ok) throw new Error(data?.error || "The Purchase app could not be reached.");
      await reloadMats.current(); setLive({ at: new Date().toISOString(), busy: false, error: "" });
    } catch (e) { setLive((x) => ({ ...x, busy: false, error: String(e?.message || e) })); }
    finally { busy.current = false; }
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, EVERY);
    return () => clearInterval(t);
  }, [refresh]);

  const open = useMemo(() => tpoOrders.rows.filter((o) => !o.deleted_at && isPlanning(o)), [tpoOrders.rows]);
  const mapByKey = useMemo(() => Object.fromEntries(maps.rows.filter((m) => m.formula_code).map((m) => [m.product_key, m.formula_code])), [maps.rows]);
  const ready = !formulas.loading && !maps.loading && !links.loading && !pms.loading && !tpoPackingMaterials.loading && !tpoPacking.loading && !reserves.loading;
  // every order's packing list, with the items that are reserved but missing from it
  const packing = useMemo(() => withReserved(tpoPacking.rows, reserves.rows, tpoPackingMaterials.rows, tpoOrders.rows), [tpoPacking.rows, reserves.rows, tpoPackingMaterials.rows, tpoOrders.rows]);
  const ctx = useMemo(() => ({ formulas: formulas.rows, map: mapByKey, packing, materials: tpoPackingMaterials.rows, reserves: reserves.rows, stages: stages.rows, rms: rms.rows }), [formulas.rows, mapByKey, packing, tpoPackingMaterials.rows, reserves.rows, stages.rows, rms.rows]);
  const result = useMemo(() => (ready ? computeReadiness(open, ctx) : new Map()), [ready, open, ctx]);
  // raw material needed by all open batches together (kg), per raw material
  const rawTotals = useMemo(() => { const t = new Map(); for (const r of result.values()) for (const x of r.raw) t.set(x.id, r3((t.get(x.id) || 0) + x.kg)); return t; }, [result]);
  const stockAsOf = useMemo(() => tpoPackingMaterials.rows.reduce((m, x) => (x.synced_at && x.synced_at > m ? x.synced_at : m), ""), [tpoPackingMaterials.rows]);
  const value = useMemo(() => ({ ctx, packing, openOrders: open, canFormulas: formulas.can, formulaAccess: formulas.access, formulas: formulas.rows, mapByKey, links: links.rows, pms: pms.rows, map: result, rawTotals, ready, live, refresh, stockAsOf, reloadReserves: reserves.reload, reserves: reserves.rows, reloadLinks: links.reload }), [formulas.rows, formulas.can, formulas.access, ctx, packing, open, mapByKey, links.rows, pms.rows, result, rawTotals, ready, live, refresh, stockAsOf, reserves.reload, reserves.rows, links.reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
const r3 = (x) => Math.round(x * 1000) / 1000;
