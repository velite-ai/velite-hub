import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Empty, SearchBox, useConfirm } from "./ui";
import { downloadCsv } from "../lib/csv";
import { dmy } from "../lib/quoteRules";
import { GST_RATES, gstDoubts, hsnOk, isConfirmed } from "../lib/gstRates";

const has = (v) => v !== "" && v != null;
// One-time job for Accounts: confirm the HSN and GST rate of every product. Proforma invoices then use them by themselves.
export default function QuoteGst({ canEdit }) {
  const [list, setList] = useState(null); const [err, setErr] = useState(""); const [draft, setDraft] = useState({}); const [sel, setSel] = useState(new Set());
  const [show, setShow] = useState("todo"); const [firm, setFirm] = useState(""); const [q, setQ] = useState(""); const [limit, setLimit] = useState(100); const [busy, setBusy] = useState(false); const [ask, dialog] = useConfirm();
  const load = useCallback(async () => { const { data, error } = await supabase.rpc("zq_gst_list"); if (error) { setErr(error.message); setList([]); } else { setErr(""); setList(Array.isArray(data) ? data : []); } }, []);
  useEffect(() => { load(); }, [load]);
  const val = (r) => ({ hsn: draft[r.key]?.hsn ?? r.hsn ?? r.sug_hsn ?? "", gst: draft[r.key]?.gst ?? r.gst ?? r.sug_gst ?? "" });
  const edit = (r, k, v) => setDraft((x) => ({ ...x, [r.key]: { ...x[r.key], [k]: v } }));
  const changed = (r) => { const v = val(r); return isConfirmed(r) && (v.hsn !== r.hsn || Number(v.gst) !== Number(r.gst)); };
  const all = list || [];
  const by = { todo: (r) => !isConfirmed(r), used: (r) => !isConfirmed(r) && r.used > 0, doubt: (r) => gstDoubts(r, val(r)).length > 0, done: isConfirmed, all: () => true };
  const text = (r) => `${r.approval_no || ""} ${r.name || ""} ${(r.brands || []).join(" ")} ${r.bom_brands || ""} ${val(r).hsn}`.toLowerCase();
  const inFirm = all.filter((r) => !firm || (firm === "VP" ? /^VP/i : /^R?VH/i).test(r.approval_no || ""));
  const rows = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return inFirm.filter((r) => by[show](r) && w.every((x) => text(r).includes(x))); }, [list, show, firm, q, draft]); // eslint-disable-line
  const picked = rows.filter((r) => sel.has(r.key));
  const done = all.filter(isConfirmed).length;
  const tick = (k) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const save = async (rs) => {
    const bad = rs.filter((r) => { const v = val(r); return !hsnOk(v.hsn) || !has(v.gst); });
    if (bad.length) return toast(`HSN (4, 6 or 8 digits) and GST are needed for: ${bad.slice(0, 4).map((r) => r.approval_no || r.name).join(", ")}${bad.length > 4 ? ` and ${bad.length - 4} more` : ""}`, "err");
    if (rs.length > 1) { const n = GST_RATES.map((g) => [g, rs.filter((r) => Number(val(r).gst) === g).length]).filter((x) => x[1]); if (!(await ask({ title: `Confirm ${rs.length} products?`, body: n.map(([g, c]) => `${c} at GST ${g}%`).join("\n") + "\n\nNew proforma invoices will use these rates. You can still change a rate later.", okText: "Confirm" }))) return; }
    setBusy(true); const { error } = await supabase.rpc("zq_gst_save", { p_rows: rs.map((r) => ({ key: r.key, approval_no: r.approval_no, name: r.name, hsn: String(val(r).hsn).trim(), gst: Number(val(r).gst) })) }); setBusy(false);
    if (error) return toast(error.message, "err");
    toast(rs.length === 1 ? "GST rate confirmed" : `${rs.length} GST rates confirmed`); setDraft((x) => { const n = { ...x }; rs.forEach((r) => delete n[r.key]); return n; }); setSel(new Set()); load();
  };
  const brands = (r) => (r.brands || []).length ? r.brands.join(", ") : String(r.bom_brands || "").replace(/^\s*\d{1,2}\.\d{1,2}\.\d{4}\s*/, "").replace(/\s*\n\s*/g, " ").trim();
  const csv = () => downloadCsv("HSN and GST rates.csv", [["Approval no.", "Product", "Brands", "HSN", "GST %", "Status", "Confirmed by", "Confirmed on", "To check"], ...rows.map((r) => { const v = val(r); return [r.approval_no || "", r.name, brands(r), v.hsn, v.gst, isConfirmed(r) ? "Confirmed" : has(v.gst) ? "Suggested from Zoho" : "Not known", r.by || "", r.at ? dmy(r.at) : "", gstDoubts(r, v).join("; ")]; })]);
  if (!list) return <div className="loading">Loading…</div>;
  const CHIP = [["todo", "To confirm"], ["used", "To confirm · used this year"], ["doubt", "Please check"], ["done", "Confirmed"], ["all", "All"]];
  return <div>
    {dialog}
    {err && <Empty>{err}</Empty>}
    <div style={{ background: done === all.length && done ? "#ecfdf5" : "#fffbeb", border: "1px solid #fcd34d", borderRadius: 8, padding: "8px 12px", marginBottom: 10, fontSize: 14 }}><b>{done} of {all.length} products confirmed.</b> {canEdit ? "Check the HSN, choose the GST rate and press Confirm. It is needed only once for each product; new proforma invoices then use it." : "Only the Accounts team and the owners can change these."}</div>
    <div className="nx-chips">{CHIP.map(([k, l]) => <button key={k} className={show === k ? "on" : ""} aria-pressed={show === k} style={show === k ? { background: "#1d4ed8", color: "#fff", borderColor: "#1d4ed8" } : undefined} onClick={() => { setShow(k); setSel(new Set()); setLimit(100); }}>{l} <b>{inFirm.filter(by[k]).length}</b></button>)}</div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0" }}>
      <div style={{ flex: "1 1 240px", maxWidth: 360 }}><SearchBox value={q} onChange={(v) => { setQ(v); setSel(new Set()); }} placeholder="Product, brand, approval no. or HSN…" /></div>
      <select className="inp" style={{ width: "auto" }} value={firm} onChange={(e) => { setFirm(e.target.value); setSel(new Set()); }}><option value="">Both companies</option><option value="VH">Velite Healthcare (RVH)</option><option value="VP">Velite Pharmaceuticals (VP)</option></select>
      <button className="btn-ghost sm" onClick={csv}>⬇ Download for Excel</button>
    </div>
    {canEdit && picked.length > 0 && <div className="nx-bulk"><b>{picked.length} ticked</b>
      <span>Set GST:</span>{GST_RATES.map((g) => <button key={g} className="btn-ghost sm" onClick={() => setDraft((x) => ({ ...x, ...Object.fromEntries(picked.map((r) => [r.key, { ...x[r.key], gst: g }])) }))}>{g}%</button>)}
      <button className="btn-ghost sm" onClick={() => { const h = window.prompt("HSN for the ticked products (4, 6 or 8 digits)"); if (h == null) return; if (!hsnOk(h)) return toast("The HSN must be 4, 6 or 8 digits", "err"); setDraft((x) => ({ ...x, ...Object.fromEntries(picked.map((r) => [r.key, { ...x[r.key], hsn: h.trim() }])) })); }}>Set HSN…</button>
      <button className="btn-primary sm" disabled={busy} onClick={() => save(picked)}>✔ Confirm {picked.length}</button></div>}
    {rows.length === 0 ? <Empty>{show === "todo" || show === "used" ? "Nothing left to confirm here." : "No product matches."}</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr>
      {canEdit && <th><input type="checkbox" title="Tick all shown" checked={rows.slice(0, limit).every((r) => sel.has(r.key))} onChange={(e) => setSel(e.target.checked ? new Set(rows.slice(0, limit).map((r) => r.key)) : new Set())} /></th>}
      <th>Approval no.</th><th>Product</th><th>HSN</th><th>GST rate</th><th>Status</th>{canEdit && <th />}</tr></thead><tbody>
      {rows.slice(0, limit).map((r) => { const v = val(r), dbt = gstDoubts(r, v), ok = isConfirmed(r), ch = changed(r); return <tr key={r.key}>
        {canEdit && <td><input type="checkbox" checked={sel.has(r.key)} onChange={() => tick(r.key)} /></td>}
        <td style={{ whiteSpace: "nowrap" }}><b>{r.approval_no || "—"}</b></td>
        <td>{r.name}{brands(r) && <small className="small-muted" style={{ display: "block" }}>{brands(r).slice(0, 160)}</small>}</td>
        <td>{canEdit ? <input className="inp" style={{ width: 105 }} inputMode="numeric" aria-label="HSN" value={v.hsn} onChange={(e) => edit(r, "hsn", e.target.value)} /> : v.hsn || "—"}</td>
        <td>{canEdit ? <select className="inp" style={{ width: 90, fontWeight: 700 }} aria-label="GST rate" value={has(v.gst) ? String(Number(v.gst)) : ""} onChange={(e) => edit(r, "gst", e.target.value === "" ? "" : Number(e.target.value))}><option value="">Choose…</option>{GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}</select> : has(v.gst) ? `${v.gst}%` : "—"}</td>
        <td>{ok && !ch ? <span style={{ color: "#047857" }}>✔ {r.by || "Confirmed"}<small className="small-muted" style={{ display: "block" }}>{dmy(r.at)}</small></span> : ch ? <b style={{ color: "#b45309" }}>Changed, not saved</b> : has(r.sug_gst) ? <span className="small-muted">Suggested from Zoho</span> : <span style={{ color: "#b91c1c" }}>Not known</span>}
          {dbt.map((x) => <small key={x} style={{ display: "block", color: "#b45309" }}>⚠ {x}</small>)}</td>
        {canEdit && <td>{(!ok || ch) && <button className="btn-primary sm" disabled={busy} onClick={() => save([r])}>Confirm</button>}</td>}</tr>; })}
    </tbody></table></div>}
    {rows.length > limit && <button className="btn-ghost" onClick={() => setLimit(limit + 100)}>Show more ({rows.length - limit} left)</button>}
  </div>;
}
