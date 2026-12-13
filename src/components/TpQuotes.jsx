import { useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, toast } from "../lib/data";
import { Modal, Empty, SearchBox } from "./ui";
import { readTable, whatIs, contactRows, itemRows, quoteRows, chunks } from "../lib/zqImport";

const inr = (n) => n == null ? "" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const dmy = (d) => d ? d.split("-").reverse().join("-") : "";
const OUT = { never_sent: ["Never sent", "#94a3b8"], unknown: ["Sent, result not recorded", "#2563eb"], open: ["Open", "#0d9488"], accepted: ["Accepted", "#16a34a"], lost: ["Lost", "#dc2626"], expired: ["Expired", "#b45309"] };

// Quotes history (Phase 1): the quotes made in Zoho Invoice, their customers and items, linked to the Third-Party parties. Read-only; making new quotes comes next.
export default function TpQuotes() {
  const { isOwner, tpoParties } = useData();
  const quotes = useTable("zq_quotes", { order: "quote_date", ascending: false });
  const lines = useTable("zq_quote_lines", { order: "line_no", ascending: true });
  const contacts = useTable("zq_contacts", { order: "display_name", ascending: true });
  const items = useTable("zq_items", { order: "name", ascending: true });
  const [tab, setTab] = useState("quotes");
  const TABS = [["quotes", "Quotes", quotes.rows.length], ["customers", "Customers", contacts.rows.length], ["items", "Items", items.rows.length], ...(isOwner ? [["load", "Load from Zoho files"]] : [])];
  const reloadAll = () => { quotes.reload(); lines.reload(); contacts.reload(); items.reload(); };
  return (
    <div>
      <div className="nx-chips" style={{ "--c": "#ec4899" }}>{TABS.map(([k, l, n]) => <button key={k} className={tab === k ? "on" : ""} style={{ "--c": "#ec4899" }} onClick={() => setTab(k)}>{l}{n != null && <b>{n}</b>}</button>)}</div>
      {tab === "quotes" && <QuoteList quotes={quotes} lines={lines} parties={tpoParties.rows} />}
      {tab === "customers" && <Customers contacts={contacts} quotes={quotes.rows} parties={tpoParties.rows} reload={reloadAll} isOwner={isOwner} />}
      {tab === "items" && <ItemList items={items} />}
      {tab === "load" && isOwner && <Load reload={reloadAll} counts={[quotes.rows.length, contacts.rows.length, items.rows.length]} />}
    </div>
  );
}

