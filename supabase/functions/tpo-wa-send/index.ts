// Velite Hub, Third-Party Orders: sends the dispatch details of an order to the party on WhatsApp.
// The Hub does not hold the Meta token: it asks the CRM (crm.velite.in), which owns the shared blue-tick number, with the shared key
// VELITE_ROUTER_KEY. Only the approved template third_party_order_dispatched is sent. Only a signed-in person with Third-Party Orders access may call this.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const TEMPLATE = "third_party_order_dispatched";
const TEXT = "Hello {{1}}, your order has been dispatched.\n\nProduct: {{2}}\nInvoice no.: {{3}}\nQuantity: {{4}} pcs\nDispatch date: {{5}}\nTransporter: {{6}}\nLR / tracking no.: {{7}}\n\nPlease reply to this message if you need any help. Thank you, Velite.";

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const reply = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const niceDate = (iso: string) => { const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`; };
const clean = (s: unknown) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim();

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const key = Deno.env.get("VELITE_ROUTER_KEY") ?? "";
  const crm = (Deno.env.get("CRM_URL") || "https://crm.velite.in").replace(/\/$/, "");

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(req, 401, { error: "Please sign in again" });
  const { data: can } = await asCaller.rpc("hub_can_tpo");
  if (can !== true) return reply(req, 403, { error: "Only people with Third-Party Orders access can send WhatsApp messages" });
  if (!key) return reply(req, 500, { error: "The shared key is not set up on the Hub." });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("hub_profiles").select("id, full_name").eq("id", who.user.id).maybeSingle();

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const orderId = String(b.order_id ?? "");
  const { data: o } = await admin.from("tpo_orders").select("id, deleted_at, party_id, company_name, brand_name, pack_size, invoice_no, dispatched_qty, dispatch_date, transporter, lr_no").eq("id", orderId).maybeSingle();
  if (!o || o.deleted_at) return reply(req, 404, { error: "That order was not found." });
  if (!o.dispatch_date || !clean(o.invoice_no) || !(Number(o.dispatched_qty) > 0)) return reply(req, 400, { error: "Save the dispatch date, invoice number and dispatched quantity on the order first." });
  const to = String(b.to ?? "").replace(/\D/g, "").slice(-10);
  if (to.length !== 10) return reply(req, 400, { error: "Enter a 10 digit mobile number." });
  if (b.force !== true) {
    const { data: prev } = await admin.from("tpo_wa_messages").select("id").eq("order_id", orderId).eq("direction", "out").limit(1);
    if (prev?.length) return reply(req, 409, { error: "A WhatsApp message was already sent for this order. Confirm to send it again.", already: true });
  }

  const params = [clean(o.company_name) || "Sir / Madam", [clean(o.brand_name), clean(o.pack_size)].filter(Boolean).join(" ") || "-", clean(o.invoice_no),
    String(Number(o.dispatched_qty)), niceDate(String(o.dispatch_date)), clean(o.transporter) || "-", clean(o.lr_no) || "-"];
  const shown = TEXT.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? "");

  let status = "sent", error: string | null = null, waId: string | null = null;
  try {
    const r = await fetch(`${crm}/api/hub/send-template`, {
      method: "POST", headers: { "x-velite-key": key, "Content-Type": "application/json" }, signal: AbortSignal.timeout(25000),
      body: JSON.stringify({ to, template: TEMPLATE, params, sentBy: me?.full_name ?? "Hub" }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.ok) waId = j.messageId ? String(j.messageId) : null;
    else { status = "failed"; error = String(j?.error ?? (r.status === 404 ? "The CRM has not been updated for this yet." : `The CRM answered ${r.status}`)).slice(0, 400); }
  } catch (e) { status = "failed"; error = `Could not reach the CRM: ${String((e as Error)?.message ?? e)}`.slice(0, 400); }

  if (status === "sent") {
    await admin.from("tpo_wa_messages").insert({ party_id: o.party_id, order_id: orderId, phone: to, direction: "out", msg_type: "template", body: shown, wa_message_id: waId, status: "sent", sent_by_name: me?.full_name ?? null });
  }
  console.log("tpo-wa-send:", status, "order", orderId, error ?? "");
  if (status !== "sent") return reply(req, 502, { error: `The WhatsApp message was not sent: ${error}` });
  return reply(req, 200, { ok: true });
});
