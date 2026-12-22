import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { availability } from "../lib/tpOrders";
import { kindOf } from "../lib/tpOrderFlow";
import { purchaseByName } from "../lib/tpReadiness";
import { lineNote } from "../lib/packLineNote";
import { Thumb } from "../pages/TpMasters";

const n0 = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
export const kindOfMaterial = (m) => { const k = String(m?.print_kind || "").toLowerCase(); return k === "printed" || k === "unprinted" ? k : kindOf(m?.material_name); };

// Searchable chooser: Purchase items with their live stock (the list can hold thousands of names)
function MatPicker({ value, items, onPick, onAdd }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = open ? (words.length ? items.filter((m) => { const l = m.material_name.toLowerCase(); return words.every((w) => l.includes(w)); }) : items) : [];
  return (
    <div style={{ position: "relative", minWidth: 0, flex: 1 }}>
      <input className="form-inp" title={value || ""} placeholder="Search the Purchase list" value={open ? q : value || ""} onFocus={() => { setOpen(true); setQ(""); }} onChange={(e) => setQ(e.target.value)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && (
        <div className="pk-pop">
          <div className="small-muted" style={{ padding: "4px 8px" }}>{hits.length} match{hits.length === 1 ? "" : "es"}{hits.length > 40 ? ". Type more to narrow" : ""}</div>
          {hits.slice(0, 40).map((m) => <div key={m.purchase_key} className="pk-opt" style={{ fontWeight: m.material_name === value ? 700 : 400 }} onMouseDown={(e) => { e.preventDefault(); onPick(m); setOpen(false); }}><span>{m.material_name}</span><small className="small-muted">stock {n0(Math.max(0, Number(m.stock_qty) || 0))}</small></div>)}
          <div className="pk-opt" style={{ borderTop: "1px solid var(--line, #ddd)", color: "var(--accent, #0a7)" }} onMouseDown={(e) => { e.preventDefault(); setOpen(false); onAdd(q); }}>Not in the Purchase list? Ask Purchase to add it…</div>
        </div>)}
    </div>);
}

