// Adds one raw material to the BOM app on behalf of an owner (Sanjiv, Sangeeta, Piyush) and puts it straight into the Hub's read-only copy.
// The BOM export key stays in the Supabase secret BOM_EXPORT_KEY; it never reaches the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("BOM_EXPORT_KEY"), src = Deno.env.get("BOM_EXPORT_URL") || "https://bom.velite.in/api/export/bom";
    if (!key) return reply(500, { error: "BOM_EXPORT_KEY is not set in Supabase (Edge Functions → Secrets)." });
    const asUser = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const own = await asUser.rpc("hub_is_owner");
    if (own.error || own.data !== true) return reply(403, { error: "Only Sanjiv, Sangeeta and Piyush can add a raw material to the BOM list." });
    const b = await req.json().catch(() => ({}));
    const db = createClient(url, svc);
    const name = (await db.from("hub_profiles").select("full_name").eq("id", who.data.user.id).maybeSingle()).data?.full_name || "Hub owner";
    const target = new URL(src).origin + "/api/export/rm-add";
    const r = await fetch(target, { method: "POST", headers: { "x-export-key": key, "content-type": "application/json" },
      body: JSON.stringify({ name: b.name, inci: b.inci, fn: b.fn, phase: b.phase, rate: b.rate, by: `${name} (Velite Hub)` }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 409) return reply(409, { error: d.error || "Already in the BOM list.", id: d.id, name: d.name });
    if (r.status === 401 || r.status === 404) return reply(502, { error: "The BOM app refused the key or does not have the add route yet. Check BOM_EXPORT_KEY and that the BOM app has been updated." });
    if (!r.ok) return reply(r.status === 422 ? 422 : 502, { error: d.error || `The BOM app answered ${r.status}.` });
    const w = await db.from("bom_raw_materials").upsert({ id: d.id, name: d.name, inci: d.inci || null, fn: d.fn || null, phase: d.phase || null, current_rate: d.current_rate ?? 0, moq: d.moq ?? 0, synced_at: new Date().toISOString() }, { onConflict: "id" });
    if (w.error) return reply(500, { error: `Added to the BOM app as ${d.id}, but the Hub copy failed: ${w.error.message}. It will appear at the next refresh.`, id: d.id });
    return reply(200, { ok: true, id: d.id, name: d.name, inci: d.inci || null, fn: d.fn || null });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message || e) });
  }
});
