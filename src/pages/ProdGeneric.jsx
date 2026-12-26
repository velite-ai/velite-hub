import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Modal, Field, Empty } from "../components/ui";
import { parseRows, checkFormula } from "../lib/prodFormula";
import { autoLink, sameMap } from "../lib/rmMatch";
import { FIRMS, apnFirm, apnKey, byApproval, findApproval, findListed, headBlockers, litres, matches, readDensity } from "../lib/prodGeneric";
import { FormulaView, LinkTable, DupPanel } from "./Production";

// Generic formulas: one actual production formula per approval number, uploaded here (never copied from the BOM), and the brands made from it.
// Owners create formulas and confirm brands. Planners see the list and the brands only.
const rpc = (n, a) => run(supabase.rpc(n, a));
const FULL = { width: "100%", maxWidth: "100%", boxSizing: "border-box" };
const Firm = ({ id }) => <span className="tk-firm" style={{ background: id === "VP" ? "#2563eb" : "#0f766e" }}>{id}</span>;

export default function GenericFormulas() {
  const { isOwner } = useData();
  const [list, setList] = useState(null); const [q, setQ] = useState(""); const [firm, setFirm] = useState(""); const [open, setOpen] = useState(null); const [add, setAdd] = useState(null);
  const load = useCallback(async () => { const r = await rpc("prod_formula_list"); setList(r.ok ? r.data.filter((x) => x.kind === "generic").sort(byApproval) : []); }, []);
  useEffect(() => { load(); }, [load]);
  const shown = (list || []).filter((x) => (!firm || x.firm_id === firm) && matches(x, q));
  return (
    <div>
      <p className="small-muted" style={{ margin: "0 0 10px" }}>One actual production formula per approval number, with every brand made from it. The quantities are the ones uploaded here, not the BOM formula.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input placeholder="Search generic name, approval no. or brand…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 280 }} />
        <select value={firm} onChange={(e) => setFirm(e.target.value)}><option value="">VP and VH</option><option value="VP">VP</option><option value="VH">VH</option></select>
        {isOwner && <button className="btn-primary" onClick={() => setAdd({})}>＋ Upload generic formula</button>}
      </div>
      {list === null ? <Empty>Loading…</Empty> : shown.length === 0 ? <Empty>{list.length ? "Nothing matches." : "No generic formulas yet."}</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Approval no.</th><th>Generic name</th><th>Brands</th><th>Version</th><th>pH</th><th>Density</th><th>SOP</th><th></th></tr></thead>
          <tbody>{shown.map((x) => <tr key={x.id}><td style={{ whiteSpace: "nowrap" }}><Firm id={x.firm_id} /> <b>{x.approval_no}</b></td><td>{x.name}</td>
            <td>{x.brands?.length ? <>{x.brands.slice(0, 4).join(", ")}{x.brands.length > 4 ? ` +${x.brands.length - 4} more` : ""}</> : <span style={{ color: "#b45309" }}>No brand confirmed</span>}</td>
            <td>v{x.version}</td><td style={{ whiteSpace: "nowrap" }}>{x.ph_min != null ? `${x.ph_min} – ${x.ph_max}` : "—"}</td><td>{x.density ?? "—"}</td>
            <td>{x.sop === "approved" ? <span style={{ color: "#166534" }}>Approved</span> : x.sop === "draft" ? <span style={{ color: "#b45309" }}>Draft</span> : "—"}</td>
            <td><button className="fx-mini" onClick={() => setOpen(x.id)}>Open</button></td></tr>)}</tbody></table></div>}
      {open && <GenericDetail id={open} onClose={() => { setOpen(null); load(); }} onNewVersion={(g) => { setOpen(null); setAdd(g); }} />}
      {add && <GenericUpload start={add} list={list || []} onClose={(id) => { setAdd(null); load(); if (id) setOpen(id); }} />}
    </div>
  );
}

