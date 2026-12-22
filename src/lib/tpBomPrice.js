// BOM sell price of an order's product: only when the product name, approval number and pack size all match one approved BOM formula (tpo_bom_prices in the database).
import { useEffect, useState } from "react";
import { supabase } from "../supabase";

const item = (o) => ({ product: o.brand_name || "", approval: o.retention_approval_number || "", pack: o.pack_size || "" });
// One answer per order, in the same order: { status, message, price, code, name }. An empty list when the lookup fails (nothing is filled then).
export async function bomPricesFor(orders) {
  if (!orders.length) return [];
  const { data, error } = await supabase.rpc("tpo_bom_prices", { p_items: orders.map(item) });
  if (error || !Array.isArray(data)) return [];
  return data.map((m) => ({ status: m.status, message: m.message || "", price: m.status === "ok" ? Number(m.formula.sell_price) : null, code: m.formula?.code || "", name: m.formula?.name || "" }));
}
// The same for the order being typed; asks again shortly after the typing stops.
export function useBomPrice(brand_name, retention_approval_number, pack_size) {
  const key = [brand_name, retention_approval_number, pack_size].map((x) => String(x || "").trim()).join("|");
  const [got, setGot] = useState({ key: "", m: null });
  useEffect(() => {
    let live = true; if (!String(brand_name || "").trim()) return undefined;
    const t = setTimeout(async () => { const [m] = await bomPricesFor([{ brand_name, retention_approval_number, pack_size }]); if (live) setGot({ key, m: m || { status: "error", message: "the BOM could not be read just now.", price: null, name: "" } }); }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got.key === key ? got.m : null;
}
