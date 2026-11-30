// Velite Hub, Compliance calendar: hands the family-wealth calendar feed (iCalendar) to signed-in OWNERS only.
// The feed address contains a secret token, so it is kept here as a secret and never sent to the browser.
// Secret needed: WEALTH_FEED_URL (the full https://wealth.velite.in/api/calendar/feed?token=... address).
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const MAX_BYTES = 2 * 1024 * 1024;

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const reply = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });

  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const feed = Deno.env.get("WEALTH_FEED_URL");

  // only a signed-in, approved owner
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who, error: whoErr } = await asCaller.auth.getUser();
  if (whoErr || !who?.user) return reply(req, 401, { error: "Please sign in again" });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("hub_profiles").select("role, status").eq("id", who.user.id).maybeSingle();
  if (!me || me.status !== "approved" || me.role !== "owner") return reply(req, 403, { error: "Only owners can see the wealth calendar" });

  if (!feed) return reply(req, 503, { error: "not_connected" });
  let target: URL;
  try { target = new URL(feed); } catch { return reply(req, 500, { error: "The saved feed address is not a valid link." }); }
  if (target.protocol !== "https:" || !(target.hostname === "velite.in" || target.hostname.endsWith(".velite.in"))) return reply(req, 500, { error: "The feed must be an https address on velite.in." });

  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(target.toString(), { signal: ctl.signal, headers: { Accept: "text/calendar" } });
    clearTimeout(timer);
    if (!r.ok) return reply(req, 502, { error: `The wealth app answered ${r.status}. Check that the feed token is still valid.` });
    const text = await r.text();
    if (text.length > MAX_BYTES) return reply(req, 502, { error: "The feed is larger than expected." });
    if (!text.includes("BEGIN:VCALENDAR")) return reply(req, 502, { error: "The address did not return a calendar." });
    console.log("wealth-feed: ok for", who.user.id, text.length, "bytes");
    return reply(req, 200, { ics: text });
  } catch (e) {
    return reply(req, 502, { error: `Could not reach the wealth app: ${String((e as Error)?.message ?? e).slice(0, 120)}` });
  }
});
