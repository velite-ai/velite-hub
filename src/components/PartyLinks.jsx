import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { APPS, appInfo, suggestRecords, suggestParties, mismatches, findRecords, exactMatches } from "../lib/partyLinks";

const setLink = async (kind, key, col, ref) => {
  const r = await supabase.rpc("party_link_set", { p_kind: kind, p_key: String(key), p_col: col, p_ref: ref || null });
  if (r.error) { toast(r.error.message, "err"); return false; }
  return true;
};
const line = (r) => [r.name, r.city, r.gstin].filter(Boolean).join(" · ");

// one party: what it is linked to in the BOM app and the CRM, with suggestions and mismatches
export function LinkedApps({ kind, row, appParties, profiles, reload }) {
  const [busy, setBusy] = useState(false); const [q, setQ] = useState({});
  const byApp = useMemo(() => { const m = {}; for (const a of APPS) m[a.app] = []; for (const r of appParties) (m[r.app] ||= []).push(r); return m; }, [appParties]);
  const act = async (col, ref) => { setBusy(true); const ok = await setLink(kind, row.key, col, ref); setBusy(false); if (ok) { toast(ref ? "Linked" : "Unlinked"); reload(); } };
  if (!appParties.length) return <div className="pm-group"><h4>Linked apps</h4><div className="small-muted">The BOM and CRM lists have not been read yet. Open the “App links” tab and press “Read apps”.</div></div>;
  return (
    <div className="pm-group"><h4>Linked apps</h4>
      {APPS.map((a) => {
        const ref = row.profile?.[a.col]; const rec = ref ? (byApp[a.app] || []).find((r) => r.ref === ref) : null;
        const taken = new Set(profiles.map((p) => p[a.col]).filter(Boolean));
        const sug = ref ? [] : suggestRecords(row.values, byApp[a.app] || [], taken, 3);
        const found = ref ? [] : findRecords((byApp[a.app] || []).filter((r) => !taken.has(r.ref)), q[a.app]);
        const mm = rec ? mismatches(row.values, rec) : [];
        return (
          <div key={a.app} className="pm-link">
            <b>{a.label}</b>
            {ref ? <div>{rec ? line(rec) : <span className="small-muted">Linked (record {ref} is no longer in {a.label})</span>} <button className="btn-ghost sm" disabled={busy} onClick={() => act(a.col, null)}>Unlink</button>
              {mm.length > 0 && <div className="pm-mm">Differs: {mm.map((m) => `${m.field} (here ${m.master || "—"}, there ${m.app || "—"})`).join("; ")}</div>}</div>
              : <div>
                {sug.length === 0 && <span className="small-muted">No suggestion. </span>}
                {sug.map((s) => <div key={s.row.ref} className="pm-sug">{line(s.row)} <small className="pm-tag">{s.why}</small> <button className="btn-primary sm" disabled={busy} onClick={() => act(a.col, s.row.ref)}>Link</button></div>)}
                <input className="form-inp" style={{ maxWidth: 320 }} placeholder={`Search ${a.label} by name, GSTIN, city or phone`} value={q[a.app] || ""} onChange={(e) => setQ((x) => ({ ...x, [a.app]: e.target.value }))} />
                {found.map((r) => <div key={r.ref} className="pm-sug">{line(r)} <button className="btn-ghost sm" disabled={busy} onClick={() => act(a.col, r.ref)}>Link</button></div>)}
              </div>}
          </div>);
      })}
    </div>
  );
}

