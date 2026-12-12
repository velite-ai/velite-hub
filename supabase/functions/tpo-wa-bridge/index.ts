// Velite Hub, Third-Party Orders: the bridge the CRM calls for the shared WhatsApp (blue tick) number.
//   {action:"lookup", phone}  -> {party:{id,name}} or 404: does this mobile number belong to a Third-Party party?
//   {action:"inbound", from, name, text, type, waMessageId} -> keeps a message the CRM passed on
// Called only by the CRM, with the shared key in the x-velite-key header (secret VELITE_ROUTER_KEY). Nobody else can use it.
import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function same(a: string, b: string) { // constant-time compare
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
const last10 = (s: unknown) => String(s ?? "").replace(/\D/g, "").slice(-10);

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "Use POST" });
  const key = Deno.env.get("VELITE_ROUTER_KEY") ?? "";
  if (!key) return json(500, { error: "Router key is not set on the Hub" });
  if (!same(req.headers.get("x-velite-key") ?? "", key)) return json(401, { error: "Not allowed" });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json(400, { error: "Bad request" }); }
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });

  const phone = last10(b.action === "lookup" ? b.phone : b.from);
  if (phone.length !== 10) return json(400, { error: "Need a 10 digit mobile number" });
  const { data: hit, error } = await admin.rpc("tpo_party_by_phone", { p_phone: phone });
  if (error) { console.error("tpo-wa-bridge lookup:", error.message); return json(500, { error: "Lookup failed" }); }
  const parties = (hit ?? []) as { party_id: string; party_name: string }[];

  if (b.action === "lookup") {
    if (!parties.length) return json(404, { party: null });
    return json(200, { party: { id: parties[0].party_id, name: parties[0].party_name }, matches: parties.length });
  }
  if (b.action === "inbound") {
    const text = String(b.text ?? "").slice(0, 4000);
    const waId = b.waMessageId ? String(b.waMessageId).slice(0, 200) : null;
    const party = parties[0] ?? null;
    const { error: insErr } = await admin.from("tpo_wa_messages").upsert({
      party_id: party?.party_id ?? null, phone, direction: "in", msg_type: String(b.type ?? "text").slice(0, 30), body: text, wa_message_id: waId, status: "received",
    }, { onConflict: "wa_message_id", ignoreDuplicates: true });
    if (insErr) { console.error("tpo-wa-bridge inbound:", insErr.message); return json(500, { error: "Could not keep the message" }); }
    console.log("tpo-wa-bridge: inbound kept for", party ? "a party" : "no party");
    return json(200, { ok: true });
  }
  return json(400, { error: "Unknown action" });
});
