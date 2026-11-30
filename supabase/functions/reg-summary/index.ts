// Velite Hub, Regulatory watch: an optional AI DRAFT summary of one notice, read from its official PDF.
// Only on request, one notice at a time, by an owner or manager. The result is stored as text, labelled "AI draft, not verified".
// Secret needed: ANTHROPIC_API_KEY. Without it the button says the AI is not connected.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import Anthropic from "npm:@anthropic-ai/sdk@1.9.0";
import { SYSTEM, userText, parseSummary } from "./summary.js";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const MODEL = "claude-opus-5-5";
const MAX_PDF = 12 * 1024 * 1024;
const DAILY_CAP = 40;

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const reply = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who } = await asCaller.auth.getUser();
  if (!who?.user) return reply(req, 401, { error: "Please sign in again" });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("hub_profiles").select("role, status, full_name").eq("id", who.user.id).maybeSingle();
  if (!me || me.status !== "approved" || !["owner", "manager"].includes(me.role)) return reply(req, 403, { error: "Only owners and managers can draft summaries" });
  if (!apiKey) return reply(req, 503, { error: "not_connected" });

  let b: { id?: string; force?: boolean } = {};
  try { b = await req.json(); } catch { return reply(req, 400, { error: "Bad request" }); }
  const { data: row } = await admin.from("hub_reg_updates").select("id,title,url,published_on,source_id,ai_summary").eq("id", String(b.id ?? "")).maybeSingle();
  if (!row) return reply(req, 404, { error: "That notice was not found." });
  if (row.ai_summary && !b.force) return reply(req, 200, { summary: row.ai_summary, cached: true });
  if (!row.url) return reply(req, 400, { error: "This notice has no document link to read." });
  let target: URL;
  try { target = new URL(row.url); } catch { return reply(req, 400, { error: "The document link is not valid." }); }
  if (target.protocol !== "https:" || !(target.hostname === "cdsco.gov.in" || target.hostname.endsWith(".cdsco.gov.in"))) return reply(req, 400, { error: "Only documents from cdsco.gov.in can be read." });
  const { count } = await admin.from("hub_reg_updates").select("id", { count: "exact", head: true }).gt("ai_summary_at", new Date(Date.now() - 86400000).toISOString());
  if ((count ?? 0) >= DAILY_CAP) return reply(req, 429, { error: `The daily limit of ${DAILY_CAP} AI drafts has been reached. Try again tomorrow.` });

  // the official PDF
  let pdf: Uint8Array;
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 30000);
    const r = await fetch(target.toString(), { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; VeliteRegWatch/1.0)" } });
    clearTimeout(timer);
    if (!r.ok) return reply(req, 502, { error: `The CDSCO site answered ${r.status} for the document.` });
    pdf = new Uint8Array(await r.arrayBuffer());
  } catch (e) { return reply(req, 502, { error: `Could not download the document: ${String((e as Error)?.message ?? e).slice(0, 100)}` }); }
  if (pdf.length > MAX_PDF) return reply(req, 400, { error: "The document is larger than 12 MB, so it was not sent to the AI." });
  if (String.fromCharCode(...pdf.slice(0, 5)) !== "%PDF-") return reply(req, 400, { error: "The link did not return a PDF document." });

  try {
    const client = new Anthropic({ apiKey });
    const msg = await client.messages.create({
      model: MODEL, max_tokens: 16000, system: SYSTEM,
      messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(pdf) } }, { type: "text", text: userText(row) }] }],
    });
    if (msg.stop_reason === "refusal") return reply(req, 422, { error: "The AI declined to summarise this document. Please read it yourself." });
    const text = msg.content.filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("\n");
    const parsed = parseSummary(text);
    if (!parsed) return reply(req, 502, { error: "The AI answer could not be read. Try again, or read the document yourself." });
    const summary = { ...parsed, model: MODEL, generated_at: new Date().toISOString(), label: "AI draft, not verified" };
    await admin.from("hub_reg_updates").update({ ai_summary: summary, ai_summary_at: summary.generated_at, ai_summary_by: me.full_name }).eq("id", row.id);
    console.log("reg-summary ok for", row.id, "tokens", msg.usage?.input_tokens, msg.usage?.output_tokens);
    return reply(req, 200, { summary });
  } catch (e) {
    const status = (e as { status?: number })?.status;
    const m = status === 401 ? "The Claude API key was not accepted. Check ANTHROPIC_API_KEY." : status === 429 ? "The Claude API is busy or the key's limit was reached. Try again shortly." : status === 400 ? "The Claude API could not process this document." : `The AI request failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`;
    console.log("reg-summary error", status, String((e as Error)?.message ?? e).slice(0, 200));
    return reply(req, 502, { error: m });
  }
});
