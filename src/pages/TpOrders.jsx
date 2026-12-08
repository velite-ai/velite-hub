import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal, SearchBox, useConfirm } from "../components/ui";
import {
  ORDER_STATUSES, BATCH_STATUSES, BATCH_COLOR, PACK_COLOR, ORDER_TYPES, PACK_ITEMS, normName, qtyOf, actualOrderDate, availability,
  isOpen, dashboardOf, repeatedOrder, rateCheck,
} from "../lib/tpOrders";

// Third-party orders: the dashboard, the order list and the order form (with its packing materials).
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const Chip = ({ text, color }) => <span className="tp-chip" style={{ background: color || "#94a3b8" }}>{text}</span>;

export function Dashboard({ openOrder, goOrders }) {
  const { tpoOrders } = useData();
  const today = todayISO();
  const d = useMemo(() => dashboardOf(tpoOrders.rows, today), [tpoOrders.rows, today]);
  const card = (label, n, tone, filter) => (
    <button className="tp-stat" style={{ borderTopColor: tone }} onClick={() => goOrders(filter)}><b>{n}</b><span>{label}</span></button>);
  const list = (title, rows, empty) => (
    <div className="ipanel tp-list">
      <div className="ipanel-head"><div><h3>{title} <span className="section-count">{rows.length}</span></h3></div></div>
      {rows.length === 0 ? <Empty>{empty}</Empty> : rows.slice(0, 12).map((o) => (
        <div key={o.id} className="qc-row" style={{ cursor: "pointer" }} onClick={() => openOrder(o)}>
          <span className="qc-row-main"><b>{o.company_name || "—"}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""} · {o.order_qty || "?"} pcs{o.expected_dispatch_date ? ` · dispatch ${fmtDate(o.expected_dispatch_date)}` : ""}</small></span>
          <Chip text={o.batch_status} color={BATCH_COLOR[o.batch_status]} />
        </div>))}
      {rows.length > 12 && <div className="small-muted" style={{ padding: "6px 10px" }}>+{rows.length - 12} more. Press the card above to see them all.</div>}
    </div>);
  return (
    <>
      <div className="tp-stats">
        {card("Open orders", d.open.length, "#2563eb", {})}
        {card("Due in 7 days", d.due.length, "#ca8a04", { due: true })}
        {card("Delayed", d.delayed.length, "#dc2626", { delayed: true })}
        {card("Packing issues", d.packingIssues.length, "#db2777", { packing: "issue" })}
        {card("Under production", d.underProduction.length, "#7c3aed", { batch: "Under Production" })}
      </div>
      {list("Delayed", d.delayed, "Nothing is delayed. 👍")}
      {list("Due in the next 7 days", d.due, "Nothing is due in the next 7 days.")}
      {list("Packing material problems", d.packingIssues, "No packing problems.")}
    </>
  );
}

