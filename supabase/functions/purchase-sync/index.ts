// Copies the packing material names from the Purchase app into Hub's packing material master (printed / unprinted tagged).
// The key lives only in Supabase secrets (PURCHASE_EXPORT_KEY here, PACKING_EXPORT_KEY in the Purchase project); never in the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: CORS });

// --- same rules as src/lib/packingRules.js ---
const PRINTED = ["carton", "label", "tube", "insert", "hologram", "sticker", "box", "leaflet", "sleeve"];
const ORDER = ["bottle", "jar", "cap", "pump", "dropper", "plug", "tray", "tube", "carton", "label", "insert", "hologram", "sticker", "box", "leaflet", "sleeve", "brush", "tape", "lid"];
const cleanName = (s: unknown) => String(s || "").replace(/\s+/g, " ").trim();
const has = (name: string, w: string) => (w === "box" ? /(^|[^A-Z])BOX\b|_BOX\b/i.test(name) : new RegExp(`\\b${w}s?\\b`, "i").test(name));
function classify(name: unknown, itemType: string) {
  const n = cleanName(name);
  if (!n || /^formula\b/i.test(n)) return null;
  const first = n.split(/[\s_-]+/)[0].toLowerCase().replace(/[^a-z]/g, "");
  let type: string | null = ORDER.find((w) => first === w || first === w + "s") || null;
  if (!type && /^[A-Za-z]_BOX/i.test(n)) type = "box";
  if (!type && /^product\s+(tray|insert)/i.test(n)) type = /^product\s+tray/i.test(n) ? "tray" : "insert";
  if (!type && itemType !== "Others") type = ORDER.find((w) => has(n, w)) || null;
  if (!type && itemType !== "Others" && /brush/i.test(n)) type = "brush";
  if (!type) return null;
  return { type: type[0].toUpperCase() + type.slice(1), kind: PRINTED.includes(type) ? "Printed" : "Unprinted" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const key = Deno.env.get("PURCHASE_EXPORT_KEY"), src = Deno.env.get("PURCHASE_EXPORT_URL") || "https://vcwrjwjudaaqionetnez.supabase.co/functions/v1/packing-export";
    if (!key) return reply(500, { error: "PURCHASE_EXPORT_KEY is not set in Supabase (Edge Functions → Secrets)." });

    const auth = req.headers.get("Authorization") || "";
    const asUser = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const who = await asUser.auth.getUser();
    if (who.error || !who.data.user) return reply(401, { error: "Please sign in again." });
    const ok = await asUser.rpc("hub_can_tpo");
    if (ok.error || ok.data !== true) return reply(403, { error: "No access to Third-Party Orders." });

    // {"stock_only": true}: refresh names and stock only, skip the photos (fast; used by the readiness check every few minutes)
    const stockOnly = (await req.json().catch(() => ({})))?.stock_only === true;
    const r = await fetch(src, { headers: { "x-export-key": key } });
    if (r.status === 401) return reply(502, { error: "The Purchase app refused the key. PURCHASE_EXPORT_KEY here must equal PACKING_EXPORT_KEY there." });
    if (!r.ok) return reply(502, { error: `The Purchase app answered ${r.status}.` });
    const d = await r.json();
    if (!Array.isArray(d.items)) return reply(502, { error: "The Purchase app sent something that is not a list." });

    const now = new Date().toISOString(), seen = new Map<string, any>(); let skipped = 0;
    for (const it of d.items) {
      const c = classify(it.name, it.item_type);
      if (!c) { skipped++; continue; }
      const k = cleanName(it.name).toUpperCase();
      // the same item is listed once per company: add the stock of all of them
      if (!seen.has(k)) seen.set(k, { purchase_key: k, material_name: cleanName(it.name), material_type: c.type, print_kind: c.kind, unit: it.unit || "Pcs", stock_qty: 0, source: "purchase", is_active: true, synced_at: now });
      seen.get(k).stock_qty += Number(it.stock || 0);
      const row = seen.get(k);
      // latest purchase-order rate (before GST); the same item in two companies keeps the newer one
      if (it.last_rate != null && it.last_rate_date && Number(it.last_rate) > 0 && (!row._rate || String(it.last_rate_date) > row._rate.date)) row._rate = { rate: Number(it.last_rate), date: String(it.last_rate_date).slice(0, 10) };
      if (it.photo_url && it.photo_path && !row._photo) row._photo = { src: it.photo_path, url: it.photo_url };
    }
    const all = [...seen.values()];
    const photos = all.filter((x) => x._photo).map((x) => ({ key: x.purchase_key, ...x._photo }));
    const rateRows = all.filter((x) => x._rate).map((x) => ({ purchase_key: x.purchase_key, rate: x._rate.rate, rate_date: x._rate.date }));
    const rows = all.map(({ _photo, _rate, ...rest }) => rest);
    if (rows.length < 100) return reply(502, { error: `Only ${rows.length} packing items came through; nothing was changed.` });

    const db = createClient(url, svc);
    // Only rows that changed are written (the full list is ~2,500 rows; rewriting all of it every few minutes overloaded the database).
    const ex = new Map<string, any>();
    for (let from = 0; ; from += 1000) {
      const g = await db.from("tpo_packing_materials").select("purchase_key,material_name,material_type,print_kind,unit,stock_qty,is_active").eq("source", "purchase").not("purchase_key", "is", null).range(from, from + 999);
      if (g.error) return reply(500, { error: g.error.message });
      for (const x of g.data || []) ex.set(x.purchase_key, x);
      if (!g.data || g.data.length < 1000) break;
    }
    const changed = rows.filter((r) => { const e = ex.get(r.purchase_key); return !e || !e.is_active || Number(e.stock_qty) !== Number(r.stock_qty) || e.material_name !== r.material_name || e.material_type !== r.material_type || e.print_kind !== r.print_kind || (e.unit || "Pcs") !== r.unit; });
    for (let i = 0; i < changed.length; i += 200) {
      const w = await db.from("tpo_packing_materials").upsert(changed.slice(i, i + 200), { onConflict: "purchase_key" });
      if (w.error) return reply(500, { error: w.error.message });
    }
    // "stock as of" on screen is the newest synced_at: stamp one row so it moves even when no stock changed
    await db.from("tpo_packing_materials").update({ synced_at: now }).eq("purchase_key", rows[0].purchase_key);
    // items that disappeared from the Purchase app are switched off (not deleted)
    const gone = [...ex.values()].filter((e) => e.is_active && !seen.has(e.purchase_key)).map((e) => e.purchase_key);
    for (let i = 0; i < gone.length; i += 200) await db.from("tpo_packing_materials").update({ is_active: false, synced_at: now }).in("purchase_key", gone.slice(i, i + 200));
    const off = { data: gone };

    // latest purchase rates go to their own table (only Quotes approvers can read it); a failure here never stops the stock sync
    let ratesChanged = 0;
    try {
      const er = new Map<string, any>();
      for (let from = 0; ; from += 1000) {
        const g = await db.from("tpo_packing_rates").select("purchase_key,rate,rate_date").range(from, from + 999);
        if (g.error) throw new Error(g.error.message);
        for (const x of g.data || []) er.set(x.purchase_key, x);
        if (!g.data || g.data.length < 1000) break;
      }
      const rc = rateRows.filter((r) => { const e = er.get(r.purchase_key); return !e || Number(e.rate) !== r.rate || String(e.rate_date).slice(0, 10) !== r.rate_date; });
      for (let i = 0; i < rc.length; i += 200) {
        const w = await db.from("tpo_packing_rates").upsert(rc.slice(i, i + 200).map((r) => ({ ...r, synced_at: now })), { onConflict: "purchase_key" });
        if (w.error) throw new Error(w.error.message);
      }
      ratesChanged = rc.length;
    } catch (e) { console.log("purchase rates not saved:", String((e as Error)?.message || e)); }

    // Velite Sciences items that Healthcare / Pharmaceuticals do not have: name, type and latest rate only, kept apart for Quotes (never touches the stock list); a failure here never stops the stock sync
    let sciencesItems = 0;
    try {
      if (Array.isArray(d.sciences_items)) {
        const sci = new Map<string, any>();
        for (const it of d.sciences_items) {
          const c = classify(it.name, it.item_type); if (!c) continue;
          const k = cleanName(it.name).toUpperCase(); if (seen.has(k) || sci.has(k)) continue;
          sci.set(k, { purchase_key: k, material_name: cleanName(it.name), material_type: c.type, print_kind: c.kind, unit: it.unit || "Pcs",
            rate: it.last_rate != null && Number(it.last_rate) > 0 ? Number(it.last_rate) : null, rate_date: it.last_rate != null && it.last_rate_date ? String(it.last_rate_date).slice(0, 10) : null, synced_at: now });
        }
        const list = [...sci.values()];
        if (list.length) {
          for (let i = 0; i < list.length; i += 200) { const w = await db.from("zq_sciences_packing").upsert(list.slice(i, i + 200), { onConflict: "purchase_key" }); if (w.error) throw new Error(w.error.message); }
          await db.from("zq_sciences_packing").delete().lt("synced_at", now);
        }
        sciencesItems = list.length;
      }
    } catch (e) { console.log("sciences items not saved:", String((e as Error)?.message || e)); }

    if (stockOnly) return reply(200, { ok: true, stock_only: true, items: rows.length, changed: changed.length, rates_changed: ratesChanged, sciences_items: sciencesItems, switched_off: off.data?.length || 0, at: now });

    // photos: copy new or changed ones into Hub's private bucket (a few minutes of work at most per refresh)
    const have = new Map<string, string>();
    for (let from = 0; ; from += 1000) {
      const g = await db.from("tpo_packing_materials").select("purchase_key,photo_src").not("photo_src", "is", null).range(from, from + 999);
      for (const x of g.data || []) have.set(x.purchase_key, x.photo_src);
      if (!g.data || g.data.length < 1000) break;
    }
    const todo = photos.filter((p) => have.get(p.key) !== p.src);
    const t0 = Date.now(); let copied = 0, failed = 0, idx = 0;
    const worker = async () => {
      while (Date.now() - t0 < 100000) {
        const p = todo[idx++]; if (!p) return;
        try {
          const img = await fetch(p.url);
          const type = (img.headers.get("content-type") || "").split(";")[0];
          if (!img.ok || !/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) { failed++; continue; }
          const buf = new Uint8Array(await img.arrayBuffer());
          if (buf.length > 5 * 1024 * 1024) { failed++; continue; }
          const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(p.key)))).map((b) => b.toString(16).padStart(2, "0")).join("");
          const path = `${h}.${type.split("/")[1].replace("jpeg", "jpg")}`;
          const up = await db.storage.from("packing-photos").upload(path, buf, { contentType: type, upsert: true });
          if (up.error) { failed++; continue; }
          const u = await db.from("tpo_packing_materials").update({ photo_path: path, photo_src: p.src }).eq("purchase_key", p.key);
          if (u.error) failed++; else copied++;
        } catch { failed++; }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const remaining = Math.max(0, todo.length - Math.min(idx, todo.length));
    return reply(200, { ok: true, photos_copied: copied, photos_failed: failed, photos_remaining: remaining, items: rows.length, sciences_items: sciencesItems, added: rows.filter((r) => !ex.has(r.purchase_key)).length, switched_off: off.data?.length || 0, left_out: skipped, in_stock: rows.filter((x) => x.stock_qty > 0).length, printed: rows.filter((x) => x.print_kind === "Printed").length, unprinted: rows.filter((x) => x.print_kind === "Unprinted").length });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message || e) });
  }
});
