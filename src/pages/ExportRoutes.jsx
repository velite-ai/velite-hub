import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { run, toast } from "../lib/data";
import { Modal, Field, Empty, useConfirm } from "../components/ui";
import { routesOf } from "../lib/exportRoutes";
import { fmtD } from "../lib/qc";

// Ports & destinations: what the Hub fills in when a buyer is chosen in a shipment. New ones arrive by themselves when a shipment is saved.
export default function Routes({ rows, parties, reload }) {
  const [edit, setEdit] = useState(null);
  const groups = useMemo(() => parties.map((p) => ({ p, list: routesOf(rows, p.id) })).filter((g) => g.list.length).sort((a, b) => a.p.country.localeCompare(b.p.country) || a.p.name.localeCompare(b.p.name)), [rows, parties]);
  return (
    <>
      <div className="qc-filters" style={{ marginBottom: 8 }}><div className="small-muted" style={{ flex: 1 }}>These fill in by themselves when you choose the buyer in a shipment. A new one is added when you save a shipment. Changes here are used only for new shipments.</div>
        <button className="btn-primary sm" onClick={() => setEdit({})}>＋ Add</button></div>
      {groups.length === 0 ? <Empty>Nothing yet. Type the port and destination in a shipment and save it: they will appear here.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Buyer</th><th>Entry point</th><th>Port of discharge</th><th>Final destination</th><th>Last used</th><th></th></tr></thead>
          <tbody>{groups.flatMap(({ p, list }) => list.map((r, i) => (
            <tr key={r.id} className="qc-tr" onClick={() => setEdit(r)}><td><b>{p.name}</b> <small className="small-muted">{p.country}</small></td><td>{r.entry_point || p.entry_point || "—"}</td><td>{r.port_discharge || "—"}</td><td>{r.final_destination || "—"}</td>
              <td>{fmtD(String(r.last_used || "").slice(0, 10))}{i === 0 && list.length > 1 && <div><small style={{ color: "#15803d" }}>fills first</small></div>}</td><td><button className="btn-ghost sm">Edit</button></td></tr>)))}</tbody></table></div>)}
      {edit && <RouteForm row={edit.id ? edit : null} parties={parties} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}

function RouteForm({ row, parties, onClose, onSaved }) {
  const [ask, dialog] = useConfirm(); const [busy, setBusy] = useState(false);
  const [f, setF] = useState(() => ({ party_id: row?.party_id || "", entry_point: row?.entry_point || "", port_discharge: row?.port_discharge || "", final_destination: row?.final_destination || "" }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const buyers = parties.filter((p) => (p.roles || []).some((r) => r === "buyer" || r === "consignee")).sort((a, b) => a.name.localeCompare(b.name));
  const save = async () => {
    if (!f.party_id) { toast("Choose the buyer", "err"); return; }
    if (!f.port_discharge.trim() && !f.final_destination.trim()) { toast("Type the port or the destination", "err"); return; }
    setBusy(true);
    const body = { entry_point: f.entry_point.trim() || null, port_discharge: f.port_discharge.trim() || null, final_destination: f.final_destination.trim() || null, source_shipment: null };
    const { error } = row ? await supabase.from("exp_routes").update(body).eq("id", row.id) : await supabase.from("exp_routes").insert({ party_id: f.party_id, ...body });
    setBusy(false);
    if (error) { toast(error.code === "23505" ? "This port and destination are already in the list for this buyer" : error.message, "err"); return; }
    toast("Saved"); onSaved(); onClose();
  };
  const del = async () => { if (!(await ask({ title: "Remove this from the list?", body: "Shipments and papers already made stay as they are.", okText: "Remove", danger: true }))) return; const r = await run(supabase.from("exp_routes").delete().eq("id", row.id), "Removed"); if (r.ok) { onSaved(); onClose(); } };
  return (
    <Modal title={row ? "Port and destination" : "Add port and destination"} onClose={onClose}
      actions={<>{row && <button className="btn-danger" onClick={del} style={{ marginRight: "auto" }}>Remove</button>}<button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <Field label="Buyer"><select className="form-inp" value={f.party_id} onChange={set("party_id")} disabled={!!row}><option value="">Choose…</option>{buyers.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.country})</option>)}{row && !buyers.some((p) => p.id === row.party_id) && <option value={row.party_id}>{parties.find((p) => p.id === row.party_id)?.name}</option>}</select></Field>
      <Field label="Entry point (customs)"><input className="form-inp" value={f.entry_point} onChange={set("entry_point")} /></Field>
      <Field label="Port of discharge"><input className="form-inp" value={f.port_discharge} onChange={set("port_discharge")} /></Field>
      <Field label="Final destination"><input className="form-inp" value={f.final_destination} onChange={set("final_destination")} /></Field>
      {dialog}
    </Modal>
  );
}
