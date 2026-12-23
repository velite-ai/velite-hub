// Velite Hub, Third-Party Orders: emails the dispatch details of an order to the party and keeps a log.
// Only a signed-in, approved person with Third-Party Orders access may call it. Mail goes through Resend from the verified domain velite.in
// (thirdparty@velite.in, replies to the same address). Velite (velite@ and thirdparty@) is always copied. Secret needed: RESEND_API_KEY (already set for Export).
// The invoice PDF (required) and the bilty / LR copy (optional) saved on the order are attached to the email; they are read from the private tpo-proofs bucket here, never sent from the browser.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const CC_ALWAYS = ["velite@velite.in", "thirdparty@velite.in"];
const FROM = "Velite Third-Party <thirdparty@velite.in>";
const REPLY_TO = "thirdparty@velite.in";
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin",
  };
}
const reply = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const clean = (t: string) => String(t || "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60);
const addrs = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resendKey = Deno.env.get("RESEND_API_KEY");

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(req, 401, { error: "Please sign in again" });
  const { data: can } = await asCaller.rpc("hub_can_tpo");
  if (can !== true) return reply(req, 403, { error: "Only people with Third-Party Orders access can send mail" });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("hub_profiles").select("id, full_name").eq("id", who.user.id).maybeSingle();
  if (!resendKey) return reply(req, 500, { error: "The mail key is not set up yet. Ask the Hub owner to add RESEND_API_KEY." });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const to = [...new Set(addrs(b.to))];
  const cc = [...new Set([...CC_ALWAYS, ...addrs(b.cc)])].filter((x) => !to.includes(x));
  if (!to.length || to.length > 5) return reply(req, 400, { error: "Enter one to five recipient addresses." });
  if (cc.length > 6) return reply(req, 400, { error: "Too many copy addresses." });
  for (const a of [...to, ...cc]) if (a.length > 254 || !EMAIL.test(a)) return reply(req, 400, { error: `The address ${a} does not look right.` });
  const subject = String(b.subject ?? "").replace(/[\r\n]+/g, " ").trim();
  const body = String(b.body ?? "").trim();
  if (subject.length < 3 || subject.length > 200) return reply(req, 400, { error: "Write a subject (up to 200 letters)." });
  if (body.length < 5 || body.length > 10000) return reply(req, 400, { error: "Write the message (up to 10,000 letters)." });

  // Either one order, or a consignment (bill): one invoice and builty that may cover several orders of the party.
  const entryId = String(b.entry_id ?? "");
  const orderId = String(b.order_id ?? "");
  // deno-lint-ignore no-explicit-any
  let ord: Record<string, any>;
  let logOrder: string | null = null, logEntry: string | null = null;
  if (entryId) {
    const { data: en } = await admin.from("dispatch_entries").select("id, source, ref_no, dispatched_on, lr_no, invoice_path, bilty_path, tpo_order_id, cancelled_at").eq("id", entryId).maybeSingle();
    if (!en || en.cancelled_at) return reply(req, 404, { error: "That bill was not found." });
    if (en.source !== "tp") return reply(req, 400, { error: "Only third-party bills can be sent from here." });
    if (!en.dispatched_on || !String(en.ref_no ?? "").trim()) return reply(req, 400, { error: "Mark the bill dispatched and save its invoice number first." });
    ord = { invoice_no: en.ref_no, lr_no: en.lr_no, invoice_path: en.invoice_path, bilty_path: en.bilty_path };
    logOrder = en.tpo_order_id ?? null; logEntry = en.id;
    if (b.force !== true) {
      const { data: prev } = await admin.from("tpo_dispatch_mails").select("id").eq("entry_id", entryId).eq("status", "sent").limit(1);
      if (prev?.length) return reply(req, 409, { error: "A dispatch email was already sent for this bill. Confirm to send it again.", already: true });
    }
  } else {
    const { data: o1 } = await admin.from("tpo_orders").select("id, deleted_at, dispatch_date, invoice_no, dispatched_qty, lr_no, invoice_path, bilty_path").eq("id", orderId).maybeSingle();
    if (!o1 || o1.deleted_at) return reply(req, 404, { error: "That order was not found." });
    if (!o1.dispatch_date || !String(o1.invoice_no ?? "").trim() || !(Number(o1.dispatched_qty) > 0)) return reply(req, 400, { error: "Save the dispatch date, invoice number and dispatched quantity on the order first." });
    ord = o1; logOrder = o1.id;
    if (b.force !== true) {
      const { data: prev } = await admin.from("tpo_dispatch_mails").select("id, sent_at").eq("order_id", orderId).eq("status", "sent").limit(1);
      if (prev?.length) return reply(req, 409, { error: "A dispatch email was already sent for this order. Confirm to send it again.", already: true });
    }
  }

  const want = (b.attach && typeof b.attach === "object") ? b.attach as Record<string, unknown> : {};
  const withFiles = b.attach !== undefined; // older screens send no `attach`: they still get the plain text email
  if (withFiles && (want.invoice !== true || !ord.invoice_path)) return reply(req, 400, { error: "Upload the invoice PDF on the order first: it is sent with the email." });
  const picks: { kind: string; path: string; filename: string }[] = withFiles ? [{ kind: "invoice", path: ord.invoice_path, filename: `Invoice-${clean(ord.invoice_no)}.pdf` }] : [];
  if (withFiles && want.bilty === true) {
    if (!ord.bilty_path) return reply(req, 400, { error: "There is no bilty file on the order to attach." });
    const ext = (String(ord.bilty_path).split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
    picks.push({ kind: "bilty", path: ord.bilty_path, filename: `Bilty-${clean(ord.lr_no || ord.invoice_no)}.${ext}` });
  }
  const attachments: { filename: string; content: string }[] = []; const attached: { kind: string; name: string; size: number; path: string }[] = []; let total = 0;
  for (const f of picks) {
    const { data: blob, error: de } = await admin.storage.from("tpo-proofs").download(f.path);
    if (de || !blob) return reply(req, 500, { error: `Could not read the ${f.kind} file. Upload it again.` });
    const bytes = new Uint8Array(await blob.arrayBuffer()); total += bytes.length;
    if (total > 20 * 1024 * 1024) return reply(req, 400, { error: "The attachments are bigger than 20 MB together." });
    attachments.push({ filename: f.filename, content: toB64(bytes) }); attached.push({ kind: f.kind, name: f.filename, size: bytes.length, path: f.path }); // path: the exact file sent, for "Sent documents"
  }

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${esc(body).replace(/\n/g, "<br>")}</div>`;
  let status = "sent", error: string | null = null, providerId: string | null = null;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to, cc, reply_to: REPLY_TO, subject, text: body, html, ...(attachments.length ? { attachments } : {}) }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.id) providerId = String(j.id); else { status = "failed"; error = String(j?.message ?? `Mail service answered ${r.status}`).slice(0, 500); }
  } catch (e) { status = "failed"; error = `Could not reach the mail service: ${String((e as Error)?.message ?? e)}`.slice(0, 500); }

  const { data: row } = await admin.from("tpo_dispatch_mails").insert({
    order_id: logOrder, entry_id: logEntry, channel: "email", to_addrs: to, cc_addrs: cc, subject, body, status, error, provider_id: providerId, sent_by: me?.id ?? who.user.id, sent_by_name: me?.full_name ?? null, attachments: attached,
  }).select("id").single();
  console.log("tpo-dispatch-mail:", status, entryId ? "bill" : "order", entryId || orderId, error ?? "");
  if (status !== "sent") return reply(req, 502, { error: `The email was not sent: ${error}`, id: row?.id });
  return reply(req, 200, { ok: true, id: row?.id });
});
