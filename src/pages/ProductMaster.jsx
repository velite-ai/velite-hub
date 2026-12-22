import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { Empty, SearchBox, useConfirm } from "../components/ui";
import { isOpen } from "../lib/tpOrders";
import { findFormulas, groupOrders, suggest } from "../lib/bomNeed";
import { asksOf, byState, linkRow, productState } from "../lib/productMaster";
import { bomPricesFor } from "../lib/tpBomPrice";

// Product Master, step 1: every product on the open third-party orders, linked to its BOM product and confirmed by a person.
// The link (tpo_product_formula) is what Raw material needed uses too. Orders keep the name they were written with.
const CHIP = { check: ["Please check", "#b91c1c", "#fee2e2"], none: ["Not linked to BOM", "#b45309", "#fef3c7"], look: ["Is this the same?", "#4338ca", "#e0e7ff"], exact: ["Exact match", "#15803d", "#dcfce7"], done: ["✔ Confirmed", "#15803d", "#dcfce7"] };

export default function ProductMaster({ initialQ = "" }) {
  const { tpoOrders } = useData();
  const formulas = useTable("bom_formulas", { order: "code", ascending: true });
  const aps = useTable("bom_approvals", { order: "approval_no", ascending: true });
  const maps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const [ask, confirmBox] = useConfirm();
  const [q, setQ] = useState(initialQ), [mode, setMode] = useState(initialQ ? "all" : "todo"), [busy, setBusy] = useState(false), [ans, setAns] = useState(null), [tick, setTick] = useState(0);
  const groups = useMemo(() => groupOrders(tpoOrders.rows.filter(isOpen)), [tpoOrders.rows]);
  // what the BOM says about each product by name, approval number and pack size
  useEffect(() => {
    let live = true; const asks = groups.flatMap(asksOf);
    bomPricesFor(asks).then((a) => { if (!live) return; const m = new Map(); let i = 0; for (const g of groups) { const n = asksOf(g).length; m.set(g.key, a.slice(i, i + n)); i += n; } setAns({ m, failed: asks.length > 0 && !a.length }); });
    return () => { live = false; };
  }, [groups, tick]);
  const loading = formulas.loading || aps.loading || maps.loading || !ans;
  const rows = useMemo(() => {
    if (loading) return []; const link = new Map(maps.rows.map((m) => [m.product_key, m]));
    return groups.map((g) => ({ ...g, st: productState(g, link.get(g.key), ans.m.get(g.key) || [], formulas.rows, aps.rows) })).sort(byState);
  }, [loading, groups, ans, maps.rows, formulas.rows, aps.rows]);
  const done = rows.filter((r) => r.st.state === "done").length, exact = rows.filter((r) => r.st.state === "exact");
  const find = q.trim().toLowerCase(), name = (code) => formulas.rows.find((f) => f.code === code)?.name || code;
  const list = rows.filter((r) => (mode === "all" || (mode === "done") === (r.st.state === "done")) && (!find || `${r.label} ${r.approvals.join(" ")} ${r.st.cur?.name || ""}`.toLowerCase().includes(find)));
  const save = async (list_, msg) => { if (busy) return; setBusy(true); const r = await run(supabase.from("tpo_product_formula").upsert(list_, { onConflict: "product_key" }), msg); setBusy(false); if (r.ok) maps.reload(); };
  const undo = async (r) => { const x = await run(supabase.from("tpo_product_formula").update({ confirmed_formula: null }).eq("product_key", r.key), "Confirmation removed"); if (x.ok) maps.reload(); };
  // the Hub keeps a copy of the BOM; read it again after a product was added there
  const [reading, setReading] = useState(false);
  const readBom = async () => {
    setReading(true); const { data, error } = await supabase.functions.invoke("bom-sync", { method: "POST", body: {} }); setReading(false);
    if (error || !data?.ok) { toast("Could not read the BOM just now.", "err"); return; }
    toast("BOM read again"); formulas.reload(); aps.reload(); setTick((t) => t + 1);
  };
  const all = async () => {
    if (!(await ask({ title: `Confirm ${exact.length} exact matches?`, body: "For these products the name, approval number and pack size are the same in the order and in the BOM.", okText: "Confirm them" }))) return;
    save(exact.map((r) => linkRow(r, r.st.code || r.st.offer)), `${exact.length} products confirmed`);
  };
  if (loading) return <div className="loading">Loading…</div>;
  if (!formulas.rows.length) return <Empty>The BOM data has not been loaded yet. Open Raw material needed › BOM data.</Empty>;
  return (<div>
    {confirmBox}
    <div className="nx-bar">
      <b>{done} of {rows.length} products confirmed</b>
      {[["todo", `To do (${rows.length - done})`], ["done", `Confirmed (${done})`], ["all", "All"]].map(([k, l]) => <button key={k} className="btn-ghost sm" style={mode === k ? { fontWeight: 700, borderColor: "#4f46e5", color: "#4338ca" } : undefined} onClick={() => setMode(k)}>{l}</button>)}
      <div className="rg-search" style={{ flex: 1, minWidth: 200 }}><SearchBox value={q} onChange={setQ} placeholder="Search product or approval number" /></div>
      <button className="btn-ghost sm" disabled={reading} onClick={readBom}>{reading ? "Reading…" : "↻ Read BOM"}</button>
      {exact.length > 0 && <button className="btn-primary sm" disabled={busy} onClick={all}>✔ Confirm {exact.length} exact {exact.length === 1 ? "match" : "matches"}</button>}
    </div>
    <div className="small-muted" style={{ marginBottom: 8 }}>Is the product on the order the same as the product in the BOM? Confirm each one once; it is remembered. A new product must be added in the BOM first.</div>
    {ans.failed && <div className="rg-note amber" style={{ marginBottom: 8 }}>The exact match could not be checked just now. Please open this page again in a minute.</div>}
    {list.length === 0 ? <Empty>{find ? "Nothing matches." : mode === "todo" ? "Every product on the open orders is confirmed. 🎉" : "Nothing here yet."}</Empty> : (
      <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Name on the order</th><th>Product in the BOM</th><th /></tr></thead>
        <tbody>{list.map((r) => { const { state, cur, code, offer, note } = r.st, [t, c, bg] = CHIP[state]; return (
          <tr key={r.key}>
            <td><b>{r.brand}</b> <small className="small-muted">{r.pack || "no pack size"}</small><div className="small-muted" style={{ fontSize: 12 }}>{r.approvals.join(", ") || "No approval number"} · {r.orders.length} {r.orders.length === 1 ? "order" : "orders"}</div></td>
            <td>{cur ? <b>{cur.name}</b> : code ? <span>{code}</span> : offer ? <span>Suggested: <b>{name(offer)}</b></span> : "—"}
              <div style={{ marginTop: 3 }}><span className="nx-chip" style={{ color: c, background: bg, borderColor: bg }}>{t}</span>{note && <small style={{ color: "#475569" }}> {note}</small>}</div></td>
            <td style={{ whiteSpace: "nowrap" }}><Actions r={r} busy={busy} formulas={formulas.rows} name={name} pick={(x) => save([linkRow(r, x)], "Confirmed")} clear={() => save([linkRow(r, null)], "Link removed")} undo={() => undo(r)} /></td>
          </tr>); })}</tbody></table></div>)}
  </div>);
}