function GenericDetail({ id, onClose, onNewVersion }) {
  const { isOwner } = useData();
  const [g, setG] = useState(null); const [view, setView] = useState(null); const [edit, setEdit] = useState(null); const [typed, setTyped] = useState(null); const [step, setStep] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const [r, x] = await Promise.all([rpc("prod_generic_open", { p_formula: id }), rpc("prod_generic_more", { p_formula: id })]); if (r.ok && x.ok) setG({ ...r.data, ...x.data }); return r.ok && x.ok; }, [id]);
  useEffect(() => { load().then((ok) => { if (!ok) onClose(); }); }, [load]); // eslint-disable-line
  if (!g) return <Modal title="Opening…" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const decide = async (b, yes) => {
    setBusy(true);
    const r = await run(supabase.rpc("prod_generic_brand_set", { p_formula: id, p_brand: b.brand, p_pack: b.pack || null, p_party: b.party || null, p_equivalent: b.eq_id || null, p_confirm: yes, p_bom_code: b.bom_code || null, p_source: b.source || "typed" }), yes ? `${b.brand} confirmed` : `${b.brand} refused`);
    if (r.ok) await load();
    setBusy(false); return r.ok;
  };
  const remove = async (b) => { const reason = window.prompt(`Why take ${b.brand} ${b.pack || ""} off this formula?`); if (!reason?.trim()) return; const r = await run(supabase.rpc("prod_generic_brand_remove", { p_id: b.id, p_reason: reason }), "Removed"); if (r.ok) load(); };
  const openFormula = async () => { const r = await rpc("prod_formula_get", { p_formula: id }); if (r.ok) setView(r.data); };
  const whole = (v) => (String(v ?? "").trim() === "" ? null : Math.round(Number(v)));
  const saveEdit = async () => { setBusy(true); let r = await rpc("prod_generic_edit", { p_formula: id, p_name: edit.name, p_density: readDensity(edit.density).value }); if (r.ok) r = await run(supabase.rpc("prod_generic_limits", { p_formula: id, p_shelf: whole(edit.shelf), p_hold: whole(edit.hold) }), "Saved"); setBusy(false); if (r.ok) { setEdit(null); load(); } };
  const ltr = litres(100, g.density);
  return (
    <Modal title={`${g.approval_no} · ${g.name}`} onClose={onClose} xl actions={<button className="btn-ghost" onClick={onClose}>Close</button>}>
      <p style={{ margin: "0 0 10px" }}><Firm id={g.firm_id} /> {FIRMS[g.firm_id]} · pH {g.ph_min != null ? `${g.ph_min} – ${g.ph_max}` : "not set"} · density {g.density ? `${g.density} kg per litre (100 kg = ${ltr} litres)` : "not set"}<br />Approved shelf life {g.shelf_months ? `${g.shelf_months} months` : "not set"} · bulk holding time {g.hold_days ? `${g.hold_days} days (warning only)` : "not set"}</p>
      {isOwner && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <button className="btn-primary" onClick={openFormula}>Formula, pH, phases, SOP</button>
        <button className="btn-ghost" onClick={() => onNewVersion({ approval: g.approval_no, firm: g.firm_id, name: g.name })}>Upload a new version</button>
        <button className="btn-ghost" onClick={() => setEdit({ name: g.name, density: g.density ?? "", shelf: g.shelf_months ?? "", hold: g.hold_days ?? "" })}>✎ Name, density, shelf life</button></div>}

      <h4 style={{ margin: "10px 0 6px" }}>Brands under {g.approval_no} ({g.brands.length})</h4>
      {g.brands.length === 0 ? <Empty>No brand confirmed yet.</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Brand</th><th>Pack</th><th>Party</th><th>Equivalent product</th>{g.firm_id === "VH" && <th>Own last-step ingredients</th>}<th>Confirmed by</th>{isOwner && <th></th>}</tr></thead>
          <tbody>{g.brands.map((b) => <tr key={b.id}><td><b>{b.brand}</b></td><td>{b.pack}</td><td>{b.party || "—"}</td><td>{b.eq || "—"}</td>{g.firm_id === "VH" && <td>{(g.extras[b.id] || []).map((e) => <div key={e.ingredient}>{e.ingredient}{e.qty != null && <span className="small-muted"> · {e.qty} kg per 100 kg</span>}</div>)}{!g.extras[b.id] && <span className="small-muted">Same as the bulk</span>}</td>}<td className="small-muted">{b.by}, {new Date(b.at).toLocaleDateString("en-IN")}</td>
            {isOwner && <td style={{ whiteSpace: "nowrap" }}><button className="fx-mini" disabled={busy} onClick={() => setTyped({ ...b, locked: true })}>Equivalent</button> {g.firm_id === "VH" && <button className="fx-mini" disabled={busy} onClick={() => setStep(b)}>Last step</button>} <button className="fx-mini" disabled={busy} onClick={() => remove(b)}>Remove</button></td>}</tr>)}</tbody></table></div>}

      {isOwner && <>
        <h4 style={{ margin: "16px 0 4px" }}>Suggested, waiting for you ({g.suggestions.length})</h4>
        <p className="small-muted" style={{ margin: "0 0 6px" }}>Found under the same approval number in the BOM app and in Third-Party Orders. Nothing is linked until you confirm it.</p>
        {g.suggestions.length === 0 ? <div className="small-muted">Nothing waiting.</div> :
          <div className="table-wrap"><table className="tbl"><thead><tr><th>Brand</th><th>Pack</th><th>Party</th><th>Equivalent product</th><th>Found in</th><th></th></tr></thead>
            <tbody>{g.suggestions.map((b) => <tr key={`${b.source}|${b.bom_code}|${b.brand}|${b.pack}|${b.party}`}><td><b>{b.brand}</b>{b.elsewhere && <div style={{ color: "#b45309" }}>⚠ already under {b.elsewhere}</div>}</td><td>{b.pack || "—"}</td><td>{b.party || "—"}</td><td>{b.eq || "—"}</td>
              <td>{b.source === "bom" ? <>BOM{!b.approved && <div className="small-muted">not approved in the BOM</div>}</> : "Orders"}</td>
              <td style={{ whiteSpace: "nowrap" }}><button className="btn-primary sm" disabled={busy || !b.pack} onClick={() => decide(b, true)}>Confirm</button> <button className="btn-ghost sm" disabled={busy} onClick={() => setTyped({ ...b })}>Change</button> <button className="btn-ghost sm" disabled={busy} onClick={() => decide(b, false)}>Not this</button></td></tr>)}</tbody></table></div>}
        <div style={{ marginTop: 10 }}><button className="btn-ghost" onClick={() => setTyped({ brand: "", pack: "", party: "", eq_id: null })}>＋ Add a brand by hand</button></div>
        {g.refused.length > 0 && <details style={{ marginTop: 10 }}><summary>Refused or removed ({g.refused.length})</summary>
          {g.refused.map((b) => <div key={b.id} style={{ margin: "4px 0" }}>{b.brand} {b.pack || ""}{b.party ? ` · ${b.party}` : ""} <span className="small-muted">{b.by}, {new Date(b.at).toLocaleDateString("en-IN")}</span> <button className="fx-mini" onClick={() => setTyped({ ...b, eq_id: null })}>Confirm after all</button></div>)}</details>}
      </>}
      {typed && <BrandForm start={typed} equivalents={g.equivalents} onClose={() => setTyped(null)} onSave={async (b) => { if (await decide(b, true)) setTyped(null); }} />}
      {step && <LastStep b={step} lines={g.extras[step.id] || []} onClose={(done) => { setStep(null); if (done) load(); }} />}
      {edit && <Modal title="Name, density and shelf life" onClose={() => setEdit(null)} actions={<><button className="btn-ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || edit.name.trim().length < 2 || !!readDensity(edit.density).error} onClick={saveEdit}>Save</button></>}>
        <Field label="Generic name"><input className="inp" style={FULL} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Density (kg per litre)" hint={readDensity(edit.density).error || "Used to turn kg of bulk into litres. Leave empty if it is not known."}><input className="inp" type="number" step="0.001" style={{ width: 140 }} value={edit.density} onChange={(e) => setEdit({ ...edit, density: e.target.value })} /></Field>
        <Field label="Approved shelf life (months)" hint="The expiry of a brand never goes beyond it. Leave empty if it is not known."><input className="inp" type="number" min="3" max="72" style={{ width: 140 }} value={edit.shelf} onChange={(e) => setEdit({ ...edit, shelf: e.target.value })} /></Field>
        <Field label="Bulk holding time (days)" hint="How long the bulk may wait before filling. This only gives a warning."><input className="inp" type="number" min="1" max="365" style={{ width: 140 }} value={edit.hold} onChange={(e) => setEdit({ ...edit, hold: e.target.value })} /></Field>
      </Modal>}
      {view && <FormulaView view={view} onClose={() => { setView(null); load(); }} onChanged={() => { setView(null); load(); }} />}
    </Modal>
  );
}

