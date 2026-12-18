import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Empty, Field, Modal } from "../components/ui";
import { fmtDate } from "../lib/dates";
import { GROUPS, STATUS, fieldsFor, isReadOnly, view, splitSave, checks, completeness, partiesCsv, norm } from "../lib/partyMaster";

// Party master (Beta): one complete record per franchisee and third-party party, with a validation status for the team.
const KINDS = [["franchisee", "Franchisee"], ["third_party", "Third-Party"]];
const CHIP = { not_validated: "pm-s0", submitted: "pm-s1", needs_review: "pm-s2", validated: "pm-s3" };

export default function Master() {
  const { frPartners, tpoParties, partyProfiles, isOwner } = useData();
  const [kind, setKind] = useState("third_party");
  const [q, setQ] = useState(""); const [st, setSt] = useState("all");
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [syncing, setSyncing] = useState(false);
  const synced = useRef(false);

  const syncConsole = async (silent) => {
    setSyncing(true);
    try { const r = await supabase.functions.invoke("party-sync", { body: {} }); if (r.error) { if (!silent) toast("Could not read the console partners just now.", "err"); } else { frPartners.reload?.(); if (!silent) toast(`${r.data?.partners ?? 0} franchisees read from the console`); } }
    catch { if (!silent) toast("Could not read the console partners just now.", "err"); }
    setSyncing(false);
  };
  useEffect(() => { if (kind === "franchisee" && !synced.current) { synced.current = true; syncConsole(true); } }, [kind]); // eslint-disable-line

  const byKey = useMemo(() => { const m = new Map(); for (const p of partyProfiles.rows) m.set(p.kind === "franchisee" ? "f:" + p.fr_partner_code : "t:" + p.tpo_party_id, p); return m; }, [partyProfiles.rows]);
  const all = useMemo(() => {
    const base = kind === "franchisee" ? frPartners.rows : tpoParties.rows;
    return base.map((b) => {
      const key = kind === "franchisee" ? b.code : b.id; const profile = byKey.get((kind === "franchisee" ? "f:" : "t:") + key);
      const values = view(kind, b, profile); return { key, base: b, profile, values, status: profile?.validation_status || "not_validated", comp: completeness(kind, values), off: b.is_active === false };
    });
  }, [kind, frPartners.rows, tpoParties.rows, byKey]);
  const counts = useMemo(() => { const c = { all: 0, not_validated: 0, submitted: 0, needs_review: 0, validated: 0 }; for (const r of all) if (!r.off) { c.all++; c[r.status]++; } return c; }, [all]);
  const s = q.trim().toLowerCase();
  const list = all.filter((r) => !r.off && (st === "all" || r.status === st) && (!s || [r.values.name, r.values.owner_name, r.values.gstin, r.values.city, r.values.phone, r.values.code].join(" ").toLowerCase().includes(s)));
  const avg = list.length ? Math.round(list.reduce((a, r) => a + r.comp.pct, 0) / list.length) : 0;
  const csv = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([partiesCsv(kind, list.map((r) => ({ values: r.values, status: r.status, profile: r.profile })))], { type: "text/csv" })); a.download = `party-master-${kind}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const cur = open ? all.find((r) => r.key === open) : null;

  return (
    <div className="pm">
      <div className="fx-tabs">{KINDS.map(([k, l]) => <button key={k} className={kind === k ? "on" : ""} onClick={() => { setKind(k); setOpen(null); setSt("all"); }}>{l}</button>)}</div>
      <div className="pm-chips">
        {[["all", "All"], ["not_validated", "Not validated"], ["needs_review", "Needs review"], ["submitted", "Submitted"], ["validated", "Validated"]].map(([k, l]) => <button key={k} className={`pm-chip ${st === k ? "on" : ""}`} onClick={() => setSt(k)}>{l} <b>{counts[k]}</b></button>)}
        <span className="fx-sp" /><span className="small-muted">Average completeness {avg}%</span>
      </div>
      <div className="dp-filter"><input className="form-inp" placeholder="Search name, owner, GSTIN, city or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="fx-sp" />
        {kind === "franchisee" && <button className="btn-ghost sm" onClick={() => syncConsole(false)} disabled={syncing}>{syncing ? "Reading…" : "↻ Read console"}</button>}
        <button className="btn-ghost sm" onClick={csv}>📗 Excel</button>
        <button className="btn-primary sm" onClick={() => kind === "franchisee" ? toast("Franchisees are added in the console. They appear here by themselves.") : setAdding(true)}>＋ Add party</button></div>
      {kind === "franchisee" && <div className="small-muted" style={{ marginBottom: 6 }}>Franchisee name, GSTIN, phone, city, state and commercial terms come from the console and are shown read-only. Correct them in the console.</div>}
      {list.length === 0 ? <Empty>{kind === "franchisee" && frPartners.rows.length === 0 ? "No franchisees read from the console yet." : "Nothing matches."}</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Party</th><th>Owner</th><th>City</th><th>GSTIN</th><th>Phone</th><th>Complete</th><th>Validation</th></tr></thead>
          <tbody>{list.slice(0, 400).map((r) => <tr key={r.key} style={{ cursor: "pointer" }} onClick={() => setOpen(r.key)}>
            <td><b>{r.values.name}</b>{r.values.code ? <small className="small-muted"> {r.values.code}</small> : null}</td><td>{r.values.owner_name}</td><td>{r.values.city}</td><td>{r.values.gstin}</td><td>{r.values.phone}</td>
            <td><div className="pm-bar"><i style={{ width: r.comp.pct + "%" }} /></div><small>{r.comp.pct}%</small></td>
            <td><span className={`pm-st ${CHIP[r.status]}`}>{STATUS[r.status]}</span></td></tr>)}</tbody></table>
          {list.length > 400 && <div className="small-muted" style={{ padding: 8 }}>Showing the first 400 of {list.length}. Use search to narrow.</div>}</div>)}
      {cur && <Detail kind={kind} row={cur} onClose={() => setOpen(null)} reload={() => { partyProfiles.reload?.(); tpoParties.reload?.(); }} />}
      {adding && <AddParty onClose={() => setAdding(false)} onAdded={(id) => { tpoParties.reload?.(); partyProfiles.reload?.(); setAdding(false); setOpen(id); }} existing={tpoParties.rows} />}
    </div>
  );
}

function AddParty({ onClose, onAdded, existing }) {
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = name.trim(); if (!n) { toast("Type the party's trade name.", "err"); return; }
    if (existing.some((p) => p.name_norm === norm(n))) { toast("A party with this name is already in the list.", "err"); return; }
    setBusy(true);
    const r = await supabase.from("tpo_parties").insert({ name: n, name_norm: norm(n) }).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const p = await supabase.from("party_profiles").insert({ kind: "third_party", tpo_party_id: r.data.id });
    setBusy(false); if (p.error) { toast(p.error.message, "err"); return; }
    toast("Party added. Fill in the details."); onAdded(r.data.id);
  };
  return <Modal title="Add a third-party party" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Adding…" : "Add"}</button></>}>
    <Field label="Trade name"><input className="form-inp" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} /></Field>
    <div className="small-muted">You can fill the rest on the next screen, or send the party a form later.</div></Modal>;
}

function Detail({ kind, row, onClose, reload }) {
  const fields = fieldsFor(kind);
  const [f, setF] = useState(row.values); const [busy, setBusy] = useState(false); const [note, setNote] = useState(""); const [log, setLog] = useState([]);
  useEffect(() => { setF(row.values); }, [row.profile?.updated_at, row.base?.updated_at]); // eslint-disable-line
  const dirty = useMemo(() => { const s = splitSave(kind, row.values, f); return Object.keys(s.base).length + Object.keys(s.profile).length > 0; }, [kind, row.values, f]);
  const problems = useMemo(() => checks(f), [f]); const comp = completeness(kind, f);
  const loadLog = async () => { const col = kind === "franchisee" ? "fr_partner_code" : "tpo_party_id"; const r = await supabase.from("party_log").select("*").eq(col, row.key).order("at", { ascending: false }).limit(30); setLog(r.data || []); };
  useEffect(() => { loadLog(); }, [row.profile?.updated_at, row.profile?.validation_status]); // eslint-disable-line
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const ensureProfile = async (extra = {}) => {
    if (row.profile) return row.profile.id;
    const r = await supabase.from("party_profiles").insert({ kind, ...(kind === "franchisee" ? { fr_partner_code: row.key } : { tpo_party_id: row.key }), ...extra }).select("id").single();
    if (r.error) throw r.error; return r.data.id;
  };
  const save = async () => {
    if (Object.keys(problems).length && !confirm("Some entries look wrong (shown in red). Save anyway?")) return;
    setBusy(true);
    try {
      const { base, profile } = splitSave(kind, row.values, f);
      if (Object.keys(base).length) { const r = await supabase.from("tpo_parties").update(base).eq("id", row.key); if (r.error) throw r.error; }
      if (Object.keys(profile).length) { if (row.profile) { const r = await supabase.from("party_profiles").update(profile).eq("id", row.profile.id); if (r.error) throw r.error; } else await ensureProfile(profile); }
      toast("Saved"); reload();
    } catch (e) { toast(e.code === "23505" ? "That name is already in the list." : e.message || "Could not save", "err"); }
    setBusy(false);
  };
  const setStatus = async (status) => {
    setBusy(true);
    try { const id = await ensureProfile(); const r = await supabase.from("party_profiles").update({ validation_status: status, validation_note: note.trim() || null }).eq("id", id); if (r.error) throw r.error; toast(status === "validated" ? "Marked as validated" : "Updated"); setNote(""); reload(); }
    catch (e) { toast(e.message || "Could not update", "err"); }
    setBusy(false);
  };
  const canValidate = !dirty && !Object.keys(problems).length && comp.missing.length === 0 && row.status !== "validated";
  const why = dirty ? "Save your changes first." : Object.keys(problems).length ? "Fix the entries shown in red first." : comp.missing.length ? "Fill the required fields first: " + comp.missing.map((k) => fields.find((x) => x.key === k)?.label).join(", ") + "." : "";
  const ACT = { validated: "Validated", edited: "Edited", base_edited: "Changed in the party list", console_changed: "Changed in the console", status_needs_review: "Sent back for review", status_not_validated: "Reset", status_submitted: "Submitted by the party" };

  return (
    <Modal wide title={f.name || "Party"} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="pm-head"><span className={`pm-st ${CHIP[row.status]}`}>{STATUS[row.status]}</span>
        {row.profile?.validated_at && <span className="small-muted"> by {row.profile.validated_by_name} on {fmtDate(String(row.profile.validated_at).slice(0, 10))}</span>}
        <span className="fx-sp" /><span className="small-muted">{comp.pct}% complete</span></div>
      {GROUPS.map(([g, label]) => { const gf = fields.filter((x) => x.group === g); if (!gf.length) return null; return (
        <div key={g} className="pm-group"><h4>{label}</h4>
          <div className="form-grid">{gf.map((x) => {
            const ro = isReadOnly(x, kind); const p = problems[x.key]; const miss = x.required && String(f[x.key] ?? "").trim() === "";
            return <Field key={x.key} label={<>{x.label}{x.required ? " *" : ""}{ro ? <small className="pm-tag"> from console</small> : null}</>} wide={x.type === "area"}>
              {x.type === "bool" ? <label className="chk"><input type="checkbox" checked={!!f[x.key]} disabled={ro} onChange={set(x.key)} /> Yes</label>
                : x.type === "select" ? <select className="form-inp" value={f[x.key] || ""} onChange={set(x.key)}><option value="">—</option>{x.options.map((o) => <option key={o}>{o}</option>)}</select>
                : x.type === "area" ? <textarea className="form-inp" rows={3} value={f[x.key] ?? ""} readOnly={ro} onChange={set(x.key)} />
                : <input className={`form-inp${p ? " pm-bad" : ""}${miss ? " pm-miss" : ""}`} type={x.type === "date" ? "date" : "text"} value={f[x.key] ?? ""} readOnly={ro} disabled={ro} onChange={set(x.key)} />}
              {p && <div className="pm-err">{p}</div>}
            </Field>; })}</div></div>); })}
      <div className="pm-group"><h4>Validation</h4>
        <input className="form-inp" placeholder="Note (optional), e.g. checked GST certificate" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="pm-acts"><button className="btn-primary sm" disabled={busy || !canValidate} onClick={() => setStatus("validated")}>✔ Mark validated</button>
          {row.status !== "needs_review" && <button className="btn-ghost sm" disabled={busy} onClick={() => setStatus("needs_review")}>Send back for review</button>}
          {!canValidate && row.status !== "validated" && <span className="small-muted">{why}</span>}</div>
        {log.length > 0 && <div className="pm-log">{log.map((l) => <div key={l.id}><b>{ACT[l.action] || l.action}</b>{l.action === "edited" && l.detail?.fields ? `: ${l.detail.fields.join(", ")}` : ""}{l.detail?.note ? ` — ${l.detail.note}` : ""} <span className="small-muted">· {l.by_name} · {new Date(l.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span></div>)}</div>}
      </div>
    </Modal>
  );
}
