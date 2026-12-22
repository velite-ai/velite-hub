import { useEffect, useMemo, useState } from "react";
import { photoUrl } from "../lib/photos";
import { isOpen, isPlanning, BATCH_COLOR } from "../lib/tpOrders";
import { useReadiness } from "../lib/readiness";
import { fmtDate } from "../lib/dates";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { Empty, Field, Modal, SearchBox } from "../components/ui";
import { suggestMaster, unmatchedNames, exactMaster } from "../lib/packNames.js";

// Third-party orders: the master lists (parties, products, agreed commercials, approvals). One small editor serves all four.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const norm = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// fields: [key, label, kind]  kind: "text" (default) | "area" | "num" | "bool" | ["select", options]
function Editor({ title, table, row, fields, defaults, onClose, onSaved, extraBody, children, validate, afterSave }) {
  const [f, setF] = useState(() => Object.fromEntries(fields.map(([k, , kind]) => [k, row ? (row[k] ?? (kind === "bool" ? true : "")) : (defaults?.[k] ?? (kind === "bool" ? true : ""))])));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const save = async () => {
    const bad = validate?.(f); if (bad) { toast(bad, "err"); return; }
    setBusy(true);
    const body = { ...Object.fromEntries(fields.map(([k, , kind]) => [k, kind === "bool" ? !!f[k] : kind === "num" ? nm(f[k]) : txt(f[k])])), ...(extraBody?.(f) || {}) };
    const r = row ? await supabase.from(table).update(body).eq("id", row.id) : await supabase.from(table).insert(body).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.code === "23505" ? "That one already exists." : r.error.message, "err"); return; }
    const after = await afterSave?.(f, row?.id || r.data?.id);
    setBusy(false);
    if (after) { toast(after, "err"); }
    toast("Saved"); onSaved(); onClose();
  };
  return (
    <Modal wide title={title} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      {children?.(f, setF)}
      <div className="form-grid">{fields.map(([k, label, kind]) => (kind === "hidden" ? null : kind === "bool"
        ? <label key={k} className="chk" style={{ alignSelf: "end", marginBottom: 10 }}><input type="checkbox" checked={!!f[k]} onChange={set(k)} /> {label}</label>
        : <Field key={k} label={label} wide={kind === "area"}>{kind === "area" ? <textarea className="form-inp" rows={3} value={f[k]} onChange={set(k)} />
          : Array.isArray(kind) ? <select className="form-inp" value={f[k]} onChange={set(k)}><option value="">—</option>{kind[1].map((o) => <option key={o}>{o}</option>)}</select>
          : kind === "num" ? <input className="form-inp" value={f[k]} onChange={set(k)} inputMode="decimal" />
          : <textarea className="form-inp ag-one" rows={1} value={f[k]} onChange={set(k)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />}</Field>))}</div>
    </Modal>
  );
}

function List({ heading, rows, cols, search, onEdit, onAdd, total, extraFilters, note }) {
  const [q, setQ] = useState(""); const [limit, setLimit] = useState(150); const [showOff, setShowOff] = useState(false);
  const s = q.trim().toLowerCase();
  const list = rows.filter((r) => (showOff || r.is_active !== false) && (!s || search(r).toLowerCase().includes(s)) && (!extraFilters || extraFilters.test(r)));
  return (
    <>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder={`🔎 Search ${heading.toLowerCase()}`} /></div>
        {extraFilters?.ui}
        <label className="chk"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off</label>
        {onAdd && <button className="btn-primary sm" onClick={onAdd}>＋ Add</button>}
      </div>
      {note && <div className="small-muted" style={{ marginBottom: 6 }}>{note}</div>}
      <div className="small-muted" style={{ marginBottom: 6 }}>{list.length} of {total}</div>
      {list.length === 0 ? <Empty>Nothing matches.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr>{cols.map((c) => <th key={c[0]}>{c[0]}</th>)}</tr></thead>
          <tbody>{list.slice(0, limit).map((r) => <tr key={r.id} style={{ cursor: onEdit ? "pointer" : "default", opacity: r.is_active === false ? 0.5 : 1 }} onClick={onEdit ? () => onEdit(r) : undefined}>{cols.map((c) => <td key={c[0]}>{c[1](r)}</td>)}</tr>)}</tbody></table>
          {list.length > limit && <div style={{ padding: 8 }}><button className="btn-ghost" onClick={() => setLimit(limit + 300)}>Show more ({list.length - limit} left)</button></div>}</div>)}
    </>
  );
}

