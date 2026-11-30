// Velite Hub, Compliance > Regulatory watch: reads the official notice lists, keeps new notices, and logs every run.
// Called by the daily schedule (header x-cron-key, kept in hub_reg_config) or by a signed-in owner pressing "Scan now".
// Nothing is invented: a source that cannot be read is logged as failed, and no records are made up.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseCdscoTable, parseDgftTable, classify, fingerprint } from "./parsers.js";
import { buildDigest, digestDue } from "./digest.js";

const ALLOWED_ORIGINS = ["https://hub.velite.in"];
const KEEP_DAYS = 400;                       // older notices are not imported
const DGFT_KIND: Record<string, string> = { dgft_notifications: "notification", dgft_public_notices: "notice", dgft_circulars: "circular", dgft_trade_notices: "trade" };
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

  let body: { source?: string; action?: string; test?: boolean; dry?: boolean } = {};
  try { body = await req.json(); } catch { /* no body is fine */ }
  if (body.action === "digest") return await sendDigest(req, admin, by, !!body.test, !!body.dry);
  const { data: sources } = await admin.from("hub_reg_sources").select("*").eq("active", true).in("kind", ["cdsco_table", "dgft_table"]).order("sort");
  const todo = (sources ?? []).filter((s: { id: string }) => !body.source || s.id === body.source);
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);

  const results = await Promise.all(todo.map(async (s: { id: string; url: string; kind: string }) => {
    const t0 = Date.now(); let ok = false, found = 0, added = 0, error: string | null = null;
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 45000);
      const r = await fetch(s.url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": UA, Accept: "text/html" } });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`The site answered ${r.status}`);
      const dgft = s.kind === "dgft_table";
      const html = await r.text();
      const items = (dgft ? parseDgftTable(html, new URL(s.url).origin) : parseCdscoTable(html, new URL(s.url).origin)) as { title: string; date: string; url: string | null; number?: string | null }[];
      if (!items.length) throw new Error("No notices found on the page. The page may have changed, so the reader needs checking.");
      found = items.length;
      const fresh = items.filter((i: { date: string }) => i.date >= cutoff);
      const rows = fresh.map((i) => {
        const c = classify(i.title, dgft ? { skipTags: ["Export / import"] } : {});
        return { source_id: s.id, fingerprint: fingerprint(s.id, i), title: i.title, url: i.url, doc_no: dgft ? (i.number ?? null) : c.docNo, published_on: i.date, doc_kind: dgft ? (DGFT_KIND[s.id] ?? "notice") : c.docType,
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

// Email digest: new notices to review, Compliance items made from notices, and sources that could not be read.
// Sent only to the addresses an owner typed in Regulatory watch > Email digest. Off until they do.
async function sendDigest(req: Request, admin: ReturnType<typeof createClient>, by: string, test: boolean, dry: boolean) {
  if ((test || dry) && by === "schedule") return reply(req, 403, { error: "Not allowed" });
  const { data: st } = await admin.from("hub_reg_settings").select("*").eq("id", 1).maybeSingle();
  if (!st) return reply(req, 200, { skipped: "no settings" });
  if (!test && !dry && !digestDue({ mode: st.digest_mode, lastAt: st.last_digest_at })) return reply(req, 200, { skipped: "not due" });
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const since = test || dry ? new Date(Date.now() - 30 * 86400000).toISOString() : (st.last_digest_at ?? new Date(Date.now() - 14 * 86400000).toISOString());
  const levels = st.min_relevance === "high" ? ["high"] : ["high", "medium"];
  const { data: newItems } = await admin.from("hub_reg_updates").select("title,url,published_on,doc_kind,relevance,tags,firms").eq("status", "new").in("relevance", levels).gt("found_at", since).order("published_on", { ascending: false }).limit(60);
  const horizon = new Date(Date.now() + 330 * 60000 + 30 * 86400000).toISOString().slice(0, 10);
  const { data: dl } = await admin.from("hub_cmp_items").select("period_label,due_date,firm_id").in("code", ["RW01", "RW02"]).in("status", ["pending", "in_progress"]).is("deleted_at", null).lte("due_date", horizon).order("due_date");
  const { data: bad } = await admin.from("hub_reg_sources").select("name,last_error").eq("active", true).eq("last_status", "failed");
  const dg = buildDigest({ newItems: newItems ?? [], deadlines: (dl ?? []).map((d: { period_label: string; due_date: string; firm_id: string }) => ({ label: d.period_label, due_date: d.due_date, firm_id: d.firm_id })),
    failed: (bad ?? []).map((b: { name: string; last_error: string | null }) => ({ name: b.name, error: b.last_error ?? "" })), mode: st.digest_mode === "off" ? "daily" : st.digest_mode, today });
  if (!dg) return reply(req, 200, { skipped: "nothing to report" });
  if (dry) return reply(req, 200, { dry: true, subject: dg.subject, html: dg.html, to: st.digest_emails });
  if (!st.digest_emails?.length) return reply(req, 400, { error: "Add at least one email address for the digest." });
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return reply(req, 500, { error: "The mail key is not set up (RESEND_API_KEY)." });
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Velite Regulatory Watch <regwatch@velite.in>", to: st.digest_emails, subject: `${test ? "[Test] " : ""}${dg.subject}`, html: dg.html, text: dg.text }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return reply(req, 502, { error: `The mail service said: ${String(j?.message ?? r.status).slice(0, 200)}` });
  if (!test) await admin.from("hub_reg_settings").update({ last_digest_at: new Date().toISOString() }).eq("id", 1);
  console.log("reg-watch digest sent", dg.count, "notices to", st.digest_emails.length, "recipients", test ? "(test)" : "");
  return reply(req, 200, { sent: st.digest_emails.length, notices: dg.count });
}
