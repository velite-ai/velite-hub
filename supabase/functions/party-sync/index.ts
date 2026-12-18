// Copies the franchisee partners from the console (partners.velite.in) into Hub's fr_partners for the Party master.
// Read-only on the console side. Same key as dispatch-sync: CONSOLE_HUB_KEY here = VELITE_HUB_KEY on the console server.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const s = (v: unknown) => { const t = String(v ?? "").trim(); return t || null; };
const n = (v: unknown) => { if (v === null || v === undefined || v === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("CONSOLE_HUB_KEY"), base = (Deno.env.get("CONSOLE_URL") || "https://partners.velite.in").replace(/\/+$/, "");
    if (!key) return reply(500, { error: "CONSOLE_HUB_KEY is not set in Supabase (Edge Functions → Secrets)." });

    const auth = req.headers.get("Authorization") || "";
    const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const ok = await asUser.rpc("hub_can_party");
    if (ok.error || ok.data !== true) return reply(403, { error: "No access to the Party master." });

    const r = await fetch(`${base}/v1/integrations/hub-partners`, { headers: { "x-velite-key": key } });
    if (r.status === 404) return reply(502, { error: "The console did not accept the key, or the partner feed is not live there yet." });
    if (!r.ok) return reply(502, { error: `The console answered ${r.status}.` });
    const d = await r.json();
    if (!Array.isArray(d.partners)) return reply(502, { error: "The console sent something that is not a list." });

    const now = new Date().toISOString();
    const rows = d.partners.filter((p: any) => s(p.code) && s(p.name)).map((p: any) => ({
      code: String(p.code).trim(), console_id: s(p.id), name: s(p.name), owner_name: s(p.owner_name), phone: s(p.phone), gstin: s(p.gstin), city: s(p.city), state: s(p.state), country: s(p.country),
      kind: s(p.kind), tier: s(p.tier), special_discount_pct: n(p.special_discount_pct), credit_limit: n(p.credit_limit), credit_days: n(p.credit_days),
      territory_state: s(p.territory_state), divisions: Array.isArray(p.divisions) ? p.divisions.map((x: unknown) => String(x)) : null, is_active: p.is_active !== false, since: s(p.since)?.slice(0, 10) ?? null, synced_at: now,
    }));
    const admin = createClient(url, svc);
    for (let i = 0; i < rows.length; i += 300) {
      const up = await admin.from("fr_partners").upsert(rows.slice(i, i + 300), { onConflict: "code" });
      if (up.error) return reply(500, { error: up.error.message });
    }
    return reply(200, { ok: true, partners: rows.length, asOf: d.asOf || now });
  } catch (e) { return reply(500, { error: String((e as Error)?.message || e) }); }
});
