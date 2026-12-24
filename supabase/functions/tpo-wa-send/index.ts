// Velite Hub, Third-Party Orders: sends the dispatch details of an order to the party on WhatsApp.
// The Hub does not hold the Meta token: it asks the CRM (crm.velite.in), which owns the shared blue-tick number, with the shared key
// VELITE_ROUTER_KEY. Only the approved templates third_party_order_dispatched (text) and third_party_dispatch_document (invoice / bilty as the header document) are sent,
// and {action:"reply", to, text}: a typed answer, only within 24 hours of the party's last message (WhatsApp's rule). Only a signed-in person with Third-Party Orders access may call this.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { partOf, productText } from "./partConsign.js";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const TEMPLATE = "third_party_order_dispatched";
const TEMPLATE_DOC = "third_party_dispatch_document";
const TEXT_DOC = "Hello {{1}}, your order has been dispatched.\n\nProduct: {{2}}\nInvoice no.: {{3}}\nDocument attached: {{4}}\nQuantity: {{5}} pcs\nDispatch date: {{6}}\nTransporter: {{7}}\nLR / tracking no.: {{8}}\n\nPlease reply to this message if you need any help. Thank you, Velite.";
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
  if (b.action === "reply") {
    const to = String(b.to ?? "").replace(/\D/g, "").slice(-10), text = String(b.text ?? "").trim();
    if (to.length !== 10) return reply(req, 400, { error: "Enter a 10 digit mobile number." });
    if (!text) return reply(req, 400, { error: "Please type your reply." });
    if (text.length > 4000) return reply(req, 400, { error: "The reply is too long (4000 letters at most)." });
    const { data: last, error: lastErr } = await admin.from("tpo_wa_messages").select("party_id, created_at").eq("phone", to).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (lastErr) return reply(req, 500, { error: "Could not read the conversation. Please try again." });
    if (!last || Date.now() - Date.parse(last.created_at) > 24 * 3600_000 - 5 * 60_000) return reply(req, 409, { error: "More than 24 hours have passed since the party's last message, so WhatsApp does not allow a typed reply now." });
    let id: string | null = null;
    try {
      const r = await fetch(`${crm}/api/hub/send-text`, { method: "POST", headers: { "x-velite-key": key, "Content-Type": "application/json" }, signal: AbortSignal.timeout(25000), body: JSON.stringify({ to, text, sentBy: me?.full_name ?? "Hub" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.ok) { console.log("tpo-wa-send: reply failed", r.status); return reply(req, 502, { error: `The reply was not sent: ${String(j?.error ?? (r.status === 404 ? "the CRM has not been updated for this yet." : `the CRM answered ${r.status}`)).slice(0, 400)}` }); }
      id = j.messageId ? String(j.messageId) : null;
    } catch (e) { console.log("tpo-wa-send: reply, no answer", String((e as Error)?.name)); return reply(req, 502, { error: "The CRM did not answer, so it is not certain that the reply went. Please check with the party before sending it again." }); }
    const { error: logErr } = await admin.from("tpo_wa_messages").insert({ party_id: last.party_id, phone: to, direction: "out", msg_type: "text", body: text, wa_message_id: id, status: "sent", sent_by_name: me?.full_name ?? null });
    if (logErr) console.error("tpo-wa-send: reply sent, not kept:", logErr.message);
    return reply(req, 200, { ok: true, ...(logErr ? { warning: "The reply was sent, but it could not be saved here. Do not send it again." } : {}) });
  }

  // One order, or a consignment (bill): one invoice and builty that may cover several orders of the party.
  const entryId = String(b.entry_id ?? "");
  const orderId = String(b.order_id ?? "");
  // deno-lint-ignore no-explicit-any
  let o: Record<string, any>; let logOrder: string | null = null; let logEntry: string | null = null;
  if (entryId) {
    const { data: en } = await admin.from("dispatch_entries").select("id, source, party_name, ref_no, dispatched_on, transporter, lr_no, units, product, invoice_path, bilty_path, tpo_order_id, tpo_party_id, cancelled_at").eq("id", entryId).maybeSingle();
    if (!en || en.cancelled_at) return reply(req, 404, { error: "That bill was not found." });
    if (en.source !== "tp") return reply(req, 400, { error: "Only third-party bills can be sent from here." });
    const { data: lines } = await admin.from("dispatch_entry_orders").select("order_id, units").eq("entry_id", entryId);
    const ids = (lines ?? []).map((l) => l.order_id); if (!ids.length && en.tpo_order_id) ids.push(en.tpo_order_id);
    // deno-lint-ignore no-explicit-any
    const { data: ords } = ids.length ? await admin.from("tpo_orders").select("id, party_id, brand_name, pack_size, qty, ordered_qty, order_status, batch_status").in("id", ids) : { data: [] as any[] };
    const byId = new Map((ords ?? []).map((x) => [x.id, x]));
    const nameOf = (x?: { brand_name: string | null; pack_size: string | null }) => [clean(x?.brand_name), clean(x?.pack_size)].filter(Boolean).join(" ");
    const items = (lines?.length ? lines.map((l) => ({ name: nameOf(byId.get(l.order_id)) || clean(en.product) || "Item", units: Number(l.units) || 0 })) : [{ name: nameOf(byId.get(en.tpo_order_id ?? "")) || clean(en.product) || "Item", units: Number(en.units) || 0 }]);
    const total = items.reduce((t, x) => t + x.units, 0);
    // only the quantity is stated per product; the same text as the screen's preview (src/lib/dispatchBill.js)
    // {part: true}: the sender left "part consignment" ticked, so each product that is a part of its order says so
    let parts: unknown[] = [];
    if (b.part === true && ids.length) {
      const { data: ol } = await admin.from("dispatch_entry_orders").select("entry_id, order_id, units").in("order_id", ids);
      const { data: direct } = await admin.from("dispatch_entries").select("id").in("tpo_order_id", ids);
      const eids = [...new Set([entryId, ...(ol ?? []).map((l) => l.entry_id), ...(direct ?? []).map((x) => x.id)])];
      const { data: ents, error: pe } = await admin.from("dispatch_entries").select("id, tpo_order_id, units, dispatched_on, cancelled_at, lr_no").in("id", eids);
      const { data: all, error: le } = await admin.from("dispatch_entry_orders").select("entry_id, order_id, units").in("entry_id", eids);
      if (pe || le) return reply(req, 500, { error: "Could not work out the part consignment. Please try again." });
      parts = (lines?.length ? lines.map((l) => l.order_id) : [en.tpo_order_id]).map((id) => partOf(byId.get(id), { ...en, id: entryId }, ents ?? [], all ?? []));
    }
    const product = productText(items, parts);
    o = { company_name: en.party_name, brand_name: product, pack_size: "", invoice_no: en.ref_no, dispatched_qty: total, dispatch_date: en.dispatched_on, transporter: en.transporter, lr_no: en.lr_no, invoice_path: en.invoice_path, bilty_path: en.bilty_path, party_id: en.tpo_party_id ?? (ords?.[0]?.party_id ?? null) };
    logEntry = en.id; logOrder = en.tpo_order_id ?? null;
    if (!o.dispatch_date || !clean(o.invoice_no) || !(total > 0)) return reply(req, 400, { error: "Mark the bill dispatched and save its invoice number and pieces first." });
  } else {
    const { data: o1 } = await admin.from("tpo_orders").select("id, deleted_at, party_id, company_name, brand_name, pack_size, invoice_no, dispatched_qty, dispatch_date, transporter, lr_no, invoice_path, bilty_path").eq("id", orderId).maybeSingle();
    if (!o1 || o1.deleted_at) return reply(req, 404, { error: "That order was not found." });
    if (!o1.dispatch_date || !clean(o1.invoice_no) || !(Number(o1.dispatched_qty) > 0)) return reply(req, 400, { error: "Save the dispatch date, invoice number and dispatched quantity on the order first." });
    o = o1; logOrder = o1.id;
  }
  const to = String(b.to ?? "").replace(/\D/g, "").slice(-10);
  if (to.length !== 10) return reply(req, 400, { error: "Enter a 10 digit mobile number." });
  if (b.force !== true) {
    const { data: prev } = await admin.from("tpo_wa_messages").select("id").eq(entryId ? "entry_id" : "order_id", entryId || orderId).eq("direction", "out").limit(1);
    if (prev?.length) return reply(req, 409, { error: "A WhatsApp message was already sent for this " + (entryId ? "bill" : "order") + ". Confirm to send it again.", already: true });
  }

  const params = [clean(o.company_name) || "Sir / Madam", [clean(o.brand_name), clean(o.pack_size)].filter(Boolean).join(" ") || "-", clean(o.invoice_no),
    String(Number(o.dispatched_qty)), niceDate(String(o.dispatch_date)), clean(o.transporter) || "-", clean(o.lr_no) || "-"];
  const send = async (template: string, p: string[], document?: { link: string; filename: string }) => {
    try {
      const r = await fetch(`${crm}/api/hub/send-template`, {
        method: "POST", headers: { "x-velite-key": key, "Content-Type": "application/json" }, signal: AbortSignal.timeout(25000),
        body: JSON.stringify({ to, template, params: p, sentBy: me?.full_name ?? "Hub", ...(document ? { document } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.ok) return { ok: true, id: j.messageId ? String(j.messageId) : null, error: null as string | null };
      return { ok: false, id: null, error: String(j?.error ?? (r.status === 404 ? "The CRM has not been updated for this yet." : `The CRM answered ${r.status}`)).slice(0, 400) };
    } catch (e) { return { ok: false, id: null, error: `Could not reach the CRM: ${String((e as Error)?.message ?? e)}`.slice(0, 400) }; }
  };
  const log = (text: string, id: string | null, docPath: string | null = null) => admin.from("tpo_wa_messages").insert({ party_id: o.party_id, order_id: logOrder, entry_id: logEntry, phone: to, direction: "out", msg_type: "template", body: text, wa_message_id: id, status: "sent", sent_by_name: me?.full_name ?? null, doc_path: docPath });

  // With an invoice file on the order: the invoice goes first, then the bilty (if there is one and it is not switched off), each as the header document of the approved template.
  if (o.invoice_path) {
    const docs: { label: string; path: string; filename: string }[] = [{ label: "Invoice", path: o.invoice_path, filename: `Invoice-${clean(o.invoice_no).replace(/[^A-Za-z0-9._-]+/g, "_")}.pdf` }];
    if (o.bilty_path && b.bilty !== false) docs.push({ label: "Bilty / LR copy", path: o.bilty_path, filename: `Bilty-${clean(o.lr_no || o.invoice_no).replace(/[^A-Za-z0-9._-]+/g, "_")}.${(String(o.bilty_path).split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf"}` });
    const done: string[] = [];
    for (const d of docs) {
      const { data: signed } = await admin.storage.from("tpo-proofs").createSignedUrl(d.path, 900);
      if (!signed?.signedUrl) return reply(req, 500, { error: `Could not read the ${d.label} file. Upload it again.${done.length ? ` (${done.join(", ")} was already sent.)` : ""}` });
      const p8 = [params[0], params[1], params[2], d.label, params[3], params[4], params[5], params[6]];
      const r = await send(TEMPLATE_DOC, p8, { link: signed.signedUrl, filename: d.filename });
      if (!r.ok) { console.log("tpo-wa-send: failed", d.label, entryId ? "bill" : "order", entryId || orderId, r.error); return reply(req, 502, { error: `The WhatsApp message with the ${d.label} was not sent: ${r.error}${done.length ? ` (${done.join(", ")} was already sent.)` : ""}` }); }
      await log(`📎 ${d.filename}\n\n` + TEXT_DOC.replace(/\{\{(\d+)\}\}/g, (_, n) => p8[Number(n) - 1] ?? ""), r.id, d.path);
      done.push(d.label);
    }
    console.log("tpo-wa-send: sent", done.join("+"), entryId ? "bill" : "order", entryId || orderId);
    return reply(req, 200, { ok: true, sent: done });
  }

  // No invoice file: the plain text template, as before.
  const r = await send(TEMPLATE, params);
  if (r.ok) await log(TEXT.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? ""), r.id);
  console.log("tpo-wa-send:", r.ok ? "sent" : "failed", entryId ? "bill" : "order", entryId || orderId, r.error ?? "");
  if (!r.ok) return reply(req, 502, { error: `The WhatsApp message was not sent: ${r.error}` });
  return reply(req, 200, { ok: true, sent: [] });
});