export function Parties() {
  const { tpoParties, tpoOrders } = useData(); const [edit, setEdit] = useState(null);
  const count = useMemo(() => { const m = {}; tpoOrders.rows.forEach((o) => { if (o.party_id && !o.deleted_at) m[o.party_id] = (m[o.party_id] || 0) + 1; }); return m; }, [tpoOrders.rows]);
  const F = [["name", "Party name"], ["location", "Location"], ["state", "State"], ["region", "Region"], ["email", "Email"], ["phone", "Contact no."], ["gst_no", "GST no."], ["delivery_type", "Delivery type"], ["dispatch_through", "Dispatch through"],
    ["customer_care_no", "Customer care no."], ["customer_care_email", "Customer care email"], ["billing_address", "Billing address", "area"], ["delivery_address", "Delivery address", "area"], ["notes", "Notes", "area"], ["is_active", "Active", "bool"]];
  return (<>
    <List heading="parties" rows={tpoParties.rows} total={tpoParties.rows.length} search={(r) => `${r.name} ${r.location} ${r.state} ${r.gst_no}`} onAdd={() => setEdit({})} onEdit={setEdit}
      cols={[["Party", (r) => <b>{r.name}</b>], ["Location", (r) => [r.location, r.state].filter(Boolean).join(", ")], ["Contact", (r) => r.phone || r.email || "—"], ["GST", (r) => r.gst_no || "—"], ["Orders", (r) => count[r.id] || 0]]} />
    {edit && <Editor title={edit.id ? edit.name : "New party"} table="tpo_parties" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoParties.reload}
      validate={(f) => (!String(f.name).trim() ? "Enter the party name." : null)} extraBody={(f) => ({ name_norm: norm(f.name) })} />}
  </>);
}