function QuoteList({ quotes, lines, parties }) {
  const [q, setQ] = useState(""); const [f, setF] = useState(""); const [sel, setSel] = useState(null);
  const pname = useMemo(() => Object.fromEntries(parties.map((p) => [p.id, p.name])), [parties]);
  const byQ = useMemo(() => { const m = {}; for (const l of lines.rows) (m[l.quote_number] ||= []).push(l); return m; }, [lines.rows]);
  const rows = quotes.rows.filter((x) => (!f || x.outcome === f) && (!q || `${x.quote_number} ${x.customer_name} ${(byQ[x.quote_number] || []).map((l) => l.item_name).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const cnt = (k) => quotes.rows.filter((x) => x.outcome === k).length;
  const sumSent = quotes.rows.filter((x) => x.status === "sent").reduce((a, x) => a + Number(x.total || 0), 0);
  if (quotes.loading) return <div className="loading">Loading…</div>;
  if (!quotes.rows.length) return <Empty>No quotes yet. The owner can load the Zoho quote file from “Load from Zoho files”.</Empty>;
  return <>
    <div className="small-muted" style={{ marginBottom: 8 }}>{quotes.rows.length} quotes · {cnt("unknown")} sent · {cnt("never_sent")} never sent · sent value {inr(sumSent)}. Old quotes have no recorded result; from now on every quote gets one.</div>
    <div className="nx-chips">{[["", "All", "#64748b"], ...Object.entries(OUT).map(([k, [l, c]]) => [k, l, c])].map(([k, l, c]) => (k && !cnt(k)) ? null : <button key={k} className={f === k ? "on" : ""} style={{ "--c": c }} onClick={() => setF(f === k ? "" : k)}><i />{l}<b>{k ? cnt(k) : quotes.rows.length}</b></button>)}</div>
    <div style={{ marginBottom: 10, maxWidth: 360 }}><SearchBox value={q} onChange={setQ} placeholder="Quote number, customer or product…" /></div>
    <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Quote</th><th>Date</th><th>Customer</th><th>Products</th><th style={{ textAlign: "right" }}>Total</th><th>Result</th></tr></thead><tbody>
      {rows.slice(0, 300).map((x) => { const ls = byQ[x.quote_number] || []; return <tr key={x.quote_number} style={{ cursor: "pointer" }} onClick={() => setSel(x)}>
        <td><b>{x.quote_number}</b></td><td>{dmy(x.quote_date)}</td>
        <td>{x.customer_name}{x.party_id && <small className="small-muted" style={{ display: "block" }}>Party: {pname[x.party_id]}</small>}</td>
        <td>{ls.slice(0, 2).map((l) => l.item_name).join(", ")}{ls.length > 2 ? ` +${ls.length - 2}` : ""}</td>
        <td style={{ textAlign: "right" }}>{inr(x.total)}</td><td><span style={{ color: OUT[x.outcome]?.[1], fontWeight: 600 }}>{OUT[x.outcome]?.[0]}</span></td></tr>; })}
    </tbody></table></div>
    {rows.length > 300 && <div className="small-muted" style={{ marginTop: 6 }}>Showing the newest 300 of {rows.length}. Search or use a filter to narrow down.</div>}
    {!rows.length && <Empty>No quote matches.</Empty>}
    {sel && <Modal wide title={`${sel.quote_number} · ${sel.customer_name}`} onClose={() => setSel(null)} actions={<button className="btn-ghost" onClick={() => setSel(null)}>Close</button>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>{dmy(sel.quote_date)} · {sel.status === "sent" ? "Sent from Zoho" : "Draft, never sent"} · Place of supply {sel.place_of_supply || "—"} · {sel.gst_treatment || ""}</div>
      <table className="tbl"><thead><tr><th>Product</th><th>Pack</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Rate</th><th>GST</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead><tbody>
        {(byQ[sel.quote_number] || []).map((l) => <tr key={l.id}><td>{l.item_name}</td><td>{l.pack_size}</td><td style={{ textAlign: "right" }}>{Number(l.qty || 0).toLocaleString("en-IN")}</td><td style={{ textAlign: "right" }}>{inr(l.price)}</td><td>{l.tax_pct != null ? `${l.tax_pct}%` : ""}</td><td style={{ textAlign: "right" }}>{inr(l.line_total)}</td></tr>)}
      </tbody></table>
      <div style={{ textAlign: "right", margin: "8px 0" }}>Sub total {inr(sel.subtotal)} · <b>Total with GST {inr(sel.total)}</b></div>
      {sel.notes && <p style={{ whiteSpace: "pre-wrap" }}>{sel.notes}</p>}
      {sel.terms && <details><summary>Terms printed on this quote</summary><p style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{sel.terms}</p></details>}
    </Modal>}
  </>;
}

function Customers({ contacts, quotes, parties, reload, isOwner }) {
  const [f, setF] = useState("maybe"); const [q, setQ] = useState(""); const [pick, setPick] = useState({});
  const nq = useMemo(() => { const m = {}; for (const x of quotes) m[x.zoho_customer_id] = (m[x.zoho_customer_id] || 0) + 1; return m; }, [quotes]);
  const pname = useMemo(() => Object.fromEntries(parties.map((p) => [p.id, p.name])), [parties]);
  const GROUPS = [["maybe", "Check these", "#d97706", (c) => c.match_status === "maybe"], ["linked", "Linked to a party", "#16a34a", (c) => ["matched", "confirmed"].includes(c.match_status)], ["none", "Not a party yet", "#64748b", (c) => ["none", "rejected", "unchecked"].includes(c.match_status)], ["all", "All", "#2563eb", () => true]];
  const g = GROUPS.find((x) => x[0] === f);
  const rows = contacts.rows.filter((c) => g[3](c) && (!q || `${c.display_name} ${c.email || ""} ${c.phone || ""} ${c.gstin || ""}`.toLowerCase().includes(q.toLowerCase())));
  const set = async (c, pid) => { const { error } = await supabase.rpc("zq_set_match", { p_zoho_id: c.zoho_id, p_party_id: pid }); if (error) toast(error.message, "err"); else { toast(pid ? "Linked" : "Marked as not a party"); reload(); } };
  if (contacts.loading) return <div className="loading">Loading…</div>;
  if (!contacts.rows.length) return <Empty>No customers loaded yet.</Empty>;
  return <>
    <div className="nx-chips">{GROUPS.map(([k, l, c, fn]) => <button key={k} className={f === k ? "on" : ""} style={{ "--c": c }} onClick={() => setF(k)}><i />{l}<b>{contacts.rows.filter(fn).length}</b></button>)}</div>
    <div style={{ marginBottom: 10, maxWidth: 360 }}><SearchBox value={q} onChange={setQ} placeholder="Name, email, phone or GSTIN…" /></div>
    <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Customer (Zoho)</th><th>Email</th><th>Phone</th><th>GSTIN</th><th>Quotes</th><th>Third-Party party</th></tr></thead><tbody>
      {rows.slice(0, 300).map((c) => <tr key={c.zoho_id}>
        <td><b>{c.display_name}</b>{c.company_name && c.company_name !== c.display_name && <small className="small-muted" style={{ display: "block" }}>{c.company_name}</small>}</td>
        <td>{c.email}</td><td>{c.phone}</td><td>{c.gstin}</td><td>{nq[c.zoho_id] || ""}</td>
        <td>{c.party_id ? <span>{pname[c.party_id]}<small className="small-muted"> ({c.match_status === "confirmed" ? "confirmed" : `same ${c.match_how}`})</small></span>
          : c.match_status === "maybe" ? <div><small>{c.match_note}</small>{isOwner && <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            <select className="inp" value={pick[c.zoho_id] || ""} onChange={(e) => setPick({ ...pick, [c.zoho_id]: e.target.value })}><option value="">Choose the party…</option>{parties.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <button className="btn-primary sm" disabled={!pick[c.zoho_id]} onClick={() => set(c, pick[c.zoho_id])}>Link</button>
            <button className="btn-ghost sm" onClick={() => set(c, null)}>None of these</button></div>}</div>
          : <span className="small-muted">{c.match_status === "rejected" ? "Not a party" : "—"}</span>}</td></tr>)}
    </tbody></table></div>
    {rows.length > 300 && <div className="small-muted" style={{ marginTop: 6 }}>Showing 300 of {rows.length}. Search to narrow down.</div>}
    {!rows.length && <Empty>Nothing here.</Empty>}
  </>;
}

function ItemList({ items }) {
  const [q, setQ] = useState("");
  const rows = items.rows.filter((i) => !q || `${i.name} ${i.sku || ""} ${i.hsn || ""}`.toLowerCase().includes(q.toLowerCase()));
  if (items.loading) return <div className="loading">Loading…</div>;
  if (!items.rows.length) return <Empty>No items loaded yet.</Empty>;
  return <>
    <div style={{ marginBottom: 10, maxWidth: 360 }}><SearchBox value={q} onChange={setQ} placeholder="Product, SKU or HSN…" /></div>
    <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Product</th><th>SKU</th><th>HSN</th><th>Pack</th><th>Packing cost note</th><th>GST</th><th style={{ textAlign: "right" }}>List rate</th></tr></thead><tbody>
      {rows.slice(0, 400).map((i) => <tr key={i.zoho_id} style={{ opacity: i.active ? 1 : 0.5 }}><td>{i.name}{!i.active && <small className="small-muted"> (inactive)</small>}</td><td>{i.sku}</td><td>{i.hsn}</td><td>{i.pack_size}</td><td>{i.packing_extra}</td><td>{i.tax_intra != null ? `${i.tax_intra}%` : ""}</td><td style={{ textAlign: "right" }}>{i.rate ? inr(i.rate) : <span className="small-muted">not set</span>}</td></tr>)}
    </tbody></table></div>
    <div className="small-muted" style={{ marginTop: 6 }}>List rates in Zoho were often left at zero, so a quote never takes its price from here without a check.</div>
  </>;
}

// Owner only: pick the Zoho exports, see what is in them, load them in small batches. Loading again updates, it never duplicates.
function Load({ reload, counts }) {
  const [found, setFound] = useState({}); const [busy, setBusy] = useState(false); const [log, setLog] = useState([]);
  const input = useRef(null);
  const add = (m) => setLog((l) => [...l, m]);
  const pickFiles = async (files) => {
    const f = { ...found }; const msgs = [];
    for (const file of files) {
      const t = readTable(await file.text()); const k = whatIs(t);
      if (k === "invoices") msgs.push(`${file.name}: invoices are not needed, skipped.`);
      else if (!k) msgs.push(`${file.name}: not a Zoho Quotes, Customers or Items file.`);
      else { f[k] = { name: file.name, rows: k === "quotes" ? quoteRows(t) : k === "contacts" ? contactRows(t) : itemRows(t) }; msgs.push(`${file.name}: ${f[k].rows.length} ${k === "quotes" ? "quotes" : k === "contacts" ? "customers" : "items"} found.`); }
    }
    setFound(f); setLog(msgs);
  };
  const send = async (kind, rows, size) => { let done = 0; for (const part of chunks(rows, size)) { const { error } = await supabase.rpc("zq_import", { p_kind: kind, p_rows: part }); if (error) throw new Error(error.message); done += part.length; add(`${kind}: ${done} of ${rows.length} loaded`); } };
  const run = async () => {
    setBusy(true);
    try {
      if (found.contacts) await send("contacts", found.contacts.rows, 200);
      if (found.items) await send("items", found.items.rows, 200);
      if (found.quotes) await send("quotes", found.quotes.rows, 20);
      add("Matching customers to your parties…");
      const { data, error } = await supabase.rpc("zq_match_contacts"); if (error) throw new Error(error.message);
      add(`Done. Linked ${data.matched}, to check ${data.maybe}, not parties yet ${data.none}.`); toast("Quote history loaded"); reload();
    } catch (e) { add(`Stopped: ${e.message}. Nothing is lost; press Load again to continue.`); toast(e.message, "err"); }
    setBusy(false);
  };
  const has = found.quotes || found.contacts || found.items;
  return <div style={{ maxWidth: 640 }}>
    <p>Choose the three files exported from Zoho Invoice: <b>Quotes</b>, <b>Customers</b> (Contacts) and <b>Items</b>. They are read here in your browser and saved only in the Hub. Loading again is safe: rows are updated, not repeated.</p>
    <p className="small-muted">Now in the Hub: {counts[0]} quotes, {counts[1]} customers, {counts[2]} items.</p>
    <input ref={input} type="file" accept=".csv" multiple style={{ display: "none" }} onChange={(e) => { pickFiles([...e.target.files]); e.target.value = ""; }} />
    <button className="btn-ghost" disabled={busy} onClick={() => input.current.click()}>Choose files…</button>{" "}
    <button className="btn-primary" disabled={busy || !has} onClick={run}>{busy ? "Loading…" : "Load into the Hub"}</button>
    <div style={{ marginTop: 12, fontSize: 14 }}>{log.map((m, i) => <div key={i}>{m}</div>)}</div>
  </div>;
}
