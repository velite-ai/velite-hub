// Velite Hub: second step at sign-in. "send" emails a 6-digit code to the address in the secret HUB_LOGIN_CODE_TO;
// "verify" checks it and marks this sign-in session as verified; "status" says whether the code step is needed for this session.
// If HUB_LOGIN_CODE_TO (or the mail key) is not set, the step is OFF: removing that secret is the emergency switch.
// Only a signed-in person may call it. Codes last 10 minutes, work once, are stored only as a hash, and allow 5 wrong tries.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const FROM = "Velite Hub <thirdparty@velite.in>";
const TTL_MIN = 10, MAX_TRIES = 5, MAX_SENDS = 5, SEND_WINDOW_MIN = 10, RESEND_GAP_SEC = 30;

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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sessionOf(authHeader: string): string | null {
  try { // the platform has already checked the token's signature (verify_jwt); here we only read the claim
    const p = JSON.parse(atob(authHeader.slice(7).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof p.session_id === "string" && UUID.test(p.session_id) ? p.session_id : null;
  } catch { return null; }
}
function newCode() { const a = new Uint32Array(1); crypto.getRandomValues(a); return String(a[0] % 1000000).padStart(6, "0"); }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const to = (Deno.env.get("HUB_LOGIN_CODE_TO") ?? "").trim(), resendKey = Deno.env.get("RESEND_API_KEY");
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(req, 401, { error: "Please sign in again" });
  const user = who.user, sid = sessionOf(authHeader);
  if (!sid) return reply(req, 400, { error: "This sign-in has no session id. Please sign out and in again." });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* empty body is fine for status */ }
  const action = String(b.action ?? "status");
  const enabled = !!to && !!resendKey;

  const { data: done } = await admin.from("hub_login_verified").select("session_id").eq("session_id", sid).eq("user_id", user.id).maybeSingle();
  if (action === "status") return reply(req, 200, { required: enabled, verified: !!done || !enabled });
  if (!enabled) return reply(req, 200, { required: false, verified: true });
  if (done) return reply(req, 200, { required: true, verified: true });

  if (action === "send") {
    const since = new Date(Date.now() - SEND_WINDOW_MIN * 60000).toISOString();
    const { data: recent } = await admin.from("hub_login_codes").select("created_at").eq("user_id", user.id).gte("created_at", since).order("created_at", { ascending: false });
    if ((recent?.length ?? 0) >= MAX_SENDS) return reply(req, 429, { error: "Too many codes were asked for. Please wait a few minutes and try again." });
    const last = recent?.[0] ? Date.parse(recent[0].created_at) : 0;
    if (Date.now() - last < RESEND_GAP_SEC * 1000) return reply(req, 429, { error: "A code was just sent. Please wait 30 seconds before asking again." });
    const code = newCode(), id = crypto.randomUUID();
    const { error: insErr } = await admin.from("hub_login_codes").insert({ id, user_id: user.id, session_id: sid, code_hash: await sha256(`${id}:${user.id}:${code}`), expires_at: new Date(Date.now() + TTL_MIN * 60000).toISOString() });
    if (insErr) return reply(req, 500, { error: "Could not make a code. Please try again." });
    const { data: me } = await admin.from("hub_profiles").select("full_name").eq("id", user.id).maybeSingle();
    const name = me?.full_name || user.email || "A user";
    const ua = (req.headers.get("user-agent") ?? "").slice(0, 160);
    const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
    const html = `<div style="font-family:Arial,sans-serif;max-width:480px"><p><b>${esc(name)}</b> (${esc(user.email ?? "")}) is signing in to Velite Hub.</p>
<p style="font-size:34px;letter-spacing:8px;margin:18px 0"><b>${code}</b></p>
<p>This code works once and expires in ${TTL_MIN} minutes. Give it to ${esc(name)} only if you expect this sign-in.</p>
<p style="color:#666;font-size:12px">${esc(when)} IST · ${esc(ua)}</p></div>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [to], subject: `Hub login code ${code} for ${name}`.replace(/[\r\n]+/g, " "), html, text: `${name} (${user.email}) is signing in to Velite Hub. Code: ${code} (valid ${TTL_MIN} minutes, works once).` }),
    });
    if (!r.ok) { await admin.from("hub_login_codes").delete().eq("id", id); return reply(req, 502, { error: "The code could not be emailed. Please try again in a minute." }); }
    return reply(req, 200, { sent: true, minutes: TTL_MIN });
  }

  if (action === "verify") {
    const typed = String(b.code ?? "").replace(/\s+/g, "");
    if (!/^\d{6}$/.test(typed)) return reply(req, 400, { error: "Type the 6-digit code." });
    const { data: row } = await admin.from("hub_login_codes").select("id, code_hash, attempts, expires_at, used_at").eq("user_id", user.id).eq("session_id", sid).is("used_at", null)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!row || Date.parse(row.expires_at) < Date.now()) return reply(req, 400, { error: "That code has expired. Ask for a new one." });
    if (row.attempts >= MAX_TRIES) return reply(req, 429, { error: "Too many wrong tries. Ask for a new code." });
    const ok = (await sha256(`${row.id}:${user.id}:${typed}`)) === row.code_hash;
    if (!ok) { await admin.from("hub_login_codes").update({ attempts: row.attempts + 1 }).eq("id", row.id); return reply(req, 400, { error: `Wrong code. ${MAX_TRIES - row.attempts - 1} tries left.` }); }
    await admin.from("hub_login_codes").update({ used_at: new Date().toISOString() }).eq("id", row.id);
    await admin.from("hub_login_verified").upsert({ session_id: sid, user_id: user.id });
    return reply(req, 200, { verified: true });
  }
  return reply(req, 400, { error: "Unknown action" });
});
