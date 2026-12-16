// Velite Hub, Quotes: emails an approved quote (PDF made in the browser, plus optional packaging pictures) to the party and keeps a log.
// Only a signed-in, approved person with Quotes access may call it, and only for a quote that is approved or already sent.
// Mail goes through Resend from the verified domain velite.in (thirdparty@velite.in, replies to the same address). Velite is always copied.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const CC_ALWAYS = "velite@velite.in";
const FROM = "Velite Quotations <thirdparty@velite.in>";
const REPLY_TO = "thirdparty@velite.in";
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const TYPES: Record<string, RegExp> = { pdf: /\.pdf$/i, png: /\.png$/i, jpg: /\.jpe?g$/i, webp: /\.webp$/i };
const MAX_TOTAL = 8 * 1024 * 1024; // bytes of files, before base64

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
  const { data: can } = await asCaller.rpc("hub_can_quotes");
  if (can !== true) return reply(req, 403, { error: "Only people with Quotes access can send quotes" });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("hub_profiles").select("id, full_name").eq("id", who.user.id).maybeSingle();
  if (!resendKey) return reply(req, 500, { error: "The mail key is not set up yet. Ask the Hub owner to add RESEND_API_KEY." });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const to = [...new Set(addrs(b.to))];
  const cc = [...new Set([CC_ALWAYS, ...addrs(b.cc)])].filter((x) => !to.includes(x));
  if (!to.length || to.length > 5) return reply(req, 400, { error: "Enter one to five recipient addresses." });
  if (cc.length > 6) return reply(req, 400, { error: "Too many copy addresses." });
  for (const a of [...to, ...cc]) if (a.length > 254 || !EMAIL.test(a)) return reply(req, 400, { error: `The address ${a} does not look right.` });
  const subject = String(b.subject ?? "").replace(/[\r\n]+/g, " ").trim();
  const body = String(b.body ?? "").trim();
  if (subject.length < 3 || subject.length > 200) return reply(req, 400, { error: "Write a subject (up to 200 letters)." });
  if (body.length < 5 || body.length > 10000) return reply(req, 400, { error: "Write the message (up to 10,000 letters)." });

  const requestId = String(b.request_id ?? "");
  const { data: q } = await admin.from("zq_requests").select("id, status, quote_no").eq("id", requestId).maybeSingle();
  if (!q) return reply(req, 404, { error: "That quote was not found." });
  // Proforma invoice mode: the request must have a live proforma invoice (made only when the rules allowed it) and the quote must be approved, sent or accepted.
  const piId = b.proforma_id ? String(b.proforma_id) : "";
  let pi: { id: string; pi_no: string; status: string } | null = null;
  if (piId) {
    const { data: p } = await admin.from("zq_proformas").select("id, pi_no, status, request_id").eq("id", piId).maybeSingle();
    if (!p || p.request_id !== requestId || p.status === "cancelled") return reply(req, 404, { error: "That proforma invoice was not found." });
    pi = p;
    if (!["approved", "sent", "accepted"].includes(q.status) || !q.quote_no) return reply(req, 400, { error: "The quote must be approved before the proforma invoice is emailed." });
    if (b.force !== true && pi.status === "sent") return reply(req, 409, { error: "This proforma invoice was already emailed. Confirm to send it again.", already: true });
  } else {
    if (!["approved", "sent"].includes(q.status) || !q.quote_no) return reply(req, 400, { error: "Only an approved quote can be emailed." });
    if (b.force !== true) {
      const { data: prev } = await admin.from("zq_mails").select("id, attachments").eq("request_id", requestId).eq("status", "sent");
      if ((prev ?? []).some((m: { attachments: string[] | null }) => !(m.attachments ?? []).some((a) => /-PI-/.test(a)))) return reply(req, 409, { error: "This quote was already emailed. Confirm to send it again.", already: true });
    }
  }

  // attachments: the quote PDF first, then optional pictures / PDFs
  const files = (Array.isArray(b.attachments) ? b.attachments : []) as { name?: string; content?: string }[];
  if (!files.length || files.length > 6) return reply(req, 400, { error: "Attach the quote PDF (and at most five other files)." });
  let total = 0; const att: { filename: string; content: string }[] = [];
  for (const f of files) {
    const name = String(f?.name ?? "").replace(/[^\w.\- ()]/g, "_").slice(0, 100);
    const content = String(f?.content ?? "");
    if (!name || !Object.values(TYPES).some((r) => r.test(name))) return reply(req, 400, { error: `The file ${name || "(no name)"} must be a PDF, PNG, JPG or WebP.` });
    if (!/^[A-Za-z0-9+/=]+$/.test(content)) return reply(req, 400, { error: `The file ${name} could not be read.` });
    total += Math.floor(content.length * 3 / 4);
    att.push({ filename: name, content });
  }
  if (total > MAX_TOTAL) return reply(req, 400, { error: "The files are too big together (8 MB at most)." });
  if (!TYPES.pdf.test(att[0].filename)) return reply(req, 400, { error: "The first file must be the PDF." });

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${esc(body).replace(/\n/g, "<br>")}</div>`;
  let status = "sent", error: string | null = null, providerId: string | null = null;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to, cc, reply_to: REPLY_TO, subject, text: body, html, attachments: att }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.id) providerId = String(j.id); else { status = "failed"; error = String(j?.message ?? `Mail service answered ${r.status}`).slice(0, 500); }
  } catch (e) { status = "failed"; error = `Could not reach the mail service: ${String((e as Error)?.message ?? e)}`.slice(0, 500); }

  const { data: row } = await admin.from("zq_mails").insert({
    request_id: requestId, to_addrs: to, cc_addrs: cc, subject, body, attachments: att.map((a) => a.filename), status, error, provider_id: providerId,
    sent_by: me?.id ?? who.user.id, sent_by_name: me?.full_name ?? null,
  }).select("id").single();
  if (status === "sent") {
    await admin.from("zq_events").insert({ request_id: requestId, kind: pi ? "proforma_emailed" : "emailed", detail: pi ? { to, pi_no: pi.pi_no } : { to }, by_name: me?.full_name ?? null });
    if (pi) await admin.from("zq_proformas").update({ status: "sent", sent_at: new Date().toISOString(), sent_by_name: me?.full_name ?? null }).eq("id", pi.id);
    if (!pi && q.status === "approved") await asCaller.rpc("zq_set_status", { p_request: requestId, p_status: "sent", p_reason: null });
  }
  console.log("zq-send-mail:", status, q.quote_no, error ?? "");
  if (status !== "sent") return reply(req, 502, { error: `The email was not sent: ${error}`, id: row?.id });
  return reply(req, 200, { ok: true, id: row?.id });
});
