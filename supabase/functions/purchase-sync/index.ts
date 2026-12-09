// Copies the packing material names from the Purchase app into Hub's packing material master (printed / unprinted tagged).
// The key lives only in Supabase secrets (PURCHASE_EXPORT_KEY here, PACKING_EXPORT_KEY in the Purchase project); never in the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });

// --- same rules as src/lib/packingRules.js ---
const PRINTED = ["carton", "label", "tube", "insert", "hologram", "sticker", "box", "leaflet", "sleeve"];
const ORDER = ["bottle", "jar", "cap", "pump", "dropper", "plug", "tray", "tube", "carton", "label", "insert", "hologram", "sticker", "box", "leaflet", "sleeve", "brush", "tape"];
const cleanName = (s: unknown) => String(s || "").replace(/\s+/g, " ").trim();
const has = (name: string, w: string) => (w === "box" ? /(^|[^A-Z])BOX\b|_BOX\b/i.test(name) : new RegExp(`\\b${w}s?\\b`, "i").test(name));
function classify(name: unknown, itemType: string) {
  const n = cleanName(name);
  if (!n || /^formula\b/i.test(n)) return null;
  const first = n.split(/[\s_-]+/)[0].toLowerCase().replace(/[^a-z]/g, "");
  let type: string | null = ORDER.find((w) => first === w || first === w + "s") || null;
  if (!type && /^[A-Za-z]_BOX/i.test(n)) type = "box";
  if (!type && /^product\s+(tray|insert)/i.test(n)) type = /^product\s+tray/i.test(n) ? "tray" : "insert";
  if (!type && itemType !== "Others") type = ORDER.find((w) => has(n, w)) || null;
  if (!type) return null;
  return { type: type[0].toUpperCase() + type.slice(1), kind: PRINTED.includes(type) ? "Printed" : "Unprinted" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("PURCHASE_EXPORT_KEY"), src = Deno.env.get("PURCHASE_EXPORT_URL") || "https://vcwrjwjudaaqionetnez.supabase.co/functions/v1/packing-export";
    if (!key) return reply(500, { error: "PURCHASE_EXPORT_KEY is not set in Supabase (Edge Functions → Secrets)." });

    const auth = req.headers.get("Authorization") || "";
    const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const ok = await asUser.rpc("hub_can_tpo");
    if (ok.error || ok.data !== true) return reply(403, { error: "No access to Third-Party Orders." });

    const r = await fetch(src, { headers: { "x-export-key": key } });
    if (r.status === 401) return reply(502, { error: "The Purchase app refused the key. PURCHASE_EXPORT_KEY here must equal PACKING_EXPORT_KEY there." });
    if (!r.ok) return reply(502, { error: `The Purchase app answered ${r.status}.` });
    const d = await r.json();
    if (!Array.isArray(d.items)) return reply(502, { error: "The Purchase app sent something that is not a list." });

    const now = new Date().toISOString(), seen = new Map<string, any>(); let skipped = 0;
    for (const it of d.items) {
      const c = classify(it.name, it.item_type);
      if (!c) { skipped++; continue; }
      const k = cleanName(it.name).toUpperCase();
      // the same item is listed once per company: add the stock of all of them
      if (!seen.has(k)) seen.set(k, { purchase_key: k, material_name: cleanName(it.name), material_type: c.type, print_kind: c.kind, unit: it.unit || "Pcs", stock_qty: 0, source: "purchase", is_active: true, synced_at: now });
      seen.get(k).stock_qty += Number(it.stock || 0);
    }
    const rows = [...seen.values()];
    if (rows.length < 100) return reply(502, { error: `Only ${rows.length} packing items came through; nothing was changed.` });

    const db = createClient(url, svc);
    const before = (await db.from("tpo_packing_materials").select("id", { count: "exact", head: true }).eq("source", "purchase")).count || 0;
    for (let i = 0; i < rows.length; i += 200) {
      const w = await db.from("tpo_packing_materials").upsert(rows.slice(i, i + 200), { onConflict: "purchase_key" });
      if (w.error) return reply(500, { error: w.error.message });
    }
    // items that disappeared from the Purchase app are switched off (not deleted)
    const off = await db.from("tpo_packing_materials").update({ is_active: false, synced_at: now }).eq("source", "purchase").lt("synced_at", now).eq("is_active", true).select("id");
    return reply(200, { ok: true, items: rows.length, added: Math.max(0, rows.length - before), switched_off: off.data?.length || 0, left_out: skipped, in_stock: rows.filter((x) => x.stock_qty > 0).length, printed: rows.filter((x) => x.print_kind === "Printed").length, unin_stock: rows.filter((x) => x.stock_qty > 0).length, printed: rows.filter((x) => x.print_kind === "Unprinted").length });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message || e) });
  }
});
