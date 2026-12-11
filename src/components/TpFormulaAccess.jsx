import { useState } from "react";
import { supabase } from "../supabase";
import { toast, useData } from "../lib/data";
import { fmtDate } from "../lib/dates";
import { Modal } from "./ui";

// Owners only: who can see formulas and their calculations (Raw material needed). Anyone listed here sees ingredient lists and kg; everyone else does not.
// People other than Sangeeta Verma are shown in amber so the owner always knows who else can see the formulas.
const HOME = "Sangeeta Verma";
export default function TpFormulaAccess({ access }) {
  const { me, isOwner, profiles } = useData(); const [dlg, setDlg] = useState(false); const [busy, setBusy] = useState(false);
  if (!isOwner || access.error) return null; // not an owner, or the access table is not in the database yet
  const people = profiles.rows.filter((p) => p.status === "approved");
  const nameOf = (id) => people.find((p) => p.id === id)?.full_name || "Unknown";
  const who = access.rows.map((r) => ({ ...r, name: nameOf(r.user_id) })).sort((a, b) => a.name.localeCompare(b.name));
  const others = who.filter((w) => w.name !== HOME), mine = who.some((w) => w.user_id === me.id);
  const toggle = async (p, on) => {
    setBusy(true);
    const r = on ? await supabase.from("formula_access").insert({ user_id: p.id, granted_by_name: me.full_name }) : await supabase.from("formula_access").delete().eq("user_id", p.id);
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return; }
    await access.reload(); toast(on ? `${p.full_name} can now see formulas` : `${p.full_name} can no longer see formulas`);
  };
  return (<>
    <div className="rg-note" style={{ background: others.length ? "#fffbeb" : "#f1f5f9", border: `1px solid ${others.length ? "#fcd34d" : "#cbd5e1"}`, color: "#1f2937", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
      <span>🔒 <b>Formulas and calculations</b> (ingredients, Raw material needed) can be seen by: {who.length ? who.map((w, i) => <span key={w.user_id}>{i ? ", " : ""}<b style={w.name !== HOME ? { color: "#b45309" } : undefined}>{w.name}</b></span>) : <b>nobody</b>}.</span>
      {others.length > 0 && <span style={{ color: "#b45309", fontWeight: 600 }}>⚠ {others.map((o) => o.name).join(", ")} {others.length === 1 ? "is" : "are"} not {HOME}.</span>}
      {!mine && <span className="small-muted">You cannot see them yourself unless you switch it on for yourself.</span>}
      <button type="button" className="btn-ghost sm" style={{ marginLeft: "auto" }} onClick={() => setDlg(true)}>Change who can see</button>
    </div>
    {dlg && <Modal title="Who can see formulas and calculations" onClose={() => setDlg(false)} actions={<button className="btn-primary" onClick={() => setDlg(false)}>Done</button>}>
      <p className="modal-text" style={{ marginBottom: 8 }}>Tick the people who may see ingredient lists, kg needed and the Raw material needed report. Their screens show the formulas straight away; everyone else sees nothing. Only owners can change this.</p>
      <div style={{ maxHeight: "50vh", overflowY: "auto" }}>{people.map((p) => { const g = who.find((w) => w.user_id === p.id); return (
        <label key={p.id} className="chk" style={{ display: "flex", gap: 8, padding: "6px 4px", alignItems: "center" }}>
          <input type="checkbox" disabled={busy} checked={!!g} onChange={(e) => toggle(p, e.target.checked)} />
          <span><b>{p.full_name}</b>{p.full_name === HOME && <span className="small-muted"> · always</span>}{g?.created_at && p.full_name !== HOME && <span className="small-muted"> · switched on {fmtDate(g.created_at)}{g.granted_by_name ? ` by ${g.granted_by_name}` : ""}</span>}</span></label>); })}</div>
    </Modal>}
  </>);
}