export function Products() {
  const { tpoProducts, tpoOrders, tpoEqProducts, tpoParties, tpoCommercials } = useData(); const [edit, setEdit] = useState(null);
  const eqName = useMemo(() => Object.fromEntries(tpoEqProducts.rows.map((e) => [e.id, e.product_name])), [tpoEqProducts.rows]);
  const count = useMemo(() => { const m = {}; tpoOrders.rows.forEach((o) => { if (o.product_id && !o.deleted_at) m[o.product_id] = (m[o.product_id] || 0) + 1; }); return m; }, [tpoOrders.rows]);
  const F = [["brand_name", "Brand"], ["pack_size", "Pack size"], ["classification", "Classification"], ["approval_number", "Approval number"], ["mrp", "MRP"], ["comparative_product_name", "Comparative (Velite) product"],
    ["composition", "Composition", "area"], ["instruction", "Instruction", "area"], ["equivalent_product_id", "", "hidden"], ["is_active", "Active", "bool"]];
  return (<>
    <List heading="products" rows={tpoProducts.rows} total={tpoProducts.rows.length} search={(r) => `${r.brand_name} ${r.pack_size} ${r.classification} ${r.approval_number}`} onAdd={() => setEdit({})} onEdit={setEdit}
      cols={[["Brand", (r) => <b>{r.brand_name}</b>], ["Pack", (r) => r.pack_size || "—"], ["Classification", (r) => r.classification || "—"], ["Approval", (r) => r.approval_number || "—"], ["Eq. product", (r) => eqName[r.equivalent_product_id] || "—"], ["Orders", (r) => count[r.id] || 0]]} />
    {edit && <Editor title={edit.id ? edit.brand_name : "New product"} table="tpo_products" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoProducts.reload}
      afterSave={async (f, productId) => {
        const have = new Set(tpoCommercials.rows.filter((c) => c.product_id === productId && c.is_active).map((c) => c.party_id));
        const add = (f._parties || []).filter((id) => !have.has(id)); if (!add.length || !productId) return null;
        const ins = await supabase.from("tpo_commercials").insert(add.map((party_id) => ({ party_id, product_id: productId, gst_percent: 18, is_active: true, source_list: "Product", notes: "Linked from the product" })));
        tpoCommercials.reload(); return ins.error ? "The product is saved, but linking the parties failed: " + ins.error.message : null; }}
      children={(f, setF) => <><Field label="Parties that buy this product" hint="The drop-down lists only parties not linked yet; parties already linked are shown above with a tick. The link is an entry in Agreed rates (the rate can stay empty until it is agreed). Existing links stay as they are."><div>
        {edit.id && (() => { const linked = [...new Set(tpoCommercials.rows.filter((c) => c.product_id === edit.id && c.is_active).map((c) => c.party_id))].map((id) => tpoParties.rows.find((p) => p.id === id)?.name).filter(Boolean).sort();
          return <div style={{ marginBottom: 6 }}><div className="small-muted">Already linked ({linked.length}):</div>{linked.length ? linked.map((n) => <span key={n} className="chip" style={{ marginRight: 6, marginBottom: 4, display: "inline-block", background: "#ecfdf5" }}>✔ {n}</span>) : <span className="small-muted">none yet</span>}</div>; })()}
        {(f._parties || []).length > 0 && <div className="small-muted">To be linked when you press Save:</div>}
        {(f._parties || []).map((id) => <span key={id} className="chip" style={{ marginRight: 6 }}>{tpoParties.rows.find((p) => p.id === id)?.name} <a href="#x" onClick={(e) => { e.preventDefault(); setF((x) => ({ ...x, _parties: (x._parties || []).filter((i) => i !== id) })); }}>×</a></span>)}
        <select className="form-inp" value="" onChange={(e) => { const v = e.target.value; if (v) setF((x) => ({ ...x, _parties: [...new Set([...(x._parties || []), v])] })); }}><option value="">＋ Add a party…</option>{tpoParties.rows.filter((p) => p.is_active !== false && !(f._parties || []).includes(p.id) && !(edit.id && tpoCommercials.rows.some((c) => c.product_id === edit.id && c.is_active && c.party_id === p.id))).sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div></Field>
        <Field label="Equivalent (Eq.) product" hint="New orders of this product pick it up automatically."><select className="form-inp" value={f.equivalent_product_id || ""} onChange={(e) => setF((x) => ({ ...x, equivalent_product_id: e.target.value }))}><option value="">—</option>{tpoEqProducts.rows.filter((e) => e.is_active !== false).map((e) => <option key={e.id} value={e.id}>{e.product_name}</option>)}</select></Field></>}
      validate={(f) => (!String(f.brand_name).trim() ? "Enter the brand." : null)} extraBody={(f) => ({ brand_norm: norm(f.brand_name) })} />}
  </>);
}

