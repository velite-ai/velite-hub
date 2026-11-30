// Velite Hub, Compliance > Regulatory watch: reads the official notice lists, keeps new notices, and logs every run.
// Called by the daily schedule (header x-cron-key, kept in hub_reg_config) or by a signed-in owner pressing "Scan now".
// Nothing is invented: a source that cannot be read is logged as failed, and no records are made up.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseCdscoTable, classify, fingerprint } from "./parsers.js";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const KEEP_DAYS = 400;                       // older notices are not imported
const UA = "Mozilla/5.0 (compatible; VeliteRegWatch/1.0; +https://hub.velite.in)";

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const reply = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "Use POST" });
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  // who is calling: the schedule (secret key from the private config table) or a signed-in owner
  let by = "schedule";
  const cronKey = req.headers.get("x-cron-key");
  if (cronKey) {
    const { data: cfg } = await admin.from("hub_reg_config").select("value").eq("key", "cron_key").maybeSingle();
    if (!cfg || cfg.value !== cronKey) return reply(req, 401, { error: "Not allowed" });
  } else {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return reply(req, 401, { error: "Please sign in" });
    const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
    const { data: who } = await asCaller.auth.getUser();
    if (!who?.user) return reply(req, 401, { error: "Please sign in again" });
    const { data: me } = await admin.from("hub_profiles").select("role, status").eq("id", who.user.id).maybeSingle();
    if (!me || me.status !== "approved" || me.role !== "owner") return reply(req, 403, { error: "Only owners can scan" });
    by = who.user.id;
  }

  let body: { source?: string } = {};
  try { body = await req.json(); } catch { /* no body is fine */ }
  const { data: sources } = await admin.from("hub_reg_sources").select("*").eq("active", true).eq("kind", "cdsco_table").order("sort");
  const todo = (sources ?? []).filter((s: { id: string }) => !body.source || s.id === body.source);
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);

  const results = await Promise.all(todo.map(async (s: { id: string; url: string }) => {
    const t0 = Date.now(); let ok = false, found = 0, added = 0, error: string | null = null;
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 45000);
      const r = await fetch(s.url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": UA, Accept: "text/html" } });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`The site answered ${r.status}`);
      const items = parseCdscoTable(await r.text(), new URL(s.url).origin);
      if (!items.length) throw new Error("No notices found on the page. The page may have changed, so the reader needs checking.");
      found = items.length;
      const fresh = items.filter((i: { date: string }) => i.date >= cutoff);
      const rows = fresh.map((i: { title: string; date: string; url: string | null }) => {
        const c = classify(i.title);
        return { source_id: s.id, fingerprint: fingerprint(s.id, i), title: i.title, url: i.url, doc_no: c.docNo, published_on: i.date, doc_kind: c.docType,
          relevance: c.relevance, score: c.score, tags: c.tags, firms: c.firms, status: c.relevance === "high" || c.relevance === "medium" ? "new" : "hidden" };
      });
      // only notices not seen before are added; existing ones (and the reviewer's notes on them) are left alone
      const { data: have } = await admin.from("hub_reg_updates").select("fingerprint").eq("source_id", s.id).gte("published_on", cutoff);
      const known = new Set((have ?? []).map((h: { fingerprint: string }) => h.fingerprint));
      const newRows = rows.filter((x: { fingerprint: string }) => !known.has(x.fingerprint));
      for (let k = 0; k < newRows.length; k += 100) {
        const { error: e } = await admin.from("hub_reg_updates").upsert(newRows.slice(k, k + 100), { onConflict: "fingerprint", ignoreDuplicates: true });
        if (e) throw new Error(e.message);
      }
      added = newRows.length; ok = true;
    } catch (e) { error = String((e as Error)?.message ?? e).slice(0, 300); }
    const ms = Date.now() - t0;
    await admin.from("hub_reg_runs").insert({ source_id: s.id, ok, found, new_count: added, error, ms });
    await admin.from("hub_reg_sources").update({ last_run_at: new Date().toISOString(), last_status: ok ? "ok" : "failed", last_error: error, last_count: found, ...(ok ? { last_ok_at: new Date().toISOString() } : {}) }).eq("id", s.id);
    return { source: s.id, ok, found, new: added, error, ms };
  }));
  console.log("reg-watch by", by, JSON.stringify(results));
  return reply(req, 200, { results });
});
