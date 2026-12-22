// Copies franchisee orders from the console (partners.velite.in) into Hub's fr_orders for the Dispatch board.
// Read-only on the console side. The key lives only in Supabase secrets (CONSOLE_HUB_KEY here = VELITE_HUB_KEY on the console server); never in the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const s = (v: unknown) => { const t = String(v ?? "").trim(); return t || null; };
const amt = (v: unknown) => { const x = Number(v); return v != null && Number.isFinite(x) && x > 0 ? x : null; };
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : null; };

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
    const ok = await asUser.rpc("hub_can_tpo");
    if (ok.error || ok.data !== true) return reply(403, { error: "No access to Dispatch." });

    const r = await fetch(`${base}/v1/integrations/hub-orders?days=90`, { headers: { "x-velite-key": key } });
    if (r.status === 404) return reply(502, { error: "The console did not accept the key (or the Hub feed is not switched on there). CONSOLE_HUB_KEY here must equal VELITE_HUB_KEY there." });
    if (!r.ok) return reply(502, { error: `The console answered ${r.status}.` });
    const d = await r.json();
    if (!Array.isArray(d.orders)) return reply(502, { error: "The console sent something that is not a list." });

    const now = new Date().toISOString();
    const rows = d.orders.filter((o: any) => s(o.id)).map((o: any) => ({
      id: String(o.id), party_code: s(o.party_code), party_name: s(o.party_name), city: s(o.city), state: s(o.state), placed_on: s(o.placed_on), status: s(o.status), channel: s(o.channel),
      total_pieces: n(o.total_pieces), net_payable: n(o.net_payable), payment_amount: n(o.payment_amount), proforma_no: s(o.proforma_no), invoice_no: s(o.invoice_no), proforma_amount: amt(o.proforma_amount), invoice_amount: amt(o.invoice_amount), builty_no: s(o.builty_no),
      transporter: s(o.transporter), cases: n(o.cases), dispatched_at: s(o.dispatched_at),
      builty_date: s(o.builty_date), vehicle_no: s(o.vehicle_no), eway_no: s(o.eway_no), synced_at: now,
    }));
    const admin = createClient(url, svc);
    for (let i = 0; i < rows.length; i += 500) {
      const up = await admin.from("fr_orders").upsert(rows.slice(i, i + 500), { onConflict: "id" });
      if (up.error) return reply(500, { error: up.error.message });
    }

    // the carriers the console has used: one row per name (case and spacing ignored), the commonest spelling kept
    let carriers = 0;
    try {
      const tr = await fetch(`${base}/v1/integrations/hub-transporters`, { headers: { "x-velite-key": key } });
      if (tr.ok) {
        const td = await tr.json(); const by = new Map<string, any>();
        for (const t of Array.isArray(td.transporters) ? td.transporters : []) {
          const name = s(t.name); if (!name) continue;
          const k = name.toLowerCase().replace(/\s+/g, " "); const cur = by.get(k);
          const cnt = Number(t.orders) || 0, last = s(t.last_used);
          if (!cur) by.set(k, { name: name.replace(/\s+/g, " "), orders: cnt, last_used: last, best: cnt });
          else { cur.orders += cnt; if (last && (!cur.last_used || last > cur.last_used)) cur.last_used = last; if (cnt > cur.best) { cur.best = cnt; cur.name = name.replace(/\s+/g, " "); } }
        }
        const list = [...by.values()].map((t) => ({ name: t.name, source: "console", orders: t.orders, last_used: t.last_used }));
        for (let i = 0; i < list.length; i += 500) {
          const up = await admin.from("dispatch_transporters").upsert(list.slice(i, i + 500), { onConflict: "name_key" });
          if (up.error) throw new Error(up.error.message);
        }
        carriers = list.length;
      }
    } catch (_) { /* the carrier list is a convenience: orders are already saved */ }

    // bills on the board that the console has dispatched: copy transporter, LR, vehicle, e-way bill
    const ap = await admin.rpc("dispatch_apply_console");
    if (ap.error) return reply(500, { error: ap.error.message });
    return reply(200, { ok: true, orders: rows.length, transporters: carriers, dispatched: ap.data?.dispatched ?? 0, updated: ap.data?.updated ?? 0, asOf: d.asOf || now });
  } catch (e) { return reply(500, { error: String((e as Error)?.message || e) }); }
});