export function Commercials() {
  const { tpoCommercials, tpoParties, tpoProducts } = useData(); const [edit, setEdit] = useState(null); const [lst, setLst] = useState("");
  const pn = useMemo(() => Object.fromEntries(tpoParties.rows.map((p) => [p.id, p.name])), [tpoParties.rows]);
  const prn = useMemo(() => Object.fromEntries(tpoProducts.rows.map((p) => [p.id, `${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}`])), [tpoProducts.rows]);
  const lists = useMemo(() => [...new Set(tpoCommercials.rows.map((c) => c.source_list).filter(Boolean))].sort(), [tpoCommercials.rows]);
  const F = [["source_list", "List"], ["parallel_velite_product", "Parallel Velite product"], ["shipper_with_box_name", "Shipper with box"], ["primary_pack", "Primary pack"], ["rate_per_unit_ex_gst", "Rate per unit ex GST (₹)", "num"], ["gst_percent", "GST %", "num"],
    ["approval_no", "Approval no."], ["rate_notes", "Rate notes", "area"], ["notes", "Notes", "area"], ["is_active", "Active", "bool"]];
  const filter = { test: (r) => !lst || r.source_list === lst, ui: <select className="inp inp-filter" value={lst} onChange={(e) => setLst(e.target.value)}><option value="">All lists</option>{lists.map((l) => <option key={l}>{l}</option>)}</select> };
  return (<>
    <List heading="commercials" rows={tpoCommercials.rows} total={tpoCommercials.rows.length} extraFilters={filter} search={(r) => `${pn[r.party_id]} ${prn[r.product_id]} ${r.parallel_velite_product} ${r.approval_no}`} onAdd={() => setEdit({})} onEdit={setEdit}
      note="The agreed rate for each party and product. An order picks it up automatically when its party and brand are chosen from the lists."
      cols={[["List", (r) => r.source_list || "—"], ["Party", (r) => <b>{pn[r.party_id] || "?"}</b>], ["Product", (r) => prn[r.product_id] || "?"], ["Rate ex GST", (r) => (r.rate_per_unit_ex_gst != null ? `₹${r.rate_per_unit_ex_gst}` : <span style={{ color: "#b45309", fontWeight: 600 }}>No rate yet</span>)], ["GST", (r) => `${r.gst_percent}%`], ["Pack", (r) => r.primary_pack || "—"], ["Approval", (r) => r.approval_no || "—"]]} />
    {edit && <Editor title={edit.id ? `${pn[edit.party_id] || ""} · ${prn[edit.product_id] || ""}` : "New agreed rate"} table="tpo_commercials" row={edit.id ? edit : null} fields={F} defaults={{ gst_percent: 18 }} onClose={() => setEdit(null)} onSaved={tpoCommercials.reload}
      validate={(f) => (!edit.id && (!f._party || !f._product) ? "Choose the party and the product." : null)}
      extraBody={(f) => (edit.id ? {} : { party_id: tpoParties.rows.find((p) => p.name === f._party)?.id, product_id: tpoProducts.rows.find((p) => `${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}` === f._product)?.id })}>
      {(f, setF) => !edit.id && (<div className="form-grid">
        <Field label="Party"><input className="form-inp" list="tp-c-parties" value={f._party || ""} onChange={(e) => setF((x) => ({ ...x, _party: e.target.value }))} /><datalist id="tp-c-parties">{tpoParties.rows.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.name} />)}</datalist></Field>
        <Field label="Product"><input className="form-inp" list="tp-c-products" value={f._product || ""} onChange={(e) => setF((x) => ({ ...x, _product: e.target.value }))} /><datalist id="tp-c-products">{tpoProducts.rows.filter((p) => p.is_active).map((p) => <option key={p.id} value={`${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}`} />)}</datalist></Field></div>)}
    </Editor>}
  </>);
}

export function Approvals() {
  const { tpoApprovals } = useData(); const [edit, setEdit] = useState(null);
  const F = [["approval_number", "Approval number"], ["category", "Category", ["select", ["cosmetics", "drugs"]]], ["cosmetic_name", "Cosmetic / drug name"], ["page_no", "Page no."], ["product_names", "Products", "area"], ["ingredients_list", "Ingredients", "area"], ["notes", "Notes", "area"], ["is_active", "Active", "bool"]];
  return (<>
    <List heading="approvals" rows={tpoApprovals.rows} total={tpoApprovals.rows.length} search={(r) => `${r.approval_number} ${r.cosmetic_name} ${r.product_names}`} onAdd={() => setEdit({})} onEdit={setEdit}
      cols={[["Approval no.", (r) => <b>{r.approval_number}</b>], ["Category", (r) => r.category], ["Name", (r) => r.cosmetic_name || "—"], ["Products", (r) => (r.product_names || "—").slice(0, 80)], ["Ingredients", (r) => (r.ingredients_list ? "✓" : "—")]]} />
    {edit && <Editor title={edit.id ? edit.approval_number : "New approval"} table="tpo_approvals" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoApprovals.reload}
      validate={(f) => (!String(f.approval_number).trim() ? "Enter the approval number." : null)} />}
  </>);
}

