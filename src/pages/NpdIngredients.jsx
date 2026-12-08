import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { Empty, Field, Modal, SearchBox } from "../components/ui";

// NPD: the raw-material list used by the formulas. Supplier and price are mostly empty today, so those filters come first.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const key = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export default function Ingredients() {
  const { npdIngredients, canNpdEdit } = useData();
  const [q, setQ] = useState(""); const [filter, setFilter] = useState("all"); const [limit, setLimit] = useState(120); const [edit, setEdit] = useState(null);
  const rows = npdIngredients.rows.filter((i) => i.is_active);
  const dups = useMemo(() => { const m = {}; rows.forEach((i) => { const k = key(i.inci_name); if (k) m[k] = (m[k] || 0) + 1; }); return new Set(Object.keys(m).filter((k) => m[k] > 1)); }, [rows]);
  const list = useMemo(() => { const s = q.trim().toLowerCase(); return rows.filter((i) => (!s || [i.inci_name, i.trade_name, i.common_name, i.supplier_name, i.code].join(" ").toLowerCase().includes(s))
    && (filter === "all" || (filter === "nosup" && !i.supplier_name) || (filter === "noprice" && !i.price_per_kg) || (filter === "dup" && dups.has(key(i.inci_name))))); }, [rows, q, filter, dups]);
  const chips = [["all", `All ${rows.length}`], ["nosup", `No supplier ${rows.filter((i) => !i.supplier_name).length}`], ["noprice", `No price ${rows.filter((i) => !i.price_per_kg).length}`], ["dup", `Possible duplicates ${rows.filter((i) => dups.has(key(i.inci_name))).length}`]];
  return (
    <>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <div className="rg-search" style={{ flex: 1, minWidth: 200 }}><SearchBox value={q} onChange={(v) => { setQ(v); setLimit(120); }} placeholder="🔎 Search ingredient, trade name, supplier" /></div>
        <div className="tk-views">{chips.map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => { setFilter(k); setLimit(120); }}>{l}</button>)}</div>
        {canNpdEdit && <button className="btn-primary sm" onClick={() => setEdit({})}>＋ Add ingredient</button>}
      </div>
      <div className="small-muted" style={{ marginBottom: 6 }}>{list.length} ingredient{list.length === 1 ? "" : "s"}. Names that look the same are marked, not merged: confirm before anything is combined.</div>
      {npdIngredients.loading ? <div className="loading">Loading…</div> : list.length === 0 ? <Empty>No ingredient matches.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Ingredient (INCI)</th><th>Trade name</th><th>Supplier</th><th>Price / kg</th><th>Usual use</th><th>Availability</th></tr></thead>
          <tbody>{list.slice(0, limit).map((i) => (
            <tr key={i.id} style={{ cursor: canNpdEdit ? "pointer" : undefined }} onClick={() => canNpdEdit && setEdit(i)}>
              <td><b>{i.inci_name}</b>{dups.has(key(i.inci_name)) && <span className="npd-pill" title="Another ingredient has the same INCI name"> duplicate?</span>}</td><td>{i.trade_name && i.trade_name !== i.inci_name ? i.trade_name : "—"}</td>
              <td>{i.supplier_name || <span className="small-muted">add</span>}</td><td>{i.price_per_kg ? `₹${Number(i.price_per_kg).toLocaleString("en-IN")}` : <span className="small-muted">add</span>}</td>
              <td>{i.usage_min != null || i.usage_max != null ? `${i.usage_min ?? 0} to ${i.usage_max ?? "?"}%` : "—"}</td><td>{String(i.availability_status || "").replace(/_/g, " ") || "—"}</td></tr>))}</tbody></table>
          {list.length > limit && <div style={{ padding: 8 }}><button className="btn-ghost" onClick={() => setLimit(limit + 200)}>Show more ({list.length - limit} left)</button></div>}</div>)}
      {edit && <Editor row={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={npdIngredients.reload} />}
    </>
  );
}

function Editor({ row, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ inci_name: row?.inci_name || "", trade_name: row?.trade_name || "", common_name: row?.common_name || "", supplier_name: row?.supplier_name || "", price_per_kg: row?.price_per_kg ?? "", usage_min: row?.usage_min ?? "", usage_max: row?.usage_max ?? "", availability_status: row?.availability_status || "commercially_available", notes: row?.notes || "" }));
  const [busy, setBusy] = useState(false); const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    if (!f.inci_name.trim()) { toast("Enter the INCI name.", "err"); return; }
    setBusy(true);
    const body = { inci_name: f.inci_name.trim(), trade_name: txt(f.trade_name), common_name: txt(f.common_name), supplier_name: txt(f.supplier_name), price_per_kg: nm(f.price_per_kg), usage_min: nm(f.usage_min), usage_max: nm(f.usage_max), availability_status: f.availability_status, notes: txt(f.notes) };
    const r = row ? await supabase.from("npd_ingredients").update(body).eq("id", row.id) : await supabase.from("npd_ingredients").insert(body);
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return; }
    toast("Saved"); onSaved(); onClose();
  };
  return (
    <Modal wide title={row ? row.inci_name : "New ingredient"} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="form-grid">
        <Field label="INCI name"><input className="form-inp" value={f.inci_name} onChange={set("inci_name")} /></Field>
        <Field label="Trade name"><input className="form-inp" value={f.trade_name} onChange={set("trade_name")} /></Field>
        <Field label="Common name"><input className="form-inp" value={f.common_name} onChange={set("common_name")} /></Field>
        <Field label="Supplier"><input className="form-inp" value={f.supplier_name} onChange={set("supplier_name")} /></Field>
        <Field label="Price per kg (₹)"><input className="form-inp" value={f.price_per_kg} onChange={set("price_per_kg")} inputMode="decimal" /></Field>
        <Field label="Usual use from (%)"><input className="form-inp" value={f.usage_min} onChange={set("usage_min")} inputMode="decimal" /></Field>
        <Field label="Usual use up to (%)"><input className="form-inp" value={f.usage_max} onChange={set("usage_max")} inputMode="decimal" /></Field>
        <Field label="Availability"><select className="form-inp" value={f.availability_status} onChange={set("availability_status")}><option value="commercially_available">Commercially available</option><option value="sample_available">Sample only</option><option value="proposed">Proposed</option></select></Field>
      </div>
      <Field label="Notes"><textarea className="form-inp" rows={2} value={f.notes} onChange={set("notes")} /></Field>
    </Modal>
  );
}
