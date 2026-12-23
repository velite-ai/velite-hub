// What the Hub already knows a person did on one day (the Indian day, as a UTC range). Each returns a list of short names.
// Everything runs as the signed-in person, so the usual access rules apply: no access means an empty list and the person types the number.
import { supabase } from "../supabase";

const firstWord = (s) => String(s || "").trim();
export const AUTO = {
  tasks_done: async (me, [from, to]) => { const { data } = await supabase.from("hub_tasks").select("title").eq("completed_by_name", me.full_name).is("deleted_at", null).gte("completed_at", from).lt("completed_at", to); return (data || []).map((x) => firstWord(x.title)); },
  mat_received: async (me, [from, to]) => { const { data } = await supabase.from("hub_materials").select("name").eq("received_by_name", me.full_name).is("deleted_at", null).gte("received_at", from).lt("received_at", to); return (data || []).map((x) => firstWord(x.name)); },
  mat_ordered: async (me, [from, to]) => { const { data } = await supabase.from("hub_materials").select("name").eq("ordered_by_name", me.full_name).is("deleted_at", null).gte("ordered_at", from).lt("ordered_at", to); return (data || []).map((x) => firstWord(x.name)); },
  tpo_updated: async (me, [from, to]) => { const { data } = await supabase.from("tpo_orders").select("company_name").eq("updated_by_name", me.full_name).is("deleted_at", null).gte("updated_at", from).lt("updated_at", to); return (data || []).map((x) => firstWord(x.company_name)); },
  tpo_invoices: async (me, [from, to]) => { const { data } = await supabase.from("tpo_orders").select("invoice_no,company_name").eq("updated_by_name", me.full_name).not("invoice_no", "is", null).is("deleted_at", null).gte("updated_at", from).lt("updated_at", to); return (data || []).map((x) => `${x.invoice_no}${x.company_name ? " " + x.company_name : ""}`); },
  batches_entered: async (me, [from, to]) => { const { data } = await supabase.from("hub_batches").select("product_name,batch_no").eq("created_by", me.id).is("deleted_at", null).gte("created_at", from).lt("created_at", to); return (data || []).map((x) => `${x.product_name} ${x.batch_no || ""}`.trim()); },
};
export async function loadAuto(keys, me, range) {
  const out = {}; await Promise.all([...new Set(keys)].map(async (k) => { try { out[k] = AUTO[k] ? await AUTO[k](me, range) : []; } catch { out[k] = []; } })); return out;
}
// product names for the pick-as-you-type box (batches already made in the Hub)
export async function loadProducts() {
  const { data } = await supabase.from("hub_batches").select("product_name").is("deleted_at", null).order("created_at", { ascending: false }).limit(3000);
  const seen = new Set(); const out = [];
  for (const r of data || []) { const n = String(r.product_name || "").trim(); const k = n.toLowerCase(); if (n && !seen.has(k)) { seen.add(k); out.push(n); } }
  return out.sort((a, b) => a.localeCompare(b));
}

// names in the Purchase app's item list (kept in the Hub), once each: offered while typing what was received
export async function loadItems() {
  const PAGE = 1000, page = (i) => supabase.from("hub_pv_items").select("name,item_type").order("name").order("id").range(i * PAGE, i * PAGE + PAGE - 1).then((r) => r.data || []);
  const seen = new Set(), out = [];
  for (let from = 0; from < 20; from += 4) { // four pages at a time
    const got = await Promise.all([0, 1, 2, 3].map((k) => page(from + k)));
    for (const x of got.flat()) { const name = String(x.name || "").replace(/\s+/g, " ").trim(), k = name.toLowerCase(); if (name && !seen.has(k)) { seen.add(k); out.push({ name, type: x.item_type || "" }); } }
    if (got[3].length < PAGE) break;
  }
  return out;
}

import { packLinesFromDay } from "./packReportLines";
export async function loadPackDay(isoDate) {
  const { data, error } = await supabase.rpc("prod_pack_day", { p_date: isoDate });
  return error ? null : packLinesFromDay(data);
}