const CATS3 = ["Cosmetic", "Drugs", "Nutraceutical", "Other"];
export function EqProducts() {
  const { tpoEqProducts, tpoOrders } = useData(); const [edit, setEdit] = useState(null);
  const count = useMemo(() => { const m = {}; tpoOrders.rows.forEach((o) => { if (o.equivalent_product_id && !o.deleted_at) m[o.equivalent_product_id] = (m[o.equivalent_product_id] || 0) + 1; }); return m; }, [tpoOrders.rows]);
  const F = [["product_name", "Equivalent product name"], ["category", "Category", ["select", CATS3]], ["pack_size", "Pack size"], ["description", "Description", "area"], ["is_active", "Active", "bool"]];
  return (<>
    <List heading="equivalent products" rows={tpoEqProducts.rows} total={tpoEqProducts.rows.length} search={(r) => `${r.product_name} ${r.category} ${r.description}`} onAdd={() => setEdit({})} onEdit={setEdit}
      note="The market product an order is equivalent to. Pick it on the order form."
      cols={[["Product", (r) => <b>{r.product_name}</b>], ["Category", (r) => r.category || "—"], ["Pack", (r) => r.pack_size || "—"], ["Description", (r) => r.description || "—"], ["Orders", (r) => count[r.id] || 0]]} />
    {edit && <Editor title={edit.id ? edit.product_name : "New equivalent product"} table="tpo_eq_products" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoEqProducts.reload} validate={(f) => (!String(f.product_name).trim() ? "Enter the product name." : null)} />}
  </>);
}

export function VeliteProducts() {
  const { tpoVeliteProducts } = useData(); const [edit, setEdit] = useState(null);
  const F = [["product_name", "Velite product name"], ["category", "Category", ["select", CATS3]], ["pack_size", "Pack size"], ["mrp", "MRP"], ["composition", "Composition", "area"], ["notes", "Notes", "area"], ["is_active", "Active", "bool"]];
  return (<>
    <List heading="Velite products" rows={tpoVeliteProducts.rows} total={tpoVeliteProducts.rows.length} search={(r) => `${r.product_name} ${r.category} ${r.composition}`} onAdd={() => setEdit({})} onEdit={setEdit}
      note="Velite's own products that third-party products are matched to."
      cols={[["Product", (r) => <b>{r.product_name}</b>], ["Category", (r) => r.category || "—"], ["Pack", (r) => r.pack_size || "—"], ["MRP", (r) => r.mrp || "—"]]} />
    {edit && <Editor title={edit.id ? edit.product_name : "New Velite product"} table="tpo_velite_products" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoVeliteProducts.reload} validate={(f) => (!String(f.product_name).trim() ? "Enter the product name." : null)} />}
  </>);
}

export function Thumb({ path, size = 40 }) {
  const [u, setU] = useState(null);
  useEffect(() => { let on = true; setU(null); photoUrl(path).then((x) => on && setU(x)); return () => { on = false; }; }, [path]);
  if (!path) return <span className="small-muted">—</span>;
  return u ? <img src={u} alt="" loading="lazy" onClick={(e) => { e.stopPropagation(); window.open(u, "_blank", "noopener"); }} style={{ width: size, height: size, objectFit: "cover", borderRadius: 6, cursor: "zoom-in", background: "#eee" }} /> : <span style={{ display: "inline-block", width: size, height: size, borderRadius: 6, background: "#eee" }} />;
}

