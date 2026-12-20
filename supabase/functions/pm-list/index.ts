// Lets the BOM app read the list of Purchase-app packing items (the Hub's copy) so a BOM packing item can be linked to one of them,
// and show live stock next to its own planning rate. Protected by the same key as the BOM export (Supabase secret BOM_EXPORT_KEY,
// sent as x-export-key). Stock is general Purchase-app data and fine to share; the actual purchase RATE is deliberately left out —
// tpo_packing_rates is restricted in the Hub itself to Quotes admins (hub_can_quotes_admin()), and this key has no such check, so
// exposing it here would hand every BOM Manager user data the Hub itself keeps to a narrower audience. Photos are left out too.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { timingSafeEqual } from "https://deno.land/std@0.224.0/crypto/timing_safe_equal.ts";

const H = { "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: H });

Deno.serve(async (req) => {
  const want = Deno.env.get("BOM_EXPORT_KEY") || "", got = req.headers.get("x-export-key") || "";
  if (!want) return reply(404, { error: "Not found" });
  const enc = new TextEncoder(), a = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(got))), b = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(want)));
  if (!got || !timingSafeEqual(a, b)) return reply(401, { error: "Not allowed" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const items: { purchase_key: string; name: string; print_kind: string | null; stock_qty: number; unit: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await db.from("tpo_packing_materials").select("purchase_key,material_name,print_kind,stock_qty,unit").not("purchase_key", "is", null).eq("is_active", true).order("material_name").range(from, from + 999);
    if (r.error) return reply(500, { error: r.error.message });
    for (const x of r.data) items.push({ purchase_key: x.purchase_key, name: x.material_name, print_kind: x.print_kind, stock_qty: Number(x.stock_qty) || 0, unit: x.unit });
    if (r.data.length < 1000) break;
  }
  return reply(200, { items });
});
