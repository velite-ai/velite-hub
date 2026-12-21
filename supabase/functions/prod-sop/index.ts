// Drafts an SOP for one formula version with Claude. Owners only (Sanjiv, Sangeeta, Piyush).
// Nothing is saved here: the draft goes back to the browser and is saved only when the owner presses Save.
// The Anthropic key stays in the Supabase secret ANTHROPIC_API_KEY (optional SOP_MODEL); it never reaches the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { parseAiSteps, SYSTEM } from "./parse.mjs";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("ANTHROPIC_API_KEY"), model = Deno.env.get("SOP_MODEL") || "claude-sonnet-5-5";
    if (!key) return reply(500, { error: "ANTHROPIC_API_KEY is not set in Supabase (Edge Functions → Secrets)." });
    const asUser = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const own = await asUser.rpc("hub_is_owner");
    if (own.error || own.data !== true) return reply(403, { error: "Only Sanjiv, Sangeeta and Piyush can draft an SOP." });
    const b = await req.json().catch(() => ({}));
    if (!b.formula_id || !Number.isInteger(b.version)) return reply(400, { error: "Say which formula and version." });
    const ctx = await asUser.rpc("prod_sop_context", { p_formula: b.formula_id, p_version: b.version });
    if (ctx.error) return reply(400, { error: ctx.error.message });
    const c = ctx.data as { name: string; kind: string; ph_min: number | null; ph_max: number | null; lines: { sr: number; ingredient: string; kg_per_100kg: number }[]; phases: { id: string; name: string; note?: string; sr: number[]; parts?: { sr: number; qty: number }[] }[] };
    const byPhase = (c.phases || []).map((p) => ({ phase_id: p.id, phase_name: p.name, owner_note: p.note || "", ingredients: (p.sr || []).map((s) => c.lines.find((l) => l.sr === s)?.ingredient).filter(Boolean), portions_of_ingredients_shared_with_other_phases: (p.parts || []).map((x) => ({ ingredient: c.lines.find((l) => l.sr === x.sr)?.ingredient, kg_per_100kg: x.qty })).filter((x) => x.ingredient) }));
    const placed = new Set((c.phases || []).flatMap((p) => [...(p.sr || []), ...(p.parts || []).map((x) => x.sr)]));
    const loose = c.lines.filter((l) => !placed.has(l.sr)).map((l) => l.ingredient);
    const brief = { product: c.name, allowed_final_ph: c.ph_min != null ? `${c.ph_min} to ${c.ph_max}` : "not set", phases: byPhase, ingredients_not_in_any_phase: loose, all_ingredients_kg_per_100kg: c.lines.map((l) => ({ ingredient: l.ingredient, kg: l.kg_per_100kg })) };
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 100000);
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: ctl.signal,
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 4000, system: SYSTEM, messages: [{ role: "user", content: "Formula (data):\n" + JSON.stringify(brief) }] }),
    }).finally(() => clearTimeout(timer));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return reply(502, { error: `The AI service answered ${r.status}${d?.error?.message ? ": " + d.error.message : ""}` });
    const text = (d.content || []).map((x: { type: string; text?: string }) => (x.type === "text" ? x.text : "")).join("");
    const out = parseAiSteps(text, (c.phases || []).map((p) => p.id));
    if (out.error) return reply(502, { error: out.error });
    return reply(200, { ok: true, steps: out.steps, model });
  } catch (e) {
    const m = String((e as Error)?.message || e);
    return reply(500, { error: m.includes("abort") ? "The AI took too long. Try again." : m });
  }
});
