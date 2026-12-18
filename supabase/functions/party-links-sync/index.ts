// Copies the BOM app's clients and the CRM's clients and ledger parties into Hub's app_parties (read-only copies) so the team can link them to the Party master.
// Keys stay in Supabase secrets: BOM_EXPORT_KEY (BOM app) and VELITE_ROUTER_KEY (CRM). Nothing is written back to either app.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const s = (v: unknown) => { const t = String(v ?? "").trim(); return t || null; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const auth = req.headers.get("Authorization") || "";
    const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const ok = await asUser.rpc("hub_can_party");
    if (ok.error || ok.data !== true) return reply(403, { error: "No access to the Party master." });

    const admin = createClient(url, svc); const now = new Date().toISOString();
    const out: Record<string, unknown> = {}; const problems: string[] = [];

    async function store(app: string, rows: any[]) {
      for (let i = 0; i < rows.length; i += 500) { const up = await admin.from("app_parties").upsert(rows.slice(i, i + 500), { onConflict: "app,ref" }); if (up.error) throw new Error(up.error.message); }
      await admin.from("app_parties").delete().eq("app", app).lt("synced_at", now);   // records the app no longer has
    }

    // BOM app clients
    try {
      const bomKey = Deno.env.get("BOM_EXPORT_KEY"), bomUrl = Deno.env.get("BOM_CLIENTS_URL") || "https://bom.velite.in/api/export/clients";
      if (!bomKey) problems.push("BOM_EXPORT_KEY is not set in Supabase.");
      else {
        const r = await fetch(bomUrl, { headers: { "x-export-key": bomKey } });
        if (!r.ok) problems.push(`The BOM app answered ${r.status} (is the client feed deployed there?).`);
        else { const d = await r.json(); if (!Array.isArray(d.clients)) problems.push("The BOM app sent something that is not a list."); else {
          const rows = d.clients.filter((c: any) => c.id != null && s(c.party_name)).map((c: any) => ({ app: "bom_client", ref: String(c.id), name: s(c.party_name), gstin: s(c.gst_no)?.toUpperCase() ?? null, phone: s(c.contact_number), email: s(c.email), city: s(c.city), state: s(c.state), address: s(c.billing_address), contact: s(c.contact_name), status: s(c.status), synced_at: now }));
          await store("bom_client", rows); out.bom_clients = rows.length; } }
      }
    } catch (e) { problems.push("BOM: " + String((e as Error)?.message || e)); }

    // CRM clients and ledger parties
    try {
      const key = Deno.env.get("VELITE_ROUTER_KEY"), crm = (Deno.env.get("CRM_URL") || "https://crm.velite.in").replace(/\/$/, "");
      if (!key) problems.push("VELITE_ROUTER_KEY is not set in Supabase.");
      else {
        const r = await fetch(`${crm}/api/hub/party-list`, { headers: { "x-velite-key": key } });
        if (!r.ok) problems.push(`The CRM answered ${r.status} (is the party feed deployed there?).`);
        else { const d = await r.json();
          if (!Array.isArray(d.clients) || !Array.isArray(d.parties)) problems.push("The CRM sent something that is not a list."); else {
            const cl = d.clients.filter((c: any) => s(c.id) && s(c.companyName)).map((c: any) => ({ app: "crm_client", ref: String(c.id), name: s(c.companyName), gstin: null, phone: s(c.mobile), email: s(c.email), city: s(c.city), state: s(c.state), address: null, contact: s(c.contactPerson), status: s(c.relationshipStatus), synced_at: now }));
            const pa = d.parties.filter((c: any) => s(c.id) && s(c.name)).map((c: any) => ({ app: "crm_party", ref: String(c.id), name: s(c.name), gstin: s(c.gstin)?.toUpperCase() ?? null, phone: null, email: s(c.email), city: null, state: null, address: s(c.address), contact: null, status: null, synced_at: now }));
            await store("crm_client", cl); await store("crm_party", pa); out.crm_clients = cl.length; out.crm_parties = pa.length; } }
      }
    } catch (e) { problems.push("CRM: " + String((e as Error)?.message || e)); }

    return reply(200, { ok: problems.length === 0, ...out, problems });
  } catch (e) { return reply(500, { error: String((e as Error)?.message || e) }); }
});