export function Orders({ preset, setPreset, openId, setOpenId }) {
  const { tpoOrders } = useData();
  const [q, setQ] = useState(""); const [show, setShow] = useState("open"); const [batch, setBatch] = useState(""); const [type, setType] = useState("");
  const [pack, setPack] = useState(""); const [sort, setSort] = useState("oldest"); const [limit, setLimit] = useState(150);
  const today = todayISO();
  const f = preset || {};
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const due = f.due ? dashboardOf(tpoOrders.rows, today).due : null, late = f.delayed ? dashboardOf(tpoOrders.rows, today).delayed : null;
    const ids = (arr) => new Set(arr.map((o) => o.id));
    const dueIds = due && ids(due), lateIds = late && ids(late);
    const bs = f.batch || batch, pk = f.packing || pack;
    return tpoOrders.rows.filter((o) => !o.deleted_at
      && (show === "all" || (show === "open" ? isOpen(o) : !isOpen(o)))
      && (!s || [o.company_name, o.brand_name, o.order_qty, o.retention_approval_number].join(" ").toLowerCase().includes(s))
      && (!bs || o.batch_status === bs) && (!type || o.order_type === type)
      && (!pk || (pk === "issue" ? ["Not Available", "Partial"].includes(o.packing_overall_status) : o.packing_overall_status === pk))
      && (!dueIds || dueIds.has(o.id)) && (!lateIds || lateIds.has(o.id)))
      .sort((a, b) => ((a.actual_order_date || "") < (b.actual_order_date || "") ? -1 : 1) * (sort === "oldest" ? 1 : -1));
  }, [tpoOrders.rows, q, show, batch, type, pack, sort, preset, today]); // eslint-disable-line
  const setBatchStatus = async (o, v) => { const r = await run(supabase.from("tpo_orders").update({ batch_status: v }).eq("id", o.id), "Batch status updated"); if (r.ok) tpoOrders.reload(); };
  const edit = openId === "new" ? { draft: true } : openId ? { row: tpoOrders.rows.find((o) => o.id === openId) } : null;
  const clear = () => setPreset(null);
  return (
    <>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search party, brand, quantity, approval no." /></div>
        <select className="inp inp-filter" value={show} onChange={(e) => setShow(e.target.value)}><option value="open">Open orders</option><option value="finished">Closed orders</option><option value="all">All orders</option></select>
        <select className="inp inp-filter" value={batch} onChange={(e) => { setBatch(e.target.value); clear(); }}><option value="">Any batch status</option>{BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}</select>
        <select className="inp inp-filter" value={pack} onChange={(e) => { setPack(e.target.value); clear(); }}><option value="">Any packing status</option><option value="issue">Packing problems</option>{["Available", "Partial", "Not Available", "Not Added"].map((v) => <option key={v}>{v}</option>)}</select>
        <select className="inp inp-filter" value={type} onChange={(e) => setType(e.target.value)}><option value="">Any type</option>{ORDER_TYPES.map((v) => <option key={v}>{v}</option>)}</select>
        <select className="inp inp-filter" value={sort} onChange={(e) => setSort(e.target.value)}><option value="oldest">Oldest first</option><option value="newest">Newest first</option></select>
        <button className="btn-primary sm" onClick={() => setOpenId("new")}>＋ New order</button>
      </div>
      {preset && Object.keys(preset).length > 0 && <div className="rg-note grey" style={{ marginBottom: 8 }}>Showing the orders from the dashboard card. <button className="btn-ghost sm" onClick={clear}>Show all open orders</button></div>}
      <div className="small-muted" style={{ marginBottom: 6 }}>{rows.length} order{rows.length === 1 ? "" : "s"}</div>
      {tpoOrders.loading ? <div className="loading">Loading…</div> : rows.length === 0 ? <Empty>No order matches.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Order date</th><th>Party</th><th>Brand</th><th>Pack</th><th>Qty</th><th>Value</th><th>Dispatch</th><th>Batch status</th><th>Packing</th><th>Approval</th></tr></thead>
          <tbody>{rows.slice(0, limit).map((o) => {
            const late = isOpen(o) && o.expected_dispatch_date && o.expected_dispatch_date < today && o.order_status !== "Dispatched";
            return (
              <tr key={o.id} style={{ cursor: "pointer" }} onClick={() => setOpenId(o.id)}>
                <td>{fmtDate(o.actual_order_date)}</td><td><b>{o.company_name}</b>{o.order_status !== "New" && <small className="small-muted"> · {o.order_status}</small>}</td>
                <td>{o.brand_name}{o.order_type ? <small className="small-muted"> · {o.order_type}</small> : ""}</td><td>{o.pack_size}</td><td>{o.order_qty}</td><td>{o.order_value ? inr(o.order_value) : "—"}</td>
                <td style={late ? { color: "#b91c1c", fontWeight: 700 } : undefined}>{o.expected_dispatch_date ? fmtDate(o.expected_dispatch_date) : "—"}{late ? " ⚠" : ""}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <select className="tp-sel" style={{ background: BATCH_COLOR[o.batch_status] || "#94a3b8" }} value={o.batch_status} onChange={(e) => setBatchStatus(o, e.target.value)}>
                    {BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}</select></td>
                <td><Chip text={o.packing_overall_status} color={PACK_COLOR[o.packing_overall_status]} /></td><td>{o.retention_approval_number || "—"}</td>
              </tr>);
          })}</tbody></table>
          {rows.length > limit && <div style={{ padding: 8 }}><button className="btn-ghost" onClick={() => setLimit(limit + 200)}>Show more ({rows.length - limit} left)</button></div>}
        </div>)}
      {edit && (edit.draft || edit.row) && <OrderForm row={edit.row} onClose={() => setOpenId(null)} />}
    </>
  );
}

