// Copies the BOM app's formulas, raw materials, packing items and approvals (and the selling price of each formula, in a separate table) into Hub's read-only copy.
// The BOM export key lives only in the Supabase secret BOM_EXPORT_KEY; it never reaches the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("BOM_EXPORT_KEY"), src = Deno.env.get("BOM_EXPORT_URL") || "https://bom.velite.in/api/export/bom";
    if (!key) return reply(500, { error: "BOM_EXPORT_KEY is not set in Supabase (Edge Functions → Secrets)." });

    // Either the schedule (header x-cron-key = the Hub's cron key, the same one the regulatory jobs use) or a signed-in person who can use Third-Party Orders / Quotes.
    const cronKey = req.headers.get("x-cron-key") || "";
    let viaCron = false, userId: string | null = null;
    if (cronKey) {
      const k = (await createClient(url, svc).from("hub_reg_config").select("value").eq("key", "cron_key").maybeSingle()).data?.value;
      if (!k || cronKey !== k) return reply(401, { error: "Bad schedule key." });
      viaCron = true;
    } else {
      const auth = req.headers.get("Authorization") || "";
      const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
      const who = await asUser.auth.getUser();
      if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
      const ok = await asUser.rpc("hub_can_tpo");
      const okq = ok.data === true ? ok : await asUser.rpc("hub_can_quotes");
      if (okq.error || okq.data !== true) return reply(403, { error: "No access to Third-Party Orders or Quotes." });
      userId = who.data.user.id;
    }

    const r = await fetch(src, { headers: { "x-export-key": key } });
    if (r.status === 401 || r.status === 404) return reply(502, { error: "The BOM app refused the key. Check BOM_EXPORT_KEY in Supabase matches the one in Coolify." });
    if (!r.ok) return reply(502, { error: `The BOM app answered ${r.status}.` });
    const d = await r.json();
    if (!Array.isArray(d.formulas) || !Array.isArray(d.raw_materials)) return reply(502, { error: "The BOM app sent something that is not an export." });

    const now = new Date().toISOString();
    const F = d.formulas.map((f: any) => ({ code: f.code, name: f.name, brand: f.brand || null, fill_ml: num(f.fill_ml), fill_unit: f.fill_unit || null, batch_kg: num(f.batch_kg) ?? 100, batch_pcs: num(f.batch_pcs), ingredients: f.ingredients || [], packing: f.packing || [], wastage_pct: num(f.wastage_pct), version: f.version ?? null, validated_at: f.validated_at || null, validated_by: f.validated_by || null, validated_version: f.validated_version ?? null, bom_updated_at: f.updated_at || null, synced_at: now }));
    const R = d.raw_materials.map((x: any) => ({ id: x.id, name: x.name, inci: x.inci || null, fn: x.fn || null, phase: x.phase || null, current_rate: num(x.current_rate), moq: num(x.moq), synced_at: now }));
    const P = (d.packing_materials || []).map((x: any) => ({ id: x.id, name: x.name, category: x.category || null, unit: x.unit || null, current_rate: num(x.current_rate), moq: num(x.moq), synced_at: now }));
    // packing items the BOM app has linked to a Purchase item (older exports have no such field)
    const LK = (d.packing_materials || []).filter((x: any) => x.purchase_key).map((x: any) => ({ bom_pm_id: x.id, purchase_key: String(x.purchase_key), status: "linked" }));
    const A = (d.approvals || []).map((x: any) => ({ approval_no: x.approval_no, entity: x.entity || null, cosmetic_name: x.cosmetic_name || null, product_name: x.product_name || null, category: x.category || null, formula_code: x.formula_code || null, synced_at: now }));

    // selling price + MRP: only when the BOM app sends them (an older export has none and must not wipe what is stored)
    const PRC = d.formulas.filter((f: any) => f.sell_price !== undefined).map((f: any) => ({ code: f.code, sell_price: num(f.sell_price), mrp: num(f.mrp), sell_price_date: f.sell_price_date ? String(f.sell_price_date).slice(0, 10) : null, synced_at: now }));

    // cost per piece in parts and category tags, only when the BOM app sends them (an older export has none and must not wipe what is stored)
    const CST = d.formulas.filter((f: any) => f.cost && typeof f.cost === "object").map((f: any) => ({ code: f.code, cats: f.cats || null, cost: f.cost, synced_at: now }));

    const db = createClient(url, svc);
    for (const [table, rows, onConflict] of [["bom_raw_materials", R, "id"], ["bom_packing_items", P, "id"], ["bom_formulas", F, "code"], ["bom_approvals", A, "approval_no"], ["bom_formula_prices", PRC, "code"], ["bom_formula_costs", CST, "code"]] as const) {
      for (let i = 0; i < rows.length; i += 200) {
        const w = await db.from(table).upsert(rows.slice(i, i + 200), { onConflict });
        if (w.error) return reply(500, { error: `${table}: ${w.error.message}` });
      }
    }
    // the BOM link wins where it is set; only items that exist in the Purchase copy are linked, and a link made in the Hub is never removed
    let linked = 0;
    if (LK.length) {
      const have = await db.from("tpo_packing_materials").select("purchase_key").in("purchase_key", LK.map((l: any) => l.purchase_key));
      const ok = new Set((have.data || []).map((x: any) => x.purchase_key));
      const rows = LK.filter((l: any) => ok.has(l.purchase_key));
      for (let i = 0; i < rows.length; i += 200) {
        const w = await db.from("bom_pm_link").upsert(rows.slice(i, i + 200), { onConflict: "bom_pm_id" });
        if (w.error) return reply(500, { error: `bom_pm_link: ${w.error.message}` });
      }
      linked = rows.length;
    }
    const name = userId ? (await db.from("hub_profiles").select("full_name").eq("id", userId).maybeSingle()).data?.full_name || null : null;
    if (viaCron) await db.from("bom_sync_log").delete().eq("by_name", "schedule").lt("synced_at", new Date(Date.now() - 3 * 86400000).toISOString()); // the 5-minute schedule keeps only 3 days of log
    await db.from("bom_sync_log").insert({ by_name: viaCron ? "schedule" : name ? `${name} (auto)` : "auto", exported_at: d.exported_at || null, formulas: F.length, raw_materials: R.length, packing_items: P.length, approvals: A.length });
    return reply(200, { ok: true, formulas: F.length, raw_materials: R.length, packing_items: P.length, approvals: A.length, prices: PRC.length, pm_linked: linked, linked: A.filter((x: any) => x.formula_code).length });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message || e) });
  }
});
