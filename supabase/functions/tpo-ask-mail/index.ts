// Third-Party Orders, "Ask the party": emails the private form link to the party.
// Only a signed-in person with Third-Party Orders access may call it. From thirdparty@velite.in (Resend); velite@ and thirdparty@ are always copied.
// The email must carry the link that belongs to link_id, so this cannot be used to send other addresses around.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const CC_ALWAYS = ["velite@velite.in", "thirdparty@velite.in"];
const FROM = "Velite Third-Party <thirdparty@velite.in>", REPLY_TO = "thirdparty@velite.in";
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const LINK = /https:\/\/hub\.velite\.in\/#\/order-form\/([A-Za-z0-9_-]{20,80})/;

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const reply = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, resendKey = Deno.env.get("RESEND_API_KEY");
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(req, 401, { error: "Please sign in again" });
  const { data: can } = await asCaller.rpc("hub_can_tpo");
  if (can !== true) return reply(req, 403, { error: "Only people with Third-Party Orders access can send mail" });
  if (!resendKey) return reply(req, 500, { error: "The mail key is not set up yet." });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const to = [...new Set((Array.isArray(b.to) ? b.to : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  if (!to.length || to.length > 5) return reply(req, 400, { error: "Enter one to five email addresses." });
  for (const a of to) if (a.length > 254 || !EMAIL.test(a)) return reply(req, 400, { error: `The address ${a} does not look right.` });
  const cc = CC_ALWAYS.filter((x) => !to.includes(x));
  const subject = String(b.subject ?? "").replace(/[\r\n]+/g, " ").trim(), body = String(b.body ?? "").trim();
  if (subject.length < 3 || subject.length > 200) return reply(req, 400, { error: "Write a subject." });
  if (body.length > 10000) return reply(req, 400, { error: "The message is too long." });
  const m = body.match(LINK);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: link } = await admin.from("tpo_ask_links").select("id, token_hash, status, expires_at").eq("id", String(b.link_id ?? "")).maybeSingle();
  if (!link || link.status !== "open" || Date.parse(link.expires_at) < Date.now()) return reply(req, 404, { error: "This link is no longer open. Please make a new one." });
  if (!m || (await sha(m[1])) !== link.token_hash) return reply(req, 400, { error: "The message must contain the party's link. Please make the link again." });

  const button = `<a href="${m[0]}" style="display:inline-block;background:#0d9488;color:#fff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Open the form</a>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111">${esc(body).replace(m[0], () => `${button}<br><span style="font-size:12px;color:#64748b">${m[0]}</span>`).replace(/\n/g, "<br>")}</div>`;
  try {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: FROM, to, cc, reply_to: REPLY_TO, subject, text: body, html }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return reply(req, 502, { error: `The email was not sent: ${String(j?.message ?? `mail service answered ${r.status}`).slice(0, 300)}` });
  } catch (_) { return reply(req, 502, { error: "The mail service did not answer. Please check with the party before sending again." }); }
  const { error: le } = await asCaller.rpc("tpo_ask_sent", { p_link: link.id, p_via: "email", p_to: to.join(", ") });
  if (le) console.error("tpo-ask-mail: sent, not noted:", le.message);
  return reply(req, 200, { ok: true });
});