const DATE_FIELDS = ["order_date", "advance_received_date", "expected_dispatch_date"];
function OrderForm({ row, onClose }) {
  const d = useData();
  const { tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoOrders, tpoPacking } = d;
  const [ask, dialog] = useConfirm();
  const isNew = !row;
  const [f, setF] = useState(() => ({
    order_date: row?.order_date || todayISO(), advance_received_date: row?.advance_received_date || "", expected_dispatch_date: row?.expected_dispatch_date || "",
    company_name: row?.company_name || "", dealing_hand: row?.dealing_hand || "", brand_name: row?.brand_name || "", pack_size: row?.pack_size || "", order_qty: row?.order_qty || "",
    email_address: row?.email_address || "", contact_no: row?.contact_no || "", billing_address: row?.billing_address || "", delivery_address: row?.delivery_address || "",
    delivery_type: row?.delivery_type || "", dispatch_through: row?.dispatch_through || "", composition: row?.composition || "", instruction: row?.instruction || "",
    customer_care_info: row?.customer_care_info || "", rate_checked: row?.rate_checked || "No", retention_approval_number: row?.retention_approval_number || "", gst_no: row?.gst_no || "",
    mrp: row?.mrp || "", order_price: row?.order_price || "", order_value: row?.order_value ?? "", upload_url: row?.upload_url || "", order_status: row?.order_status || "New",
    batch_status: row?.batch_status || "No Status", remarks: row?.remarks || "", order_type: row?.order_type || "", classification: row?.classification || "", key_ingredients: row?.key_ingredients || "",
    party_id: row?.party_id || null, product_id: row?.product_id || null, ppc_id: row?.ppc_id || null,
  }));
  const saved = useMemo(() => (row ? tpoPacking.rows.filter((p) => p.order_id === row.id) : []), [tpoPacking.rows, row]);
  const [mats, setMats] = useState(() => saved.map((m) => ({ ...m })));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const parties = useMemo(() => tpoParties.rows.filter((p) => p.is_active), [tpoParties.rows]);
  const prodLabel = (p) => `${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}`;
  const products = useMemo(() => tpoProducts.rows.filter((p) => p.is_active), [tpoProducts.rows]);
  const comm = useMemo(() => (f.party_id && f.product_id ? tpoCommercials.rows.filter((c) => c.is_active && c.party_id === f.party_id && c.product_id === f.product_id) : []), [tpoCommercials.rows, f.party_id, f.product_id]);
  const ppc = comm.find((c) => c.id === f.ppc_id) || (comm.length === 1 ? comm[0] : null);
  const approval = useMemo(() => tpoApprovals.rows.find((a) => a.approval_number.toLowerCase() === f.retention_approval_number.trim().toLowerCase()), [tpoApprovals.rows, f.retention_approval_number]);
  const check = rateCheck({ order_qty: f.order_qty, order_value: nm(f.order_value) }, ppc);

  const pickParty = (name) => {
    const p = parties.find((x) => normName(x.name) === normName(name));
    if (!p) { setF((x) => ({ ...x, company_name: name, party_id: null, ppc_id: null })); return; }
    setF((x) => ({ ...x, company_name: p.name, party_id: p.id, ppc_id: null, email_address: x.email_address || p.email || "", contact_no: x.contact_no || p.phone || "", billing_address: x.billing_address || p.billing_address || "",
      delivery_address: x.delivery_address || p.delivery_address || "", delivery_type: x.delivery_type || p.delivery_type || "", dispatch_through: x.dispatch_through || p.dispatch_through || "", gst_no: x.gst_no || p.gst_no || "",
      customer_care_info: x.customer_care_info || [p.customer_care_no, p.customer_care_email].filter(Boolean).join(" · ") }));
  };
  const pickProduct = (label) => {
    const myLegacy = parties.find((x) => x.id === f.party_id)?.legacy_id;
    const sameBrand = products.filter((p) => normName(p.brand_name) === normName(label));
    const hit = products.find((p) => prodLabel(p) === label) || sameBrand.find((p) => (p.party_legacy_ids || []).includes(myLegacy)) || (sameBrand.length === 1 ? sameBrand[0] : null);
    if (!hit) { setF((x) => ({ ...x, brand_name: label, product_id: null, ppc_id: null })); return; }
    setF((x) => ({ ...x, brand_name: hit.brand_name, product_id: hit.id, ppc_id: null, pack_size: hit.pack_size || x.pack_size, composition: x.composition || hit.composition || "", instruction: x.instruction || hit.instruction || "",
      classification: x.classification || hit.classification || "", mrp: x.mrp || hit.mrp || "", retention_approval_number: x.retention_approval_number || hit.approval_number || "" }));
  };
  const addMat = () => setMats((m) => [...m, { _new: true, key: Math.random().toString(36).slice(2), item_type: "", required_qty: "", available_qty: "", remarks: "" }]);
  const setMat = (i, k, v) => setMats((m) => m.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const save = async () => {
    if (busy) return;
    if (!f.company_name.trim()) { toast("Enter the party (company) name.", "err"); return; }
    if (!f.brand_name.trim()) { toast("Enter the brand.", "err"); return; }
    const body = { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, DATE_FIELDS.includes(k) ? (v || null) : typeof v === "string" ? txt(v) : v])),
      company_name: f.company_name.trim(), brand_name: f.brand_name.trim(), order_value: nm(f.order_value) ?? 0, qty: qtyOf(f.order_qty) || null, rate_checked: f.rate_checked || "No",
      order_status: f.order_status, batch_status: f.batch_status, actual_order_date: actualOrderDate(f.order_date, f.advance_received_date),
      ppc_id: ppc?.id || f.ppc_id || null, default_rate_per_unit_ex_gst: ppc?.rate_per_unit_ex_gst ?? null, default_primary_pack: ppc?.primary_pack || null, default_shipper_with_box: ppc?.shipper_with_box_name || null };
    if (isNew) {
      const twin = repeatedOrder(tpoOrders.rows, { ...body, order_qty: f.order_qty });
      if (twin && !(await ask({ title: "Looks like a copy of an order", body: `An order from ${twin.company_name} for ${twin.brand_name}, ${twin.order_qty} pcs, dated ${fmtDate(twin.order_date || twin.actual_order_date)} already exists. Save this one as well?`, okText: "Save anyway" }))) return;
    }
    setBusy(true);
    const r = isNew ? await supabase.from("tpo_orders").insert(body).select("id").single() : await supabase.from("tpo_orders").update(body).eq("id", row.id).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const id = r.data.id;
    const keep = new Set(mats.filter((m) => m.id).map((m) => m.id));
    const gone = saved.filter((m) => !keep.has(m.id)).map((m) => m.id);
    if (gone.length) { const x = await run(supabase.from("tpo_packing").delete().in("id", gone)); if (!x.ok) { setBusy(false); return; } }
    for (const m of mats) {
      if (!String(m.item_type || "").trim()) continue;
      const req = Math.round(nm(m.required_qty) || 0), av = Math.round(nm(m.available_qty) || 0);
      const mb = { order_id: id, item_type: m.item_type.trim(), required_qty: req, available_qty: av, availability_status: availability(req, av), remarks: txt(m.remarks) };
      const w = m.id ? await run(supabase.from("tpo_packing").update(mb).eq("id", m.id)) : await run(supabase.from("tpo_packing").insert(mb));
      if (!w.ok) { setBusy(false); return; }
    }
    setBusy(false); toast(isNew ? "Order saved" : "Saved"); tpoOrders.reload(); tpoPacking.reload(); onClose();
  };
  const remove = async () => {
    if (!(await ask({ title: "Remove this order?", body: `${row.company_name} · ${row.brand_name}. It disappears from the lists; an owner can bring it back from the database.`, okText: "Remove", danger: true }))) return;
    const r = await run(supabase.from("tpo_orders").update({ deleted_at: new Date().toISOString() }).eq("id", row.id), "Order removed"); if (r.ok) { tpoOrders.reload(); onClose(); }
  };
  const T = (label, k, props = {}) => <Field label={label}><input className="form-inp" value={f[k]} onChange={set(k)} {...props} /></Field>;
  const A = (label, k, rows = 2) => <Field label={label}><textarea className="form-inp" rows={rows} value={f[k]} onChange={set(k)} /></Field>;
  const perPiece = nm(f.order_value) && qtyOf(f.order_qty) ? nm(f.order_value) / qtyOf(f.order_qty) : null;

  return (
    <Modal wide title={isNew ? "New order" : `${row.company_name} · ${row.brand_name}`} onClose={onClose}
      actions={<>{!isNew && <button className="btn-danger" onClick={remove} style={{ marginRight: "auto" }}>Remove</button>}<button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <h4 className="tp-h">Dates</h4>
      <div className="form-grid">
        {T("Order date", "order_date", { type: "date" })}{T("Advance received on", "advance_received_date", { type: "date" })}{T("Expected dispatch", "expected_dispatch_date", { type: "date" })}
        <Field label="Actual order date" hint="The advance date; without an advance, the order date."><input className="form-inp" value={actualOrderDate(f.order_date, f.advance_received_date) || ""} disabled /></Field>
      </div>
      <h4 className="tp-h">Party and product</h4>
      <div className="form-grid">
        <Field label="Party (company)" hint={f.party_id ? "Linked to the Parties list." : "Pick from the list to link it and fill the details."}>
          <input className="form-inp" list="tp-parties" value={f.company_name} onChange={(e) => pickParty(e.target.value)} /><datalist id="tp-parties">{parties.map((p) => <option key={p.id} value={p.name} />)}</datalist></Field>
        {T("Dealing hand", "dealing_hand")}
        <Field label="Brand" hint={f.product_id ? "Linked to the Products list." : "Pick from the list to link it and fill the details."}>
          <input className="form-inp" list="tp-products" value={f.brand_name} onChange={(e) => pickProduct(e.target.value)} /><datalist id="tp-products">{products.map((p) => <option key={p.id} value={prodLabel(p)} />)}</datalist></Field>
        {T("Pack size", "pack_size")}{T("Order quantity (pcs)", "order_qty", { inputMode: "numeric" })}
        <Field label="Order type"><select className="form-inp" value={f.order_type} onChange={set("order_type")}><option value="">—</option>{ORDER_TYPES.map((v) => <option key={v}>{v}</option>)}</select></Field>
        {T("Classification", "classification")}
      </div>
      {ppc && <div className="rg-note grey" style={{ marginBottom: 8 }}>Agreed terms: <b>₹{ppc.rate_per_unit_ex_gst ?? "?"}</b> per piece ex GST ({ppc.gst_percent}% GST){ppc.primary_pack ? ` · ${ppc.primary_pack}` : ""}{ppc.shipper_with_box_name ? ` · box: ${ppc.shipper_with_box_name}` : ""}.
        {check.state === "ok" && <b style={{ color: "#15803d" }}> The order value matches.</b>}{check.state === "differs" && <b style={{ color: "#b45309" }}> The order value ({inr(nm(f.order_value))}) differs from the agreed {inr(check.agreed.valueExGst)} ex GST / {inr(check.agreed.valueInclGst)} with GST.</b>}</div>}
      {!ppc && f.party_id && f.product_id && comm.length > 1 && <div className="rg-note amber" style={{ marginBottom: 8 }}>This party has {comm.length} agreed rates for this product. <select className="form-inp" style={{ maxWidth: 260 }} value={f.ppc_id || ""} onChange={set("ppc_id")}><option value="">Choose…</option>{comm.map((c) => <option key={c.id} value={c.id}>₹{c.rate_per_unit_ex_gst ?? "?"} · {c.source_list || ""} {c.primary_pack || ""}</option>)}</select></div>}
      <div className="form-grid">
        {T("Order value (₹)", "order_value", { inputMode: "decimal" })}{T("Order price (note)", "order_price")}{T("MRP", "mrp")}
        <Field label="Rate approved"><select className="form-inp" value={f.rate_checked} onChange={set("rate_checked")}><option>No</option><option>Yes</option></select></Field>
      </div>
      {perPiece != null && <div className="small-muted" style={{ marginTop: -6, marginBottom: 8 }}>That is about ₹{perPiece.toFixed(2)} per piece.</div>}
      <h4 className="tp-h">Approval and product details</h4>
      <div className="form-grid">
        <Field label="Approval number" hint={approval ? `${approval.cosmetic_name || ""} · ${approval.category}` : "Pick an approval from the list."}>
          <input className="form-inp" list="tp-approvals" value={f.retention_approval_number} onChange={set("retention_approval_number")} /><datalist id="tp-approvals">{tpoApprovals.rows.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.approval_number}>{a.cosmetic_name}</option>)}</datalist></Field>
        {T("Key ingredients (comma separated)", "key_ingredients")}{T("GST no.", "gst_no")}
      </div>
      {approval?.ingredients_list && <details className="tp-ing"><summary>Ingredients of {approval.approval_number}</summary><div>{approval.ingredients_list}</div>
        <button className="btn-ghost sm" onClick={() => setF((x) => ({ ...x, composition: x.composition || approval.ingredients_list }))}>Use as composition</button></details>}
      {A("Composition", "composition")}{A("Instruction", "instruction")}
      <h4 className="tp-h">Contact and delivery</h4>
      <div className="form-grid">{T("Email", "email_address")}{T("Contact no.", "contact_no")}{T("Delivery type", "delivery_type")}{T("Dispatch through", "dispatch_through")}</div>
      {A("Billing address", "billing_address")}{A("Delivery address", "delivery_address")}{T("Customer care info", "customer_care_info")}
      <h4 className="tp-h">Tracking</h4>
      <div className="form-grid">
        <Field label="Order status"><select className="form-inp" value={f.order_status} onChange={set("order_status")}>{ORDER_STATUSES.map((v) => <option key={v}>{v}</option>)}</select></Field>
        <Field label="Batch status"><select className="form-inp" value={f.batch_status} onChange={set("batch_status")}>{BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}</select></Field>
        {T("Order file link", "upload_url")}
      </div>
      {A("Remarks", "remarks")}
      <h4 className="tp-h">Packing materials</h4>
      <datalist id="tp-pack-items">{PACK_ITEMS.map((v) => <option key={v} value={v} />)}</datalist>
      {mats.length === 0 && <div className="small-muted" style={{ marginBottom: 6 }}>No packing materials added yet.</div>}
      {mats.map((m, i) => {
        const st = availability(m.required_qty, m.available_qty);
        return (
          <div key={m.id || m.key} className="tp-mat">
            <input className="form-inp" list="tp-pack-items" placeholder="Item (label, carton, tube…)" value={m.item_type} onChange={(e) => setMat(i, "item_type", e.target.value)} />
            <input className="form-inp" placeholder="Required" inputMode="numeric" value={m.required_qty} onChange={(e) => setMat(i, "required_qty", e.target.value)} />
            <input className="form-inp" placeholder="Available" inputMode="numeric" value={m.available_qty} onChange={(e) => setMat(i, "available_qty", e.target.value)} />
            <Chip text={st} color={PACK_COLOR[st]} />
            <input className="form-inp" placeholder="Remarks" value={m.remarks || ""} onChange={(e) => setMat(i, "remarks", e.target.value)} />
            <button className="icon-btn" onClick={() => setMats((x) => x.filter((_, j) => j !== i))} title="Remove">✕</button>
          </div>);
      })}
      <button className="btn-ghost sm" onClick={addMat}>＋ Add a packing material</button>
      {dialog}
    </Modal>
  );
}
