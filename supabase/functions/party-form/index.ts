// Public party form (no login). GET ?code=... shows the form; POST {code, answers} saves the answers for the team to check.
// The code is a long random value; only its SHA-256 is stored. Answers never touch the master: they wait in party_submissions.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const digits = (s: string) => s.replace(/\D/g, "");
const phoneOk = (s: string) => { const d = digits(s); return d.length === 10 || (d.length === 12 && d.startsWith("91")) || (d.length === 11 && d.startsWith("0")); };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    let code = "", body: any = {};
    if (req.method === "GET") code = new URL(req.url).searchParams.get("code") || "";
    else if (req.method === "POST") {
      const raw = await req.text(); if (raw.length > 30000) return reply(413, { error: "That is too much text." });
      try { body = JSON.parse(raw); } catch { return reply(400, { error: "Bad request." }); } code = String(body.code || "");
    } else return reply(405, { error: "Not allowed." });
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(code)) return reply(404, { error: "This link is not valid." });

    const { data: link, error } = await admin.from("party_form_links").select("*").eq("token_hash", await sha(code)).maybeSingle();
    if (error) return reply(500, { error: "Something went wrong. Please try again." });
    if (!link || link.status === "cancelled") return reply(404, { error: "This link is not valid. Please ask Velite for a new one." });
    if (link.status === "submitted") return reply(200, { state: "submitted", party_name: link.party_name });
    if (new Date(link.expires_at).getTime() < Date.now()) return reply(410, { error: "This link has expired. Please ask Velite for a new one." });

    if (req.method === "GET") {
      await admin.from("party_form_links").update({ opened_at: new Date().toISOString() }).eq("id", link.id);
      return reply(200, { state: "open", party_name: link.party_name, spec: link.spec, prefill: link.prefill, expires_at: link.expires_at });
    }

    // POST
    if (String(body.website || "").trim()) return reply(200, { ok: true });   // hidden trap field: a person leaves it empty
    const answers: Record<string, string> = {}, errors: Record<string, string> = {};
    const given = body.answers && typeof body.answers === "object" ? body.answers : {};
    for (const f of link.spec as any[]) {
      let v = String(given[f.key] ?? "").replace(/\s+/g, f.type === "area" ? " " : " ").trim();
      if (v.length > (f.type === "area" ? 1000 : 200)) { errors[f.key] = "Too long."; continue; }
      if (f.key === "gstin" || f.key === "pan") v = v.toUpperCase().replace(/\s/g, "");
      if (f.required && !v) { errors[f.key] = "Please fill this in."; continue; }
      if (!v) { answers[f.key] = ""; continue; }
      if (f.type === "select" && !(f.options || []).includes(v)) errors[f.key] = "Please choose from the list.";
      else if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[f.key] = "Please use a valid date.";
      else if (f.key === "gstin" && !GSTIN.test(v)) errors[f.key] = "GSTIN should be 15 characters, like 03ABCDE1234F1Z5.";
      else if (f.key === "pan" && !PAN.test(v)) errors[f.key] = "PAN should be 10 characters, like ABCDE1234F.";
      else if (["phone", "whatsapp", "accounts_contact_phone", "customer_care_no"].includes(f.key) && !phoneOk(v)) errors[f.key] = "Please give a 10-digit number.";
      else if (["email", "accounts_contact_email", "customer_care_email"].includes(f.key) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors[f.key] = "This does not look like an email address.";
      else if (["pin_billing", "pin_delivery"].includes(f.key) && !/^\d{6}$/.test(v)) errors[f.key] = "PIN is 6 digits.";
      answers[f.key] = v;
    }
    if (answers.gstin && answers.pan && !errors.gstin && !errors.pan && answers.gstin.slice(2, 12) !== answers.pan) errors.pan = "PAN does not match the GSTIN.";
    if (Object.keys(errors).length) return reply(422, { error: "Please check the highlighted entries.", errors });

    // claim the link first so a double press cannot save twice
    const claim = await admin.from("party_form_links").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", link.id).eq("status", "open").select("id");
    if (claim.error || !claim.data?.length) return reply(200, { ok: true });
    const ins = await admin.from("party_submissions").insert({ link_id: link.id, kind: link.kind, tpo_party_id: link.tpo_party_id, fr_partner_code: link.fr_partner_code, party_name: link.party_name, answers, current_values: link.prefill });
    if (ins.error) { await admin.from("party_form_links").update({ status: "open", submitted_at: null }).eq("id", link.id); return reply(500, { error: "Could not save. Please try again." }); }

    // the party's record now waits for the team
    const col = link.kind === "franchisee" ? "fr_partner_code" : "tpo_party_id", key = link.kind === "franchisee" ? link.fr_partner_code : link.tpo_party_id;
    const prof = await admin.from("party_profiles").select("id").eq(col, key).maybeSingle();
    if (prof.data) await admin.from("party_profiles").update({ validation_status: "submitted", validation_note: null }).eq("id", prof.data.id);
    else await admin.from("party_profiles").insert({ kind: link.kind, [col]: key, validation_status: "submitted" });
    return reply(200, { ok: true });
  } catch (_) { return reply(500, { error: "Something went wrong. Please try again." }); }
});
