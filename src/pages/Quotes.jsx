import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable } from "../lib/data";
import { QuoteList, Customers, ItemList, Load } from "../components/QuoteParts";

// Quotes: its own tab. Today it holds the quote history from Zoho Invoice, the customers (linked to Third-Party parties) and the items.
export default function Quotes() {
  const { isOwner } = useData();
  const quotes = useTable("zq_quotes", { order: "quote_date", ascending: false });
  const lines = useTable("zq_quote_lines", { order: "line_no", ascending: true });
  const contacts = useTable("zq_contacts", { order: "display_name", ascending: true });
  const items = useTable("zq_items", { order: "name", ascending: true });
  const [parties, setParties] = useState([]);
  const loadParties = useCallback(async () => { const { data } = await supabase.rpc("zq_parties"); setParties(data || []); }, []);
  useEffect(() => { loadParties(); }, [loadParties]);
  const [view, setView] = useState("quotes");
  const reloadAll = () => { quotes.reload(); lines.reload(); contacts.reload(); items.reload(); loadParties(); };
  const NAV = [["quotes", "📑", "Quotes", quotes.rows.length], ["customers", "🤝", "Customers", contacts.rows.length], ["items", "🧴", "Items", items.rows.length], ...(isOwner ? [["_o", "Owner"], ["load", "⬆️", "Load from Zoho files"]] : [])];
  const SUB = { quotes: "Quotes made in Zoho Invoice, with their products, GST and terms", customers: "Zoho customers, linked to your Third-Party parties", items: "Products with HSN, pack size and packing-cost notes", load: "Load or refresh the history from the Zoho export files" };
  return (
    <div className="nx nx-ind" data-area="quotes">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">📑</span><div><b>Quotes</b><small>Enquiry to client</small></div></div>
        {NAV.map((n) => n.length === 2 ? <div key={n[0]} className="nx-sec">{n[1]}</div> : <button key={n[0]} className={`nx-link${view === n[0] ? " on" : ""}`} onClick={() => setView(n[0])}><span>{n[1]}</span>{n[2]}{n[3] != null && <em>{n[3]}</em>}</button>)}
        <div className="nx-side-foot">History from Zoho Invoice. New quotes are made here soon.</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{NAV.find((n) => n[0] === view)?.[2]}</h2><p>{SUB[view]}</p></div></div>
        {view === "quotes" ? <QuoteList quotes={quotes} lines={lines} parties={parties} />
          : view === "customers" ? <Customers contacts={contacts} quotes={quotes.rows} parties={parties} reload={reloadAll} isOwner={isOwner} />
          : view === "items" ? <ItemList items={items} />
          : <Load reload={reloadAll} counts={[quotes.rows.length, contacts.rows.length, items.rows.length]} />}
      </div>
    </div>
  );
}