// VH only: what is added at the last step to the bulk taken for this brand (fragrance or any other ingredient), per 100 kg of finished product
function LastStep({ b, lines, onClose }) {
  const [rms, setRms] = useState(null); const [busy, setBusy] = useState(false);
  const label = (r) => `${r.name} · ${r.id}`;
  const [rows, setRows] = useState(lines.length ? lines.map((l) => ({ rm: `${l.rm_name} · ${l.rm_id}`, qty: String(l.qty) })) : [{ rm: "", qty: "" }]);
  useEffect(() => { rpc("prod_rm_list").then((r) => { if (!r.ok) { onClose(); return; } const drop = new Set((r.data.same || []).map((s) => s.rm_id)); setRms(r.data.rms.filter((x) => !drop.has(x.id))); }); }, []); // eslint-disable-line
  if (!rms) return <Modal title="Last step" onClose={() => onClose()}><Empty>Loading…</Empty></Modal>;
  const find = (t) => rms.find((r) => label(r).toLowerCase() === t.trim().toLowerCase()) || null, used = rows.filter((r) => r.rm.trim() || r.qty !== ""), bad = used.some((r) => !find(r.rm) || !(Number(r.qty) > 0));
  const set = (i, p) => setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const save = async () => { setBusy(true); const r = await run(supabase.rpc("prod_generic_brand_extras", { p_brand: b.id, p_lines: used.map((x) => { const m = find(x.rm); return { ingredient: m.name.trim().slice(0, 120), rm_id: m.id, qty: Number(x.qty) }; }) }), "Saved"); setBusy(false); if (r.ok) onClose(true); };
  return (
    <Modal title={`Last step for ${b.brand} ${b.pack || ""}`} onClose={() => onClose()} wide actions={<><button className="btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn-primary" disabled={busy || bad} onClick={save}>Save</button></>}>
      <p className="small-muted" style={{ margin: "0 0 10px" }}>Only what this brand gets on top of the common bulk, for example its own fragrance, in kg per 100 kg of finished product. If brands use different fragrances, leave the fragrance out of the generic formula and give it here for each brand. Batches already planned keep the old list.</p>
      <datalist id="last-rms">{rms.map((r) => <option key={r.id} value={label(r)} />)}</datalist>
      {rows.map((r, i) => <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}><input className="inp" list="last-rms" placeholder="Raw material (choose from the list)" style={{ flex: 1, minWidth: 0, borderColor: r.rm.trim() && !find(r.rm) ? "crimson" : undefined }} value={r.rm} onChange={(e) => set(i, { rm: e.target.value })} /><input className="inp" type="number" min="0" step="0.0001" placeholder="kg / 100 kg" style={{ width: 120 }} value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} /><button className="icon-btn" title="Remove" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>✕</button></div>)}
      <button className="btn-ghost sm" onClick={() => setRows((x) => [...x, { rm: "", qty: "" }])}>＋ Add an ingredient</button>
    </Modal>
  );
}

