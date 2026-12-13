import QuoteInsights from "../components/QuoteInsights";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable } from "../lib/data";
import { QuoteList, Customers, ItemList, Load } from "../components/QuoteParts";
import { Requests, NewQuote, QuoteSettings } from "../components/QuoteRequests";

// Quotes: its own tab. Staff start a quote request; approvers see the BOM cost and earlier prices, set the price and approve; then the quote is shared as a PDF.
// The older quotes made in Zoho Invoice stay here as history.
export default function Quotes() {
  const { isOwner, me, canTpo, tpoParties, tpoOrders } = useData();
  const isApprover = isOwner || !!me.quotes_admin;
  const quotes = useTable("zq_quotes", { order: "quote_date", ascending: false });
  const hist = useTable("zq_quote_lines", { order: "line_no", ascending: true });
  const contacts = useTable("zq_contacts", { order: "display_name", ascending: true });
  const items = useTable("zq_items", { order: "name", ascending: true });
  const requests = useTable("zq_requests", { order: "created_at", ascending: false });
  const lines = useTable("zq_request_lines", { order: "line_no", ascending: true });
  const prices = useTable("zq_line_prices", { order: "set_at" });
  const events = useTable("zq_events", { order: "at" });
  const companies = useTable("zq_companies", { order: "sort", ascending: true });
  const terms = useTable("zq_terms", { order: "sort", ascending: true });
  const [parties, setParties] = useState([]); const [catalog, setCatalog] = useState(null); const [cd, setCd] = useState({ costs: [], rates: {}, purchase: {}, sell: {}, purchaseRates: {}, purchaseItems: [] });
  const loadMore = useCallback(async () => {
    const [p, c] = await Promise.all([supabase.rpc("zq_parties"), supabase.rpc("zq_catalog")]); setParties(p.data || []); setCatalog(c.data && c.data.approvals ? c.data : null);
    if (isApprover) { const k = await supabase.rpc("zq_cost_data"); if (k.data?.costs) setCd({ costs: k.data.costs, rates: k.data.rates || {}, purchase: k.data.purchase || {}, sell: k.data.sell || {}, purchaseRates: k.data.purchase_rates || {}, purchaseItems: k.data.purchase_items || [] }); }
  }, [isApprover]);
  useEffect(() => { loadMore(); }, [loadMore]);
  const [view, setView] = useState("requests");
  const reloadAll = () => { for (const t of [quotes, hist, contacts, items, requests, lines, prices, events, companies, terms]) t.reload(); loadMore(); };
  // earlier quotes joined to their customer, for the "earlier prices" box (approvers only)
  const history = useMemo(() => { if (!isApprover) return []; const qm = Object.fromEntries(quotes.rows.map((q) => [q.quote_number, q])); return hist.rows.map((l) => ({ ...l, quote_date: qm[l.quote_number]?.quote_date, customer_name: qm[l.quote_number]?.customer_name, zoho_customer_id: qm[l.quote_number]?.zoho_customer_id })); }, [isApprover, hist.rows, quotes.rows]);
  const d = { isOwner, isApprover, me, canTpo, tpoParties, tpoOrders, requests, lines, prices, events, companies, terms, contacts: contacts.rows, catalog, costs: cd.costs, rates: cd.rates, purchase: cd.purchase, sell: cd.sell, purchaseRates: cd.purchaseRates, purchaseItems: cd.purchaseItems, history, reloadAll };
  const waiting = requests.rows.filter((r) => r.status === "requested").length;
  const NAV = [["requests", "📋", "Quote requests", waiting || null], ["new", "➕", "New quote"], ["_h", "History from Zoho"], ["quotes", "📑", "Old quotes", quotes.rows.length], ["customers", "🤝", "Customers", contacts.rows.length], ["items", "🧴", "Items", items.rows.length], ...(isApprover ? [["_i", "Insights"], ["insights", "📊", "How quotes are going"]] : []), ["_s", "Setup"], ["settings", "⚙️", "Companies and terms"], ...(isOwner ? [["load", "⬆️", "Load from Zoho files"]] : [])];
  const SUB = { requests: isApprover ? "Open a request to see the BOM cost and earlier prices, then set the price and approve" : "Your quote requests and their prices once approved", new: "Ask for a quote. The approver sets the price", quotes: "Quotes made in Zoho Invoice, with their products, GST and terms", customers: "Zoho customers, linked to your Third-Party parties", items: "Products with HSN, pack size and packing-cost notes", insights: "Speed, results and prices, from the Hub and from the Zoho history", settings: "Who issues the quote and the terms printed on it", load: "Load or refresh the history from the Zoho export files" };
  return (
    <div className="nx nx-ind" data-area="quotes">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">📑</span><div><b>Quotes</b><small>Enquiry to client</small></div></div>
        {NAV.map((n) => n.length === 2 ? <div key={n[0]} className="nx-sec">{n[1]}</div> : <button key={n[0]} className={`nx-link${view === n[0] ? " on" : ""}`} onClick={() => setView(n[0])}><span>{n[1]}</span>{n[2]}{n[3] != null && <em>{n[3]}</em>}</button>)}
        <div className="nx-side-foot">{isApprover ? "You approve prices." : "The approver sets the price."}</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{NAV.find((n) => n[0] === view)?.[2]}</h2><p>{SUB[view]}</p></div></div>
        {view === "requests" ? <Requests d={d} />
          : view === "new" ? <NewQuote d={d} onDone={() => setView("requests")} />
          : view === "settings" ? <QuoteSettings d={d} />
          : view === "insights" && isApprover ? <QuoteInsights d={d} quotes={quotes.rows} />
          : view === "quotes" ? <QuoteList quotes={quotes} lines={hist} parties={parties} />
          : view === "customers" ? <Customers contacts={contacts} quotes={quotes.rows} parties={parties} reload={reloadAll} isOwner={isOwner} />
          : view === "items" ? <ItemList items={items} />
          : <Load reload={reloadAll} counts={[quotes.rows.length, contacts.rows.length, items.rows.length]} />}
      </div>
    </div>
  );
}