// Orders (and the products on them) that need one packing material. lines = orders still to be produced
function UsedOn({ mat, lines, onClose }) {
  const R = useReadiness();
  const byDate = (a, b) => String(b.o.actual_order_date || b.o.order_date || "").localeCompare(String(a.o.actual_order_date || a.o.order_date || ""));
  const shown = [...lines].sort(byDate);
  const need = shown.filter((x) => !x.p.by_party).reduce((a, x) => a + Number(x.p.required_qty || 0), 0), unit = mat.unit || "pcs";
  const stock = mat.stock_qty != null ? Math.max(0, Number(mat.stock_qty)) : null, n = (x) => Number(x || 0).toLocaleString("en-IN");
  const held = new Map((R?.reserves || []).filter((r) => r.purchase_key === mat.purchase_key).map((r) => [r.order_id, Number(r.qty) || 0]));
  return (
    <Modal title={mat.material_name} onClose={onClose} wide actions={<button className="btn-ghost" onClick={onClose}>Close</button>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>
        Needed for <b>{shown.length}</b> order{shown.length === 1 ? "" : "s"}: <b>{n(need)}</b> {unit}{stock != null ? <> · In stock <b>{n(stock)}</b>{stock < need ? <b style={{ color: "#b91c1c" }}> · Short by {n(need - stock)}</b> : <b style={{ color: "#15803d" }}> · Enough</b>}</> : null}
        <div>Orders marked Production Done or with the packing stage done are not counted: their material is already used.</div>
      </div>
      {shown.length === 0 ? <Empty>No order needs this now.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Party</th><th>Product</th><th>Pack</th><th>Order qty</th><th>Needed</th>{R && <th>Reserved</th>}<th>Order date</th><th>Status</th></tr></thead>
          <tbody>{shown.map(({ o, p }) => (
            <tr key={p.id || p.key}>
              <td>{o.company_name || "—"}</td><td><b>{o.brand_name}</b></td><td>{o.pack_size || "—"}</td><td>{o.order_qty || "—"}</td>
              <td>{n(p.required_qty)}{p.by_party ? <small> (by the party)</small> : null}{p._reserved ? <small className="small-muted" style={{ display: "block" }}>not on its packing list</small> : null}</td>
              {R && <td>{held.get(o.id) ? n(held.get(o.id)) : "—"}</td>}
              <td>{fmtDate(o.actual_order_date || o.order_date) || "—"}</td>
              <td><span className="tp-chip" style={{ background: BATCH_COLOR[o.batch_status] || "#94a3b8" }}>{o.batch_status}</span></td>
            </tr>))}</tbody></table></div>)}
    </Modal>
  );
}

