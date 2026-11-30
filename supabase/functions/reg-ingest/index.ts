// Velite Hub, Regulatory watch: receives notices read by an outside job (today: the BIS browser job on GitHub Actions) and keeps them.
// The job proves itself with the header x-ingest-key (kept in the private table hub_reg_config). Nothing is invented: a failed read is stored as a failure.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { classifyBis } from "./parsers.js";
import { fixText } from "./text.js";

const SOURCES: Record<string, { kind: string }> = { bis: { kind: "draft" } };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const str = (v: unknown, n: number) => (typeof v === "string" ? fixText(v).slice(0, n) : "");
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405, { error: "Use POST" });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
  const key = req.headers.get("x-ingest-key") ?? "";
  const { data: cfg } = await admin.from("hub_reg_config").select("value").eq("key", "ingest_key").maybeSingle();
  if (!key || !cfg || cfg.value !== key) return reply(401, { error: "Not allowed" });

  let b: { source?: string; items?: unknown[]; error?: string; total?: number; problems?: string[]; final?: boolean };
  try { b = await req.json(); } catch { return reply(400, { error: "Bad request" }); }
  const source = String(b.source ?? ""); if (!SOURCES[source]) return reply(400, { error: "Unknown source" });
  const now = new Date().toISOString();

  // the job could not read the page: record the failure, add nothing
  if (b.error) {
    await admin.from("hub_reg_runs").insert({ source_id: source, ok: false, found: 0, new_count: 0, error: str(b.error, 300), ms: 0 });
    await admin.from("hub_reg_sources").update({ last_run_at: now, last_status: "failed", last_error: str(b.error, 300) }).eq("id", source);
    return reply(200, { recorded: "failure" });
  }
  const raw = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
  if (!raw.length) return reply(400, { error: "No items" });
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const rows = raw.map((x) => {
    const i = x as Record<string, unknown>;
    const docNo = str(i.doc_no, 60), title = str(i.title, 400), committee = str(i.committee, 160);
    if (!docNo || !title) return null;
    const c = classifyBis(title, committee);
    return { source_id: source, fingerprint: `${source}|${docNo.toLowerCase()}|${title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120)}`,
      title: `${docNo}: ${title}`, url: str(i.url, 500).startsWith("https://standards.bis.gov.in/") ? str(i.url, 500) : null, doc_no: docNo, published_on: today, doc_kind: "draft",
      comment_by: day(i.comment_by), relevance: c.relevance, score: c.score, tags: [...c.tags, ...(committee ? [committee.slice(0, 60)] : [])].slice(0, 6), firms: c.firms,
      status: c.relevance === "high" || c.relevance === "medium" ? "new" : "hidden" };
  }).filter((r): r is NonNullable<typeof r> => !!r);

  const { data: have } = await admin.from("hub_reg_updates").select("fingerprint,comment_by").eq("source_id", source);
  const known = new Map((have ?? []).map((h: { fingerprint: string; comment_by: string | null }) => [h.fingerprint, h.comment_by]));
  const fresh = rows.filter((r) => !known.has(r.fingerprint));
  for (let k = 0; k < fresh.length; k += 100) {
    const { error } = await admin.from("hub_reg_updates").upsert(fresh.slice(k, k + 100), { onConflict: "fingerprint", ignoreDuplicates: true });
    if (error) return reply(500, { error: error.message });
  }
  // a comment deadline that BIS has moved is updated; nothing else on an existing notice is touched
  let moved = 0;
  for (const r of rows) if (known.has(r.fingerprint) && r.comment_by && known.get(r.fingerprint) !== r.comment_by) { await admin.from("hub_reg_updates").update({ comment_by: r.comment_by }).eq("fingerprint", r.fingerprint); moved++; }

  const problems = Array.isArray(b.problems) ? b.problems.map((p) => str(p, 120)).filter(Boolean).slice(0, 5) : [];
  if (b.final !== false) {
    await admin.from("hub_reg_runs").insert({ source_id: source, ok: true, found: Number(b.total) || rows.length, new_count: fresh.length, error: problems.length ? problems.join("; ").slice(0, 300) : null, ms: 0 });
    await admin.from("hub_reg_sources").update({ last_run_at: now, last_ok_at: now, last_status: "ok", last_error: problems.length ? `Partly read: ${problems.join("; ").slice(0, 250)}` : null, last_count: Number(b.total) || rows.length }).eq("id", source);
  }
  console.log("reg-ingest", source, "received", rows.length, "new", fresh.length, "deadline moved", moved);
  return reply(200, { received: rows.length, new: fresh.length, deadlineMoved: moved });
});
