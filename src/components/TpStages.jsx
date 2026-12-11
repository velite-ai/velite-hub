import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { todayISO, fmtDate } from "../lib/dates";
import { STAGES, suggestDue, lateDays } from "../lib/tpRules";

// The six stages of an order, each with a due date, an owner and a done date. Every change is saved at once (no Save button) and logged.
export default function TpStages({ orderId, expectedDispatch, hands = [], onChanged }) {
  const [rows, setRows] = useState(null); const today = todayISO();
  const load = () => supabase.from("tpo_order_stages").select("*").eq("order_id", orderId).then(({ data, error }) => { if (error) toast(error.message, "err"); else setRows(data || []); });
  useEffect(() => { load(); }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  const by = Object.fromEntries((rows || []).map((x) => [x.stage, x]));
  const save = async (stage, patch) => {
    const cur = by[stage];
    const r = cur ? await supabase.from("tpo_order_stages").update(patch).eq("id", cur.id) : await supabase.from("tpo_order_stages").insert({ order_id: orderId, stage, ...patch });
    if (r.error) { toast(r.error.message, "err"); return; }
    await load(); onChanged?.();
  };
  const suggest = async () => {
    const sg = suggestDue(expectedDispatch); const todo = STAGES.filter(([k]) => !by[k]?.due_date);
    if (!todo.length) { toast("Every stage already has a due date."); return; }
    const r = await supabase.from("tpo_order_stages").upsert(todo.map(([k]) => ({ order_id: orderId, stage: k, due_date: sg[k], ...(by[k] ? { id: by[k].id } : {}) })), { onConflict: "order_id,stage" });
    if (r.error) { toast(r.error.message, "err"); return; }
    await load(); onChanged?.(); toast("Due dates suggested. Change any that do not fit.");
  };
  if (!rows) return <div className="small-muted">Loading the stages…</div>;
  return (
    <div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <button type="button" className="btn-ghost sm" onClick={suggest} disabled={!expectedDispatch} title={expectedDispatch ? "" : "Enter the expected dispatch date first"}>✨ Suggest due dates from the dispatch date</button>
        <span className="small-muted">Saved as you change them. A stage turns red when its due date has passed and it is not done.</span>
      </div>
      <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Stage</th><th>Due date</th><th>Responsible</th><th>Done</th></tr></thead>
        <tbody>{STAGES.map(([k, label]) => { const x = by[k]; const late = lateDays(x, today); return (
          <tr key={k} style={late ? { background: "#fef2f2" } : undefined}>
            <td><b>{label}</b>{late > 0 && <small style={{ color: "#b91c1c", marginLeft: 6 }}>{late} {late === 1 ? "day" : "days"} late</small>}</td>
            <td><input className="form-inp" type="date" style={{ maxWidth: 150 }} defaultValue={x?.due_date || ""} key={`${k}-${x?.due_date || ""}`} onBlur={(e) => { if ((e.target.value || null) !== (x?.due_date || null)) save(k, { due_date: e.target.value || null }); }} /></td>
            <td><input className="form-inp" list="tp-stage-owners" style={{ maxWidth: 160 }} defaultValue={x?.owner_name || ""} key={`${k}o-${x?.owner_name || ""}`} onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (x?.owner_name || null)) save(k, { owner_name: v }); }} /></td>
            <td>{x?.done_date ? <span style={{ color: "#15803d" }}>✔ {fmtDate(x.done_date)} <button type="button" className="btn-ghost sm" onClick={() => save(k, { done_date: null })}>Undo</button></span> : <button type="button" className="btn-ghost sm" onClick={() => save(k, { done_date: today })}>Mark done today</button>}</td>
          </tr>); })}</tbody></table></div>
      <datalist id="tp-stage-owners">{hands.map((h) => <option key={h} value={h} />)}</datalist>
    </div>);
}