// The one packing list of an order. Items and stock come from the Purchase app; result = the order's readiness worked out from the lines on screen (null for orders that are no longer checked).
export default function PackingList({ orderId, orderQty, mats, setMat, setMats, materials, result, reserves, reloadReserves, askedNames, onAsk, onSuggest, onRemove }) {
  const items = useMemo(() => materials.filter((m) => m.is_active !== false && m.purchase_key && m.material_name), [materials]);
  const byName = useMemo(() => purchaseByName(materials), [materials]);
  const [busy, setBusy] = useState(null);
  const lineOf = new Map((result?.lines || []).map((l) => [l.ref, l]));
  const held = new Map((reserves || []).filter((r) => r.order_id === orderId).map((r) => [r.purchase_key, Number(r.qty) || 0]));
  const needOf = (key) => (result?.lines || []).filter((l) => l.key === key && l.state === "ok").reduce((a, l) => a + l.need, 0);
  const act = async (key, qty) => {
    setBusy(key);
    const x = qty ? await supabase.from("tpo_pm_reserve").upsert({ order_id: orderId, purchase_key: key, qty }, { onConflict: "order_id,purchase_key" }) : await supabase.from("tpo_pm_reserve").delete().eq("order_id", orderId).eq("purchase_key", key);
    if (x.error) toast(x.error.message, "err"); else { await reloadReserves(); toast(qty ? `${n0(qty)} reserved for this order` : "Reservation released"); }
    setBusy(null);
  };
  const add = () => setMats((m) => [...m, { key: Math.random().toString(36).slice(2), item_type: "", kind: "unprinted", by_party: false, ratio: 1, required_qty: orderQty > 0 ? String(orderQty) : "", available_qty: "", remarks: "" }]);
  return (
    <div className="pk">
      {mats.length > 0 && <div className="pk-row pk-head"><span>Item (Purchase app)</span><span>Needed</span><span>In stock</span><span>Reserve</span><span>Result</span><span>Expected on</span><span>By party</span><span /></div>}
      {mats.length === 0 && <div className="small-muted" style={{ marginBottom: 6 }}>No items yet. Add every item the product needs: bottle, cap, pump, tube, label, carton…</div>}
      {mats.map((m) => {
        const id = m.id || m.key, named = String(m.item_type || "").trim(), pm = named && !m.by_party ? byName.get(named.toUpperCase()) : null, l = lineOf.get(id), h = pm ? held.get(pm.purchase_key) || 0 : 0, need = pm ? needOf(pm.purchase_key) : 0;
        const stock = pm ? Math.max(0, Number(pm.stock_qty) || 0) : 0, note = lineNote(m, orderQty), asked = askedNames.has(named.toLowerCase());
        const short = l ? l.short : Math.max(0, (Number(m.required_qty) || 0) - stock);
        const res = !named ? null : m.by_party ? <span className="small-muted">From the party</span> : !pm ? <b style={{ color: "#b45309" }}>{asked ? "Asked Purchase" : "Choose the Purchase item"}</b>
          : !(Number(m.required_qty) > 0) ? <b style={{ color: "#b45309" }}>Enter the quantity</b> : result?.packingDone ? <span className="small-muted">Issued</span> : short > 0 ? <b style={{ color: "#b91c1c" }}>Short {n0(short)}</b> : <b style={{ color: "#15803d" }}>✓ Enough</b>;
        return (
          <div key={id} className="pk-row">
            <div className="pk-item">
              {m._adding
                ? <><input className="form-inp" autoFocus placeholder="Name of the item Purchase should add" value={m._newName || ""} onChange={(e) => setMat(id, "_newName", e.target.value)} /><button type="button" className="btn-primary sm" onClick={() => onAsk(m, kindOf(m._newName), m._newName)}>Ask Purchase</button><button type="button" className="btn-ghost sm" onClick={() => setMat(id, "_adding", false)}>Cancel</button></>
                : <>{pm?.photo_path ? <Thumb path={pm.photo_path} size={34} /> : null}<MatPicker value={m.item_type} items={items} onPick={(x) => onRemove(m, x.material_name, () => { setMat(id, "item_type", x.material_name); setMat(id, "kind", kindOfMaterial(x)); })} onAdd={(q) => { setMat(id, "_newName", q || ""); setMat(id, "_adding", true); }} /></>}
            </div>
            <label className="pk-c" data-l="Needed"><input className="form-inp" aria-label="Needed" inputMode="numeric" value={m.required_qty ?? ""} onChange={(e) => setMat(id, "required_qty", e.target.value)} /></label>
            <div className="pk-c" data-l="In stock">{pm ? <span title="Live stock in the Purchase app"><b>{n0(stock)}</b></span> : m.by_party ? <input className="form-inp" aria-label="In stock" title="Received from the party" placeholder="received" inputMode="numeric" value={m.available_qty ?? ""} onChange={(e) => setMat(id, "available_qty", e.target.value)} /> : "—"}</div>
            <div className="pk-c" data-l="Reserve">{!pm ? "—" : !orderId ? <span className="small-muted">after saving</span> : result?.packingDone || !result ? (h ? n0(h) : "—") : h > 0
              ? <span><b>{n0(h)}</b> <button type="button" className="link-btn" disabled={busy === pm.purchase_key} onClick={() => act(pm.purchase_key, 0)}>Release</button>{need > 0 && h !== need && <button type="button" className="btn-ghost sm" style={{ color: "#b45309" }} disabled={busy === pm.purchase_key} title={`This order needs ${n0(need)}`} onClick={() => act(pm.purchase_key, need)}>Change to {n0(need)}</button>}</span>
              : <button type="button" className="btn-ghost sm" disabled={!(need > 0) || busy === pm.purchase_key} title="Keep this quantity for this order" onClick={() => act(pm.purchase_key, need)}>Reserve</button>}</div>
            <div className="pk-c" data-l="Result"><span>{res}{l?.state === "ok" && l.key && short > 0 && stock >= l.need && <small className="small-muted" style={{ display: "block" }}>the rest is kept for other orders</small>}</span></div>
            <label className="pk-c" data-l="Expected on"><input className="form-inp" type="date" title="When the material is due to arrive" value={m.expected_date || ""} onChange={(e) => setMat(id, "expected_date", e.target.value)} /></label>
            <label className="pk-c" data-l="Supplied by the party"><input type="checkbox" aria-label="Supplied by the party" checked={!!m.by_party} onChange={(e) => { const v = e.target.checked; if (v) onRemove(m, null, () => setMat(id, "by_party", true)); else setMat(id, "by_party", false); }} /></label>
            <button type="button" className="icon-btn" title="Remove this item" onClick={() => onRemove(m, null, () => setMats((x) => x.filter((y) => (y.id || y.key) !== id)))}>✕</button>
            {(m._reserved || note) && <div className="rg-note amber pk-note">{m._reserved ? "Reserved for this order but missing from its list, so it is shown here. Press Save to keep it. " : ""}{note ? `⚠ ${note}` : ""}</div>}
          </div>); })}
      <div style={{ marginTop: 6 }}><button type="button" className="btn-ghost sm" onClick={add}>＋ Add an item</button><button type="button" className="btn-ghost sm" style={{ marginLeft: 6 }} onClick={onSuggest} title="Adds the BOM's packing items that are matched to a Purchase item">Suggest items from the BOM</button></div>
    </div>);
}
// what is saved with a line: the live stock (or the quantity typed by hand) and the status it gives
export const savedStock = (m, byName) => { const pm = m.by_party ? null : byName.get(String(m.item_type || "").trim().toUpperCase()); const av = pm ? Math.round(Math.max(0, Number(pm.stock_qty) || 0)) : Math.round(Number(String(m.available_qty ?? "").replace(/,/g, "")) || 0); return { av, status: availability(Math.round(Number(String(m.required_qty ?? "").replace(/,/g, "")) || 0), av) }; };
