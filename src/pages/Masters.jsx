import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { Empty, SearchBox } from "../components/ui";
import { groupPacking, partyDuplicates, FIRM_NAMES } from "../lib/masters";

// Masters: read-only lists. Packing materials come from the purchase app's items; Third-Party parties from the Third-Party master.
// Nothing is typed here: changes are made in the app that owns the list.
const PAGE = 100;

async function loadAll(table, cols, order) {
  const out = []; for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(cols).order(order, { ascending: true }).range(from, from + 999);
    if (error) return { error, rows: out }; out.push(...data); if (data.length < 1000) break;
  } return { rows: out };
}

export default function Masters() {
  const [tab, setTab] = useState("packing");
  return (
    <div>
      <h2>📚 Masters</h2>
      <p className="small-muted">Read-only lists. Each list has one owner: packing materials are kept in the purchase app, Third-Party parties in the Third-Party master. Ingredients will appear here once formulas are uploaded in Production.</p>
      <div style={{ display: "flex", gap: 6, margin: "8px 0 14px", flexWrap: "wrap" }}>
        {[["packing", "Packing materials"], ["parties", "Third-Party parties"], ["ingredients", "Ingredients"]].map(([k, l]) => <button key={k} className={tab === k ? "btn-primary" : "btn-ghost"} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === "packing" && <Packing />}
      {tab === "parties" && <Parties />}
      {tab === "ingredients" && <Ingredients />}
    </div>
  );
}

function Pager({ page, setPage, total }) {
  const pages = Math.max(1, Math.ceil(total / PAGE));
  return <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0" }}><button className="btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>◀</button><span className="small-muted">Page {page + 1} of {pages} · {total} shown</span><button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>▶</button></div>;
}

function Packing() {
  const [items, setItems] = useState(null); const [err, setErr] = useState(null);
  const [q, setQ] = useState(""); const [type, setType] = useState(""); const [firm, setFirm] = useState(""); const [page, setPage] = useState(0);
  useEffect(() => { loadAll("hub_pv_items", "id,name,unit,item_type,firm,stock,lp_date,lp_vendor", "name").then((r) => { if (r.error) setErr(r.error.message); setItems(r.rows); }); }, []);
  const groups = useMemo(() => groupPacking(items || []), [items]);
  const types = useMemo(() => [...new Set(groups.flatMap((g) => g.types))].sort(), [groups]);
  const shown = useMemo(() => groups.filter((g) => (!type || g.types.includes(type)) && (!firm || g.firms.includes(firm)) && g.name.toLowerCase().includes(q.toLowerCase())), [groups, q, type, firm]);
  useEffect(() => setPage(0), [q, type, firm]);
  if (items === null) return <Empty>Loading…</Empty>;
  if (err || !groups.length) return <Empty>{err ? "You do not have access to the purchase items list." : "No packing materials found."}</Empty>;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <SearchBox value={q} onChange={setQ} placeholder="Search packing material…" />
        <select value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
        <select value={firm} onChange={(e) => setFirm(e.target.value)}><option value="">All firms</option>{Object.entries(FIRM_NAMES).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select>
      </div>
      <Pager page={page} setPage={setPage} total={shown.length} />
      <div className="table-wrap"><table className="tbl"><thead><tr><th>Packing material</th><th>Type</th><th>Unit</th><th>Firms</th><th>Stock (all firms)</th><th>Last purchase</th></tr></thead>
        <tbody>{shown.slice(page * PAGE, page * PAGE + PAGE).map((g) => <tr key={g.key}><td>{g.name}</td><td>{g.types.join(", ")}</td><td>{g.units.join(", ") || "—"}</td><td>{g.firms.join(", ")}</td><td>{g.stock || "—"}</td><td>{g.lastDate ? `${g.lastDate}${g.lastVendor ? " · " + g.lastVendor : ""}` : "—"}</td></tr>)}</tbody></table></div>
      <p className="small-muted">{groups.length} different items from {items.length} purchase rows (the same item is held once for each firm).</p>
    </div>
  );
}

function Parties() {
  const [rows, setRows] = useState(null); const [err, setErr] = useState(null); const [q, setQ] = useState(""); const [onlyDup, setOnlyDup] = useState(false); const [page, setPage] = useState(0);
  useEffect(() => { loadAll("tpo_parties", "id,name,location,state,gst_no,phone,email,is_active", "name").then((r) => { if (r.error) setErr(r.error.message); setRows(r.rows); }); }, []);
  const dup = useMemo(() => partyDuplicates(rows || []), [rows]);
  const shown = useMemo(() => (rows || []).filter((p) => (!onlyDup || dup.has(p.id)) && `${p.name} ${p.location || ""} ${p.state || ""} ${p.gst_no || ""}`.toLowerCase().includes(q.toLowerCase())), [rows, q, onlyDup, dup]);
  useEffect(() => setPage(0), [q, onlyDup]);
  if (rows === null) return <Empty>Loading…</Empty>;
  if (err) return <Empty>You do not have access to the Third-Party master.</Empty>;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <SearchBox value={q} onChange={setQ} placeholder="Search party, place or GST…" />
        <label><input type="checkbox" checked={onlyDup} onChange={(e) => setOnlyDup(e.target.checked)} /> Only possible duplicates ({dup.size})</label>
      </div>
      <Pager page={page} setPage={setPage} total={shown.length} />
      <div className="table-wrap"><table className="tbl"><thead><tr><th>Party</th><th>Place</th><th>GST number</th><th>Phone</th><th>Email</th><th>Check</th></tr></thead>
        <tbody>{shown.slice(page * PAGE, page * PAGE + PAGE).map((p) => <tr key={p.id} style={p.is_active ? undefined : { opacity: 0.5 }}><td>{p.name}</td><td>{[p.location, p.state].filter(Boolean).join(", ") || "—"}</td><td>{p.gst_no || "—"}</td><td>{p.phone || "—"}</td><td>{p.email || "—"}</td><td style={{ color: "#b45309" }}>{dup.get(p.id) || ""}</td></tr>)}</tbody></table></div>
      <p className="small-muted">{rows.length} parties. To change a party, use the Party master tab or the Third-Party orders.</p>
    </div>
  );
}

function Ingredients() {
  const { isOwner } = useData(); const [list, setList] = useState(null);
  useEffect(() => { if (!isOwner) return; supabase.rpc("prod_formula_list").then(({ data }) => setList(data || [])); }, [isOwner]);
  return <Empty>{!isOwner ? "Ingredients will be listed here once formulas are uploaded in Production." : list === null ? "Loading…" : list.length === 0 ? "No formulas are uploaded yet, so there are no ingredients. They are collected from the formulas as you upload them in Production → Formulas." : `${list.length} formulas uploaded. The combined ingredient list with duplicate check is the next step.`}</Empty>;
}
