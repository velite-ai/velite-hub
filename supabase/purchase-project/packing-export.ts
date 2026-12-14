// Read-only list of packing-related item names, their stock in hand, the latest purchase-order rate and a short-lived link to the item photo, for Velite Hub.
// Only Velite Healthcare and Velite Pharmaceuticals items are sent as `items` (Velite Sciences sells all its stock to Healthcare).
// The latest purchase-order rate of an item also considers Velite Sciences Pvt Ltd's orders for an item of the same name: the newest order of the three companies wins.
// `sciences_items` lists the Velite Sciences packing items whose name is not a Healthcare / Pharmaceuticals item: name, category, unit, item type and the latest rate only (no stock, no photo), for Quotes.
// Sends only name, category, unit, item type, stock balance, the photo link and the latest purchase-order rate with its date (before GST; no suppliers or anything else).
// Stock is the Purchase app's live stock (vpm_stock_balance, the stock ledger), the same figure the Items screen shows (Healthcare and Pharmaceuticals only).
// Protected by the secret PACKING_EXPORT_KEY (header x-export-key).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const H = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
const reply = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: H });
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const COMPANIES = ["Velite Healthcare", "Velite Pharmaceuticals"];
const RATE_ONLY = "Velite Sciences Pvt Ltd"; // its orders count for the latest rate; its own items are listed as rate-only `sciences_items`
const TYPES = ["Packing Materials", "Cartons & Labels", "Tubes", "Others"];
const norm = (s: string) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

Deno.serve(async (req) => {
  const key = Deno.env.get("PACKING_EXPORT_KEY");
  const sent = req.headers.get("x-export-key") || "";
  if (!key || !sent || !same(sent, key)) return reply(401, { error: "Not allowed" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const cos = await db.from("companies").select("id,name").in("name", [...COMPANIES, RATE_ONLY]);
  if (cos.error) return reply(500, { error: cos.error.message });
  const listed = (cos.data || []).filter((c: any) => COMPANIES.includes(c.name));
  if (listed.length !== COMPANIES.length) return reply(500, { error: "Could not find both companies in the Purchase app." });
  const ids = listed.map((c: any) => c.id);
  const sciId = (cos.data || []).find((c: any) => c.name === RATE_ONLY)?.id || null;
  const readItems = async (companyIds: string[]) => {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("items").select("id,name,category,unit,item_type,image_url").in("company_id", companyIds).in("item_type", TYPES).order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  };
  // latest purchase-order rate per item (before GST), from orders that are not cancelled or draft
  const latestRates = async (itemIds: string[]) => {
    const lastRate = new Map<string, { rate: number; date: string }>();
    for (let i = 0; i < itemIds.length; i += 150) {
      const chunk = itemIds.slice(i, i + 150);
      const rows: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("po_items").select("item_id,rate,po_id").in("item_id", chunk).gt("rate", 0).order("id").range(from, from + 999);
        if (error) throw new Error(error.message);
        rows.push(...data);
        if (data.length < 1000) break;
      }
      const poIds = [...new Set(rows.map((r) => r.po_id))];
      const po = new Map<string, string>();
      for (let j = 0; j < poIds.length; j += 150) {
        const { data, error } = await db.from("purchase_orders").select("id,po_date,status").in("id", poIds.slice(j, j + 150)).in("status", ["Completed", "Sent", "Partially Received"]);
        if (error) throw new Error(error.message);
        for (const p of data) if (p.po_date) po.set(p.id, p.po_date);
      }
      for (const r of rows) { const d = po.get(r.po_id); if (!d) continue; const cur = lastRate.get(r.item_id); if (!cur || d > cur.date) lastRate.set(r.item_id, { rate: Number(r.rate), date: d }); }
    }
    return lastRate;
  };
  let items: any[]; let lastRate: Map<string, { rate: number; date: string }>;
  const sciRate = new Map<string, { rate: number; date: string }>(); // by item name
  const sciOnly = new Map<string, any>(); // Velite Sciences items with no Healthcare / Pharmaceuticals item of the same name
  try {
    items = await readItems(ids);
    lastRate = await latestRates(items.map((i) => i.id));
    if (sciId) {
      const sci = await readItems([sciId]);
      const r = await latestRates(sci.map((i) => i.id));
      const mine = new Set(items.map((i) => norm(i.name)));
      for (const i of sci) {
        const k = norm(i.name); const x = r.get(i.id);
        if (x) { const cur = sciRate.get(k); if (!cur || x.date > cur.date) sciRate.set(k, x); }
        if (mine.has(k) || !k) continue;
        const e = sciOnly.get(k) || { name: String(i.name).replace(/\s+/g, " ").trim(), category: i.category, unit: i.unit, item_type: i.item_type, last_rate: null, last_rate_date: null };
        if (x && (!e.last_rate_date || x.date > e.last_rate_date)) { e.last_rate = x.rate; e.last_rate_date = x.date; }
        sciOnly.set(k, e);
      }
    }
  } catch (e) { return reply(500, { error: String((e as Error).message || e) }); }
  const bal = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("vpm_stock_balance").select("item_id,balance").in("company_id", ids).order("item_id").range(from, from + 999);
    if (error) return reply(500, { error: error.message });
    for (const r of data) bal.set(r.item_id, (bal.get(r.item_id) || 0) + Number(r.balance || 0));
    if (data.length < 1000) break;
  }
  // photos: private bucket, so hand out links that work for one hour
  const pathOf = (u: string | null) => { const m = String(u || "").match(/\/item-images\/(.+)$/); return m ? decodeURIComponent(m[1]) : null; };
  const paths = [...new Set(items.map((i) => pathOf(i.image_url)).filter(Boolean) as string[])];
  const signed = new Map<string, string>();
  for (let i = 0; i < paths.length; i += 100) {
    const { data } = await db.storage.from("item-images").createSignedUrls(paths.slice(i, i + 100), 3600);
    for (const r of data || []) if (r.signedUrl && r.path) signed.set(r.path, r.signedUrl);
  }
  return reply(200, { exported_at: new Date().toISOString(), companies: COMPANIES, rate_also_from: sciId ? RATE_ONLY : null, sciences_items: [...sciOnly.values()], items: items.map((i) => {
    const p = pathOf(i.image_url);
    let lr = lastRate.get(i.id) || null; const s = sciRate.get(norm(i.name));
    if (s && (!lr || s.date > lr.date)) lr = s; // the newest order of the three companies
    return { name: i.name, category: i.category, unit: i.unit, item_type: i.item_type, stock: bal.get(i.id) ?? 0, last_rate: lr?.rate ?? null, last_rate_date: lr?.date ?? null, photo_path: p, photo_url: p ? signed.get(p) || null : null };
  }) });
});