const MAT_TYPES = ["Label", "Carton", "Tube", "Bottle", "Jar", "Cap", "Pump", "Pump / Dropper", "Dropper", "Plug", "Tray", "Insert", "Hologram", "Sticker", "Box", "Shipper", "Other"];
export function PackingMaterials({ readOnly = false }) {
  const { tpoPackingMaterials, tpoPacking, tpoOrders } = useData(); const [edit, setEdit] = useState(null); const [usedFor, setUsedFor] = useState(null);
  // which orders still to be produced need each material (with items that are reserved but missing from the order's list)
  const R = useReadiness(), packRows = R?.packing || tpoPacking.rows;
  const used = useMemo(() => {
    const ord = new Map(tpoOrders.rows.filter((o) => !o.deleted_at && isPlanning(o) && !R?.map.get(o.id)?.packingDone).map((o) => [o.id, o]));
    const m = {};
    packRows.forEach((p) => { const o = ord.get(p.order_id); if (!o) return; const k = String(p.item_type || "").trim().toLowerCase(); (m[k] = m[k] || []).push({ o, p }); });
    return m;
  }, [packRows, tpoOrders.rows, R?.map]);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const last = tpoPackingMaterials.rows.reduce((m, r) => (r.synced_at && r.synced_at > m ? r.synced_at : m), "");
  const refresh = async () => {
    setBusy(true); setMsg("Asking the Purchase app for its packing materials…");
    const { data, error } = await supabase.functions.invoke("purchase-sync", { method: "POST", body: {} });
    let err = data?.error || error?.message;
    if (error?.context?.json) { try { err = (await error.context.json())?.error || err; } catch { /* keep message */ } }
    if (err) { setMsg(""); toast(err, "err"); }
    else { setMsg(`Done: ${data.items} items (${data.printed} printed, ${data.unprinted} unprinted; ${data.in_stock} with stock); ${data.added} new, ${data.switched_off} switched off, ${data.left_out} not packing material. Photos: ${data.photos_copied} copied${data.photos_remaining ? `, ${data.photos_remaining} still to copy — press Refresh again` : ""}${data.photos_failed ? `, ${data.photos_failed} could not be copied` : ""}.`); toast("Packing materials refreshed"); tpoPackingMaterials.reload(); }
    setBusy(false);
  };
  const F = [["material_name", "Material name"], ["material_type", "Type", ["select", MAT_TYPES]], ["print_kind", "Printed or unprinted", ["select", ["Unprinted", "Printed"]]], ["supplier", "Supplier"], ["specification", "Specification / size"], ["unit", "Unit (pcs, kg…)"], ["stock_qty", "Stock in hand", "num"], ["reorder_level", "Reorder level", "num"], ["notes", "Notes", "area"], ["is_active", "Active", "bool"]];
  return (<>
    <div className="qc-filters" style={{ marginBottom: 8, alignItems: "center" }}>
      {!readOnly && <button className="btn-primary sm" disabled={busy} onClick={refresh}>🔄 Refresh from the Purchase app</button>}
      <span className="small-muted">{msg || (last ? `Last refreshed ${new Date(last).toLocaleString("en-IN")}` : "Not loaded from the Purchase app yet.")}</span>
    </div>
    <PmRequests readOnly={readOnly} />
    {!readOnly && <NameFixes />}
    <List heading="packing materials" rows={tpoPackingMaterials.rows} total={tpoPackingMaterials.rows.length} search={(r) => `${r.material_name} ${r.material_type} ${r.supplier}`} onAdd={readOnly ? null : () => setEdit({})} onEdit={readOnly ? null : setEdit}
      note="Packing materials you buy. Names added here are offered when you add packing material to an order."
      cols={[["Photo", (r) => <Thumb path={r.photo_path} />], ["Material", (r) => <b>{r.material_name}</b>], ["Type", (r) => r.material_type || "—"], ["Printed?", (r) => r.print_kind || "—"], ["Supplier", (r) => r.supplier || "—"], ["Spec", (r) => r.specification || "—"], ["Stock", (r) => (r.stock_qty != null ? `${r.stock_qty} ${r.unit || ""}` : "—")], ["Low?", (r) => (r.stock_qty != null && r.reorder_level != null && Number(r.stock_qty) <= Number(r.reorder_level) ? <span className="npd-red">Reorder</span> : "")], ["On orders", (r) => { const open = (used[String(r.material_name).trim().toLowerCase()] || []).length; return open ? <button className="btn-ghost sm" title="Show the open orders and products" onClick={(e) => { e.stopPropagation(); setUsedFor(r); }}>{open} open</button> : 0; }]]} />
    {usedFor && <UsedOn mat={usedFor} lines={used[String(usedFor.material_name).trim().toLowerCase()] || []} onClose={() => setUsedFor(null)} />}
    {!readOnly && edit && <Editor title={edit.id ? edit.material_name : "New packing material"} table="tpo_packing_materials" row={edit.id ? edit : null} fields={F} onClose={() => setEdit(null)} onSaved={tpoPackingMaterials.reload} validate={(f) => (!String(f.material_name).trim() ? "Enter the material name." : null)} />}
  </>);
}