function BrandForm({ start, equivalents, onClose, onSave }) {
  const [b, setB] = useState(start); const [eq, setEq] = useState(equivalents.find((x) => x.id === start.eq_id)?.name || ""); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setB({ ...b, [k]: e.target.value });
  const hit = equivalents.find((x) => x.name.trim().toLowerCase() === eq.trim().toLowerCase()), bad = !!eq.trim() && !hit;
  const go = async () => { setBusy(true); await onSave({ ...b, eq_id: hit?.id || null }); setBusy(false); };
  return (
    <Modal title={start.brand ? `${start.brand} ${start.pack || ""}` : "Add a brand"} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || bad || !b.brand.trim() || !(b.pack || "").trim()} onClick={go}>{start.locked ? "Save" : "Confirm brand"}</button></>}>
      <Field label="Brand (without the pack size)"><input className="inp" style={FULL} disabled={start.locked} value={b.brand} onChange={set("brand")} /></Field>
      <Field label="Pack size"><input className="inp" style={{ width: 160 }} disabled={start.locked} placeholder="e.g. 100ML" value={b.pack || ""} onChange={set("pack")} /></Field>
      <Field label="Party (leave empty for a Velite brand)"><input className="inp" style={FULL} disabled={start.locked} value={b.party || ""} onChange={set("party")} /></Field>
      <Field label="Equivalent product (reference product)" hint={bad ? "Choose one from the list, as in Third-Party Orders." : "Optional"}><input className="inp" style={FULL} list="gen-eq" value={eq} onChange={(e) => setEq(e.target.value)} /><datalist id="gen-eq">{equivalents.map((x) => <option key={x.id} value={x.name} />)}</datalist></Field>
    </Modal>
  );
}