function Actions({ r, busy, formulas, name, pick, clear, undo }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState("");
  const { state, cur, code, offer } = r.st;
  const close = () => { setOpen(false); setQ(""); };
  if (open) {
    const found = q.trim() ? findFormulas(q, formulas) : suggest(r.brand, r.pack, formulas);
    return (<div style={{ minWidth: 300, whiteSpace: "normal" }}>
      <input className="form-inp" autoFocus placeholder="Type part of the BOM name" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && close()} />
      <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 6, marginTop: 4, background: "#fff" }}>
        {found.map((f) => <button type="button" key={f.code} style={{ display: "block", width: "100%", textAlign: "left", padding: "6px 8px", background: "none", border: 0, borderBottom: "1px solid #f1f5f9", color: "#0f172a", font: "inherit", fontSize: 13, cursor: "pointer" }} onClick={() => { close(); pick(f.code); }}>{f.name} <small className="small-muted">({f.code})</small></button>)}
        {!found.length && <div className="small-muted" style={{ padding: "6px 8px" }}>{q.trim() ? "Not found. Add the product in the BOM first." : "Type to search the BOM."}</div>}
      </div>
      <button className="btn-ghost sm" style={{ marginTop: 4 }} onClick={close}>Cancel</button>{code && <button className="btn-ghost sm" style={{ marginTop: 4, color: "#b91c1c" }} onClick={() => { close(); clear(); }}>Remove link</button>}
    </div>);
  }
  if (state === "done") return <button className="btn-ghost sm" onClick={undo}>Undo</button>;
  return (<>
    {offer && <button className="btn-primary sm" disabled={busy} title={name(offer)} onClick={() => pick(offer)}>{state === "check" ? `Use ${name(offer).slice(0, 28)}${name(offer).length > 28 ? "…" : ""}` : "✔ Same product"}</button>}{" "}
    {cur && <button className={offer ? "btn-ghost sm" : "btn-primary sm"} disabled={busy} onClick={() => pick(code)}>{state === "check" ? "Keep as it is" : "✔ Same product"}</button>}{" "}
    <button className="btn-ghost sm" onClick={() => setOpen(true)}>{cur || offer ? "Choose another" : "Choose"}</button>
  </>);
}
