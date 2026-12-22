import { useEffect, useState } from "react";
import { Who } from "./Avatar";
import { supabase } from "../supabase";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { GROUP_LABEL } from "../lib/packGroup";
import { fieldLabel, QUIET_FIELDS } from "../lib/tpRules";

// Change log of one order: who changed which field, from what to what, and when (table tpo_order_log, filled by a database trigger).
export default function TpOrderLog({ orderId, lookup = {} }) {
  const [rows, setRows] = useState(null); const [err, setErr] = useState(""); const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.from("tpo_order_log").select("id,field,old_value,new_value,changed_by_name,changed_at").eq("order_id", orderId).order("changed_at", { ascending: false }).order("id", { ascending: false }).limit(300)
      .then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); else setRows(data || []); });
    return () => { live = false; };
  }, [orderId]);
  const show = (field, v) => {
    if (v == null || v === "") return <span className="small-muted">empty</span>;
    if (/_date$/.test(field) && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtDate(v);
    if (field === "urgent") return v === "true" ? "Yes" : "No";
    if (field === "pack_group") return GROUP_LABEL[v] || v;
    if (field === "deleted_at") return fmtDateTime(v);
    return lookup[v] || v;
  };
  if (err) return <div className="rg-note amber">The history could not be loaded: {err}</div>;
  if (!rows) return <div className="small-muted">Loading the history…</div>;
  const list = all ? rows : rows.filter((r) => !QUIET_FIELDS.has(r.field));
  return (
    <div>
      <div className="small-muted" style={{ marginBottom: 6 }}>Every change made to this order from {rows.length ? "the day logging started" : "now on"}. Older edits were not recorded.{" "}
        <label style={{ marginLeft: 8 }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show every field (links and copies too)</label></div>
      {list.length === 0 ? <div className="small-muted">No changes recorded yet.</div> : (
        <div className="table-wrap" style={{ maxHeight: 260, overflow: "auto" }}><table className="tbl qc-tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th>From</th><th>To</th></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id}><td style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.changed_at)}</td><td><Who name={r.changed_by_name} size={20} bold={false} /></td><td><b>{fieldLabel(r.field)}</b></td>
              {r.field === "order_created" ? <td colSpan={2}>{r.new_value}</td> : <><td>{show(r.field, r.old_value)}</td><td>{show(r.field, r.new_value)}</td></>}</tr>))}</tbody></table></div>)}
    </div>);
}