// Upload: pasted from Excel, or a file with one sheet per formula. Saving under an approval number that already has a generic formula makes its next version.
function GenericUpload({ start, list, onClose }) {
  const [bom, setBom] = useState(null); const [aps, setAps] = useState(null); const [items, setItems] = useState([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [res, setRes] = useState({});
  const same = useMemo(() => sameMap(bom?.same), [bom]);
  const loadBom = async () => { const r = await rpc("prod_rm_list"); if (r.ok) setBom(r.data); return r.ok ? r.data : null; };
  useEffect(() => { loadBom(); rpc("prod_generic_approvals").then((r) => setAps(r.ok ? r.data : [])); }, []); // eslint-disable-line
  const ready = bom && aps, fixed = !!start.approval;
  const existing = (no) => list.find((x) => apnKey(x.approval_no) === apnKey(no)) || null;
  const check = (x) => ({ ...x, check: checkFormula({ ...x, name: "generic" }, { requireLinks: true }), head: headBlockers(x, existing(x.approval)) });
  const withApproval = (x, no) => { const old = existing(no), a = findListed(no, aps); return { ...x, approval: no, firm: apnFirm(no) || old?.firm_id || x.firm, name: old ? old.name : x.named ? x.name : a?.name || x.sheet || "" }; };
  const relink = (x, d, sm) => ({ ...x, lines: x.lines.map((l) => ({ ...l, rm_id: (l.rm_id && sm.get(l.rm_id)) || l.rm_id || autoLink(l.ingredient, d.rms, d.aliases, sm).rm_id })) });
  const addRows = (rows, sheet = "") => {
    const p = parseRows(rows, sheet); if (!p.lines.length) return false;
    const x = withApproval({ ...p, sheet: p.name, name: "", firm: "", density: "", ok: false }, fixed ? start.approval : findApproval(rows) || findApproval([[sheet]]));
    setItems((a) => [...(fixed ? [] : a), check(relink(x, bom, same))]); setRes({}); return true;
  };
  const fromText = () => { if (addRows(text.split(/\r?\n/).map((l) => l.split(l.includes("\t") ? "\t" : ",")))) setText(""); else toast("Nothing found. Paste the rows including the Ingredient heading", "err"); };
  const fromFile = async (file) => {
    try {
      const XLSX = await import("xlsx"); const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const n = wb.SheetNames.filter((s) => addRows(XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, defval: "", raw: true }), /^sheet\d*$/i.test(s) ? "" : s)).length;
      if (!n) toast(`${file.name}: no sheet with an Ingredient column was found`, "err");
    } catch (e) { toast(`${file.name} could not be read: ${e.message}`, "err"); }
  };
  const upd = (i, fn) => { setItems((a) => a.map((x, j) => (j === i ? check(fn(x)) : x))); setRes((r) => ({ ...r, [i]: undefined })); };
  const setLink = (i, j, rm) => upd(i, (x) => ({ ...x, lines: x.lines.map((l, k) => (k === j ? { ...l, rm_id: rm } : l)) }));
  const afterMerge = (d) => { const sm = sameMap(d.same); setItems((a) => a.map((x) => check(relink(x, d, sm)))); };
  const twice = (x) => items.filter((y) => apnKey(y.approval) && apnKey(y.approval) === apnKey(x.approval)).length > 1;
  const isReady = (x) => !x.head.length && !x.check.blockers.length && (!x.check.warnings.length || x.ok) && !twice(x);
  const save = async () => {
    setBusy(true); const out = {}; let n = 0, last = null;
    for (let i = 0; i < items.length; i++) {
      const x = items[i]; if (!isReady(x)) { out[i] = { bad: true, t: "Not saved: see below" }; continue; }
      const { data, error } = await supabase.rpc("prod_generic_save", { p_approval: x.approval, p_firm: x.firm, p_name: x.name, p_density: readDensity(x.density).value, p_lines: x.check.lines, p_note: "Uploaded" });
      if (error) out[i] = { bad: true, t: error.message }; else { n++; last = data.formula_id; out[i] = { t: { created: "Saved as version 1", new_version: `Saved as version ${data.version}`, unchanged: `Same as version ${data.version}: nothing to save` }[data.status] }; }
    }
    setRes(out); setBusy(false); toast(`${n} of ${items.length} saved`, n === items.length ? undefined : "err");
    if (n === 1 && items.length === 1) onClose(last);
  };
  return (
    <Modal title={fixed ? `New version: ${start.approval} · ${start.name}` : "Upload generic formula"} onClose={() => onClose()} xl actions={<><button className="btn-ghost" onClick={() => onClose()}>Close</button><button className="btn-primary" disabled={busy || !items.some(isReady)} onClick={save}>{busy ? "Saving…" : "Save all that are ready"}</button></>}>
      <p className="small-muted" style={{ margin: "0 0 10px" }}>Upload the actual production formula in kg per 100 kg. Quantities are never taken from the BOM formula; only each ingredient’s name is linked to a BOM raw material, so stock needed can be worked out.</p>
      {!ready ? <Empty>Loading…</Empty> : <>
        <DupPanel bom={bom} same={same} onChanged={async () => { const d = await loadBom(); if (d) afterMerge(d); }} />
        <Field label="Paste from Excel (include the Ingredient heading row)"><textarea rows={5} style={FULL} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Approval No\tRVH-8\nSr No\tIngredient\tUnit\tRequired\n1\tWater\tKG\t60"} /></Field>
        <button className="btn-ghost" disabled={!text.trim()} onClick={fromText}>Read pasted formula</button>
        <Field label={fixed ? "Or an Excel / CSV file" : "Or an Excel / CSV file (one sheet per formula)"}><input type="file" accept=".xlsx,.xls,.csv" multiple={!fixed} onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ""; for (const f of fs) await fromFile(f); }} /></Field>
        <datalist id="gen-aps">{aps.map((a) => <option key={a.no} value={a.no}>{a.name}</option>)}</datalist>
        {items.map((x, i) => { const old = existing(x.approval), listed = findListed(x.approval, aps); return (
          <div key={i} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12, margin: "10px 0" }}>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
              <Field label="Approval number"><input className="inp" style={FULL} list="gen-aps" disabled={fixed} value={x.approval} onChange={(e) => upd(i, (y) => withApproval(y, e.target.value))} /></Field>
              <Field label="Company"><select className="inp" style={FULL} disabled={!!old || !!apnFirm(x.approval)} value={x.firm} onChange={(e) => upd(i, (y) => ({ ...y, firm: e.target.value }))}><option value="">Choose…</option><option value="VP">VP</option><option value="VH">VH</option></select></Field>
              <Field label="Generic name"><input className="inp" style={FULL} disabled={!!old} value={x.name} onChange={(e) => upd(i, (y) => ({ ...y, name: e.target.value, named: true }))} /></Field>
              <Field label="Density, kg per litre (optional)"><input className="inp" style={FULL} type="number" step="0.001" disabled={old?.density != null} value={old?.density ?? x.density} onChange={(e) => upd(i, (y) => ({ ...y, density: e.target.value }))} /></Field>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}><span>{x.lines.length} ingredients · total <b>{x.check.total}</b></span>
              {old && <span style={{ color: "#1d4ed8" }}>Already in the Hub: this becomes version {old.version + 1}</span>}
              {x.approval && !listed && <span style={{ color: "#b45309" }}>⚠ {x.approval} is not in the BOM’s approval list: check the number</span>}
              {res[i] && <b style={{ color: res[i].bad ? "crimson" : "green" }}>{res[i].t}</b>}
              <button className="fx-mini" onClick={() => { setItems((a) => a.filter((_, j) => j !== i)); setRes({}); }}>Remove</button></div>
            {x.head.concat(twice(x) ? ["This approval number is on two of the formulas here: keep one"] : [], x.check.blockers).map((m) => <div key={m} style={{ color: "crimson" }}>✖ {m}</div>)}
            <LinkTable item={x} bom={bom} same={same} onLink={(j, rm) => setLink(i, j, rm)}
              onAdded={(rm, j) => { setBom((b) => ({ ...b, rms: [...b.rms, rm].sort((p, q) => p.id.localeCompare(q.id)) })); setLink(i, j, rm.id); }}
              onMarkSame={async (keep, other, j) => { const r = await run(supabase.rpc("prod_rm_mark_same", { p_keep: keep, p_other: other }), "Marked as the same material"); if (!r.ok) return; const d = await loadBom(); if (d) { afterMerge(d); setLink(i, j, keep); } }} />
            {x.check.warnings.map((m) => <div key={m} style={{ color: "#b45309" }}>⚠ {m}</div>)}
            {x.check.infos.map((m) => <div key={m} className="small-muted">ℹ {m}</div>)}
            {!x.check.blockers.length && x.check.warnings.length > 0 && <label><input type="checkbox" checked={x.ok} onChange={(e) => upd(i, (y) => ({ ...y, ok: e.target.checked }))} /> I have checked these and the formula is correct</label>}
          </div>); })}
      </>}
    </Modal>
  );
}
