import QuoteInsights from "../components/QuoteInsights";
import QuoteGst from "../components/QuoteGst";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, toast } from "../lib/data";
import { QuoteList, Customers, ItemList, Load } from "../components/QuoteParts";
import { Requests, CancelledRequests, NewQuote, QuoteSettings } from "../components/QuoteRequests";
import { RepeatQuote, RepeatHistory, BomGaps, BrandLinks } from "../components/QuoteRepeat";

// Quotes: its own tab. Staff start a quote request; approvers see the BOM cost and earlier prices, set the price and approve; then the quote is shared as a PDF.
// The older quotes made in Zoho Invoice stay here as history.
export default function Quotes() {
  const { canQuotes, canGst } = useData();
  // Accounts people ticked only for GST see just the HSN & GST list
  return canQuotes ? <QuotesFull /> : canGst ? <div><h2>HSN &amp; GST rates</h2><QuoteGst canEdit /></div> : null;
}
function QuotesFull() {
  const { isOwner, me, canTpo, canGst, tpoParties, tpoOrders } = useData();
  const isApprover = isOwner || !!me.quotes_admin;
  const [view, setView] = useState("requests"); const [prefill, setPrefill] = useState(null);
  // Arriving from a Third-Party order: open Repeat quote filled in from that order, or open the request already made for it.
  useEffect(() => { try { const raw = sessionStorage.getItem("zq_prefill"); if (!raw) return; sessionStorage.removeItem("zq_prefill"); const p = JSON.parse(raw); if (p.open) { setFocusId(p.open); setView("requests"); } else if (p.order_id) { setPrefill(p); setView("repeat"); } } catch { /* ignore */ } }, []); // eslint-disable-line
  const requests = useTable("zq_requests", { order: "created_at", ascending: false });
  // The Zoho history (816 quotes, 1,379 lines) is large: it loads only when a screen needs it (its own screens, Insights, or pricing a waiting request).
  const waiting = requests.rows.filter((r) => r.status === "requested").length;
  const needHist = view === "quotes" || view === "items" || view === "insights" || (isApprover && waiting > 0);
  const quotes = useTable("zq_quotes", { order: "quote_date", ascending: false, enabled: needHist });
  const hist = useTable("zq_quote_lines", { order: "line_no", ascending: true, enabled: needHist });
  const contacts = useTable("zq_contacts", { order: "display_name", ascending: true });
  const items = useTable("zq_items", { order: "name", ascending: true, enabled: view === "items" });
  const lines = useTable("zq_request_lines", { order: "line_no", ascending: true });
  const prices = useTable("zq_line_prices", { order: "set_at" });
  const lineCosts = useTable("zq_line_costs", { order: "set_at", enabled: isApprover }); // cost and build-up of approved prices: approvers only
  const events = useTable("zq_events", { order: "at" });
  const companies = useTable("zq_companies", { order: "sort", ascending: true });
  const terms = useTable("zq_terms", { order: "sort", ascending: true });
  const [parties, setParties] = useState([]); const [catalog, setCatalog] = useState(null); const [cd, setCd] = useState({ costs: [], rates: {}, purchase: {}, sell: {}, purchaseRates: {}, purchaseItems: [] });
  const [focusId, setFocusId] = useState(null);
  const [cnt, setCnt] = useState({ q: 0, i: 0 });
  const loadMore = useCallback(async () => {
    Promise.all([supabase.from("zq_quotes").select("quote_number", { count: "exact", head: true }), supabase.from("zq_items").select("name", { count: "exact", head: true })]).then(([a, b]) => setCnt({ q: a.count || 0, i: b.count || 0 }));
    const [p, c] = await Promise.all([supabase.rpc("zq_parties"), supabase.rpc("zq_catalog")]); setParties(p.data || []); setCatalog(c.data && c.data.approvals ? c.data : null);
    if (isApprover) { const k = await supabase.rpc("zq_cost_data"); if (k.data?.costs) setCd({ costs: k.data.costs, rates: k.data.rates || {}, purchase: k.data.purchase || {}, sell: k.data.sell || {}, purchaseRates: k.data.purchase_rates || {}, purchaseItems: k.data.purchase_items || [] }); }
  }, [isApprover]);
  useEffect(() => { loadMore(); }, [loadMore]);
  // Copy the BOM app's data now (formulas, approvals, prices): when this page opens, and on demand. Quiet if it fails; the schedule also does it every 5 minutes.
  const refreshBom = useCallback(async (loud) => {
    const { data, error } = await supabase.functions.invoke("bom-sync", { method: "POST", body: {} });
    if (error || !data?.ok) { if (loud) toast("Could not refresh from the BOM app right now.", "err"); return; }
    loadMore(); if (loud) toast("BOM data refreshed");
  }, [loadMore]);
  useEffect(() => { const last = Number(window.__bomSyncAt || 0); if (Date.now() - last < 120000) return; window.__bomSyncAt = Date.now(); refreshBom(false); }, []); // eslint-disable-line
  const reloadAll = () => { for (const t of [quotes, hist, contacts, items, requests, lines, prices, lineCosts, events, companies, terms]) t.reload(); loadMore(); };
  // earlier quotes joined to their customer, for the "earlier prices" box (approvers only)
  const history = useMemo(() => { if (!isApprover) return []; const qm = Object.fromEntries(quotes.rows.map((q) => [q.quote_number, q])); return hist.rows.map((l) => ({ ...l, quote_date: qm[l.quote_number]?.quote_date, customer_name: qm[l.quote_number]?.customer_name, zoho_customer_id: qm[l.quote_number]?.zoho_customer_id })); }, [isApprover, hist.rows, quotes.rows]);
  const d = { isOwner, isApprover, me, canTpo, tpoParties, tpoOrders, openRequest: (id) => { setFocusId(id); setView("requests"); }, requests, lines, prices, lineCosts, events, companies, terms, contacts: contacts.rows, catalog, costs: cd.costs, rates: cd.rates, purchase: cd.purchase, sell: cd.sell, purchaseRates: cd.purchaseRates, purchaseItems: cd.purchaseItems, history, reloadAll, refreshBom: () => refreshBom(true) };
  const NAV = [["requests", "📋", "Quote requests", waiting || null], ["new", "➕", "New quote"], ["repeat", "🔁", "Repeat quote"], ["repeathist", "🗂", "Repeat quotes record"], ["cancelled", "🚫", "Cancelled requests"], ["bomgaps", "🧪", "BOM items to fix"], ["brandlinks", "🔗", "Link BOM brands to parties"], ["gst", "🧾", "HSN & GST rates"], ["_h", "History from Zoho"], ["quotes", "📑", "Old quotes", quotes.rows.length || cnt.q], ["customers", "🤝", "Customers", contacts.rows.length], ["items", "🧴", "Items", items.rows.length || cnt.i], ...(isApprover ? [["_i", "Insights"], ["insights", "📊", "How quotes are going"]] : []), ["_s", "Setup"], ["settings", "⚙️", "Companies and terms"], ...(isOwner ? [["load", "⬆️", "Load from Zoho files"]] : [])];
  const SUB = { gst: "The HSN number and GST rate of every product, confirmed once by Accounts", requests: isApprover ? "Open a request to see the BOM cost and earlier prices, then set the price and approve" : "Your quote requests and their prices once approved", repeat: "Existing party, existing rate: apply for the owners' approval", bomgaps: "BOM formulas that cannot be quoted yet, and brands with no party", brandlinks: "Which party each BOM brand owner belongs to (confirm once)", repeathist: "Every repeat quote with who applied and who approved", new: "Ask for a quote. The approver sets the price", quotes: "Quotes made in Zoho Invoice, with their products, GST and terms", customers: "Zoho customers, linked to your Third-Party parties", items: "Products with HSN, pack size and packing-cost notes", insights: "Speed, results and prices, from the Hub and from the Zoho history", settings: "Who issues the quote and the terms printed on it", load: "Load or refresh the history from the Zoho export files" };
  return (
    <div className="nx nx-ind" data-area="quotes">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">📑</span><div><b>Quotes</b><small>Enquiry to client</small></div></div>
        {NAV.map((n) => n.length === 2 ? <div key={n[0]} className="nx-sec">{n[1]}</div> : <button key={n[0]} className={`nx-link${view === n[0] ? " on" : ""}`} onClick={() => setView(n[0])}><span>{n[1]}</span>{n[2]}{n[3] != null && <em>{n[3]}</em>}</button>)}
        <div className="nx-side-foot">{isApprover ? "You approve prices." : "The approver sets the price."}</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{NAV.find((n) => n[0] === view)?.[2]}</h2><p>{SUB[view]}</p></div></div>
        {view === "requests" ? <Requests d={d} focus={focusId} onFocused={() => setFocusId(null)} />
          : view === "new" ? <NewQuote d={d} onDone={() => setView("requests")} />
          : view === "repeat" ? <RepeatQuote d={d} prefill={prefill} onDone={() => { setPrefill(null); setView("requests"); }} />
          : view === "bomgaps" ? <BomGaps />
          : view === "brandlinks" ? <BrandLinks d={d} />
          : view === "repeathist" ? <RepeatHistory d={d} />
          : view === "cancelled" ? <CancelledRequests d={d} />
          : view === "gst" ? <QuoteGst canEdit={canGst} />
          : view === "settings" ? <QuoteSettings d={d} />
          : view === "insights" && isApprover ? <QuoteInsights d={d} quotes={quotes.rows} />
          : view === "quotes" ? <QuoteList quotes={quotes} lines={hist} parties={parties} />
          : view === "customers" ? <Customers contacts={contacts} quotes={quotes.rows} parties={parties} reload={reloadAll} isOwner={isOwner} />
          : view === "items" ? <ItemList items={items} />
          : <Load reload={reloadAll} counts={[quotes.rows.length || cnt.q, contacts.rows.length, items.rows.length]} />}
      </div>
    </div>
  );
}