// all records in an app that are not linked yet, each with its best master party
export function AppLinksTab({ parties, profiles, appParties, onSync, syncing, reload }) {
  const [app, setApp] = useState("bom_client"); const [q, setQ] = useState(""); const [busy, setBusy] = useState(false); const [only, setOnly] = useState("all");
  const a = appInfo(app);
  const recs = useMemo(() => appParties.filter((r) => r.app === app), [appParties, app]);
  const taken = useMemo(() => new Set(profiles.map((p) => p[a.col]).filter(Boolean)), [profiles, a]);
  const unlinked = useMemo(() => recs.filter((r) => !taken.has(r.ref)).map((r) => ({ r, sug: suggestParties(r, parties, 1)[0] || null })), [recs, taken, parties]);
  const linkedKeys = useMemo(() => new Set(profiles.filter((p) => p[a.col]).map((p) => `${p.kind}:${p.kind === "franchisee" ? p.fr_partner_code : p.tpo_party_id}`)), [profiles, a]);
  const exact = useMemo(() => exactMatches(unlinked.map((x) => x.r), parties, linkedKeys), [unlinked, parties, linkedKeys]);
  const [prog, setProg] = useState(null);
  const bulk = async () => {
    if (!exact.length || !confirm(`Link ${exact.length} ${a.label} record${exact.length === 1 ? "" : "s"} to the master parties shown as "Same GSTIN" or "Same name and city"? Each link can be undone from the party's screen.`)) return;
    let ok = 0, bad = 0; setProg("0 / " + exact.length);
    for (const m of exact) { const done = await setLink(m.party.kind, m.party.key, a.col, m.rec.ref); done ? ok++ : bad++; setProg(`${ok + bad} / ${exact.length}`); }
    setProg(null); toast(`${ok} linked${bad ? `, ${bad} could not be linked` : ""}`, bad ? "err" : undefined); reload();
  };
  const s = q.trim().toLowerCase();
  const list = unlinked.filter((x) => (only === "all" || (only === "sug" ? x.sug : !x.sug)) && (!s || [x.r.name, x.r.gstin, x.r.city].join(" ").toLowerCase().includes(s)));
  const link = async (x) => { setBusy(true); const ok = await setLink(x.sug.party.kind, x.sug.party.key, a.col, x.r.ref); setBusy(false); if (ok) { toast("Linked"); reload(); } };
  return (
    <div>
      <div className="pm-chips">{APPS.map((x) => <button key={x.app} className={`pm-chip ${app === x.app ? "on" : ""}`} onClick={() => setApp(x.app)}>{x.label} <b>{appParties.filter((r) => r.app === x.app).length}</b></button>)}
        <span className="fx-sp" /><span className="small-muted">{recs.length - unlinked.length} linked · {unlinked.length} not linked</span></div>
      <div className="dp-filter"><input className="form-inp" placeholder="Search name, GSTIN or city" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="inp inp-filter" value={only} onChange={(e) => setOnly(e.target.value)}><option value="all">All not linked</option><option value="sug">With a suggestion</option><option value="none">No suggestion</option></select>
        <span className="fx-sp" />{exact.length > 0 && <button className="btn-primary sm" onClick={bulk} disabled={!!prog || busy}>{prog ? `Linking ${prog}` : `Link ${exact.length} exact match${exact.length === 1 ? "" : "es"}`}</button>}<button className="btn-ghost sm" onClick={onSync} disabled={syncing}>{syncing ? "Reading…" : "↻ Read apps"}</button></div>
      <div className="small-muted" style={{ marginBottom: 6 }}>Suggestions come from the same GSTIN or the same name. Check each one before you press Link. Nothing is linked on its own.</div>
      {list.length === 0 ? <div className="empty">{recs.length === 0 ? "Nothing read from this app yet. Press “Read apps”." : "Nothing to show."}</div> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>{a.label}</th><th>City</th><th>GSTIN</th><th>Best match in the master</th><th></th></tr></thead>
          <tbody>{list.slice(0, 300).map((x) => <tr key={x.r.ref}><td><b>{x.r.name}</b></td><td>{x.r.city}</td><td>{x.r.gstin}</td>
            <td>{x.sug ? <>{x.sug.party.values.name} <small className="pm-tag">{x.sug.party.kind === "franchisee" ? "Franchisee" : "Third-Party"} · {x.sug.why}</small></> : <span className="small-muted">No match: may be missing from the master</span>}</td>
            <td>{x.sug && <button className="btn-primary sm" disabled={busy} onClick={() => link(x)}>Link</button>}</td></tr>)}</tbody></table>
          {list.length > 300 && <div className="small-muted" style={{ padding: 8 }}>Showing the first 300 of {list.length}. Use search to narrow.</div>}</div>)}
    </div>
  );
}