// Packing names typed on open orders that are not in the master above: they are left out of each material's "needed for" count.
// Pick the master name they mean; every open order line with that name is changed to it.
function NameFixes() {
  const { tpoPackingMaterials, tpoPacking, tpoOrders } = useData();
  const [pick, setPick] = useState({}); const [busy, setBusy] = useState("");
  const master = useMemo(() => tpoPackingMaterials.rows.map((r) => r.material_name).filter(Boolean), [tpoPackingMaterials.rows]);
  const rows = useMemo(() => unmatchedNames(tpoPacking.rows, new Set(tpoOrders.rows.filter((o) => !o.deleted_at && isOpen(o)).map((o) => o.id)), master), [tpoPacking.rows, tpoOrders.rows, master]);
  if (!rows.length) return null;
  const apply = async (r) => {
    const to = exactMaster(pick[r.name], master); if (!to) { toast("Choose a name from the list.", "err"); return; }
    setBusy(r.name);
    const x = await run(supabase.from("tpo_packing").update({ item_type: to }).eq("item_type", r.name).in("order_id", r.orderIds), `${r.lines} line${r.lines === 1 ? "" : "s"} now use “${to}”`);
    setBusy(""); if (x.ok) tpoPacking.reload();
  };
  return (
    <div className="card" style={{ margin: "8px 0", padding: 10 }}>
      <b>Names on open orders that are not in this list ({rows.length})</b>
      <div className="small-muted">These were typed or imported with a different name, so they are left out of the “needed for” counts. Choose the item each one means and press Use. Material the party supplies is not listed.</div>
      {rows.map((r, ri) => { const sug = suggestMaster(r.name, master); const v = pick[r.name] ?? ""; return (
        <div key={r.name} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", flexWrap: "wrap" }}>
          <b style={{ minWidth: 200 }}>{r.name}</b><span className="small-muted">{r.orders} open order{r.orders === 1 ? "" : "s"}</span>
          <input className="form-inp" style={{ flex: 1, minWidth: 260 }} list={`nf-${ri}`} placeholder={sug[0] ? `e.g. ${sug[0]}` : "Search the list"} value={v} onChange={(e) => setPick((p) => ({ ...p, [r.name]: e.target.value }))} />
          <datalist id={`nf-${ri}`}>{[...sug, ...master.filter((m) => !sug.includes(m))].map((m) => <option key={m} value={m} />)}</datalist>
          <button className="btn-primary sm" disabled={busy === r.name || !exactMaster(v, master)} onClick={() => apply(r)}>Use</button>
        </div>); })}
    </div>);
}

// items the sales team asked Purchase to add (the order form only offers items that exist in the Purchase app)
function PmRequests({ readOnly }) {
  const t = useTable("tpo_pm_requests", { order: "created_at", ascending: false });
  const open = t.rows.filter((r) => r.status === "open");
  if (!open.length) return null;
  const set = async (r, status) => { const x = await run(supabase.from("tpo_pm_requests").update({ status, resolved_at: new Date().toISOString() }).eq("id", r.id)); if (x.ok) t.reload(); };
  return (
    <div className="card" style={{ margin: "8px 0", padding: 10 }}>
      <b>Requests to Purchase ({open.length})</b>
      <div className="small-muted">Items the sales team could not find in the Purchase list. Add each one in the Purchase app, press Refresh, then mark it added.</div>
      {open.map((r) => (
        <div key={r.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 0", flexWrap: "wrap" }}>
          <b>{r.name}</b><span className="small-muted">{r.print_kind || ""} · {[r.party_name, r.brand_name].filter(Boolean).join(" / ")} · asked by {r.created_by_name || "—"} on {String(r.created_at).slice(0, 10)}</span>
          {!readOnly && <><button className="btn-ghost sm" onClick={() => set(r, "added")}>Mark added</button><button className="btn-ghost sm" onClick={() => set(r, "dropped")}>Drop</button></>}
        </div>))}
    </div>);
}
