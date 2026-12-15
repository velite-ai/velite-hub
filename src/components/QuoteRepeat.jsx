import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Field, Empty, useConfirm } from "./ui";
import { lineCost, termsFor, packKey, money, dmy } from "../lib/quoteRules";

// Repeat quotes: a preparer applies for approval of a quote for an EXISTING party at its EXISTING (last approved) rate.
// The rate is found again by the server (the screen cannot set it). An owner / approver then approves it on a card laid out like the paper order slip.
const rpc = async (name, args) => { const { data, error } = await supabase.rpc(name, args); if (error) { toast(error.message, "err"); return { error }; } return { data }; };
const days = (d) => d ? Math.floor((Date.now() - new Date(String(d).slice(0, 10)).getTime()) / 86400000) : null;
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const num = (n) => Number(n) || 0;
// "Label-1080" / "1080" on the slip is a stock figure (labels in stock), not a material name
const slipStock = (t) => { const m = String(t || "").match(/^\s*(?:labels?\s*)?[-:]?\s*(\d[\d,]*)\s*$/i); return m ? Number(m[1].replace(/,/g, "")) : null; };

// ---------- preparer: apply ----------
export function RepeatQuote({ d, onDone }) {
  const empty = () => ({ product_name: "", approval_no: "", formula: "", pack_size: "", qty: "", slip_rate: "", composition: "", bottle: "", label: "", instruction: "", look: null });
  const [parties, setParties] = useState([]); const [pq, setPq] = useState(""); const [party, setParty] = useState(null);
  const [f, setF] = useState({ company_id: d.companies.rows.find((c) => c.is_active)?.id || "", contact_person: "", city: "", state: "", email: "", phone: "", remarks: "" });
  const [lines, setLines] = useState([empty()]); const [busy, setBusy] = useState(false); const [prods, setProds] = useState([]);
  useEffect(() => { supabase.rpc("zq_parties").then(({ data }) => setParties((data || []).filter((p) => p.is_active))); }, []);
  useEffect(() => { setProds([]); if (party) supabase.rpc("zq_party_products", { p_party: party.id }).then(({ data }) => setProds(data || [])); }, [party]);
  const terms = d.terms.rows.filter((t) => t.kind === "term" && t.is_active).sort((a, b) => a.sort - b.sort);
  const setLine = (i, v) => setLines((ls) => ls.map((l, j) => j === i ? { ...l, ...v } : l));
  const found = pq.trim().length >= 2 ? parties.filter((p) => p.name.toLowerCase().includes(pq.trim().toLowerCase())).slice(0, 8) : [];
  const look = async (i) => {
    const l = lines[i]; if (!party) return toast("Choose the party first.", "err"); if (!l.product_name.trim()) return toast("Type the product name first.", "err");
    await lookWith(i, l);
  };
  const lookWith = async (i, l) => {
    const r = await rpc("zq_repeat_lookup", { p_party: party.id, p_product: l.product_name.trim(), p_approval: l.approval_no || null, p_label: slipStock(l.label) != null ? null : (l.label || null), p_pack: l.pack_size || null });
    if (r.data) setLine(i, { look: r.data, formula: r.data.source?.formula || "" });
  };
  const pick = async (i, idx) => {
    const x = prods[idx]; if (!x) return;
    const v = { product_name: x.name, approval_no: x.approval_no || "", pack_size: x.pack_size || "", composition: x.composition || "", bottle: x.bottle || "", instruction: x.instruction || x.shipper || "", look: null };
    setLine(i, v);
    await lookWith(i, v);
  };
  const save = async () => {
    if (!party) return toast("Choose the party.", "err");
    for (const [i, l] of lines.entries()) { if (!l.product_name.trim() || !num(l.qty)) return toast(`Line ${i + 1}: product and quantity are needed.`, "err"); if (!l.look) return toast(`Line ${i + 1}: press “Find the BOM rate” first.`, "err"); if (!l.look.source) return toast(`Line ${i + 1}: ${l.look.bom?.message || "no BOM rate"}`, "err"); }
    setBusy(true);
    const head = { company_id: f.company_id || null, party_id: party.id, customer_name: party.name, contact_person: f.contact_person || null, city: f.city || null, state: f.state || null, email: f.email || null, phone: f.phone || null, remarks: f.remarks || null,
      include_printed: false, terms: termsFor(terms, false, terms.filter((t) => t.default_on).map((t) => t.id)) };
    const res = await rpc("zq_apply_repeat", { p_head: head, p_lines: lines.map((l) => ({ product_name: l.product_name.trim(), approval_no: l.approval_no.trim() || null, pack_size: l.pack_size || null, qty: num(l.qty), description: l.composition || null,
      formula_code: l.formula || null, slip: { slip_rate: l.slip_rate || null, composition: l.composition || null, bottle: l.bottle || null, label: l.label || null, instruction: l.instruction || null } })) });
    setBusy(false); if (res.error) return;
    toast("Sent to the owners for approval"); d.reloadAll(); onDone();
  };
  return <div style={{ maxWidth: 940 }}>
    <p className="small-muted">For a party that already exists, at the rate already on file for it. Choose the party, then pick the product: its approval, pack, bottle and rate fill in from the party master. The rate is the BOM sell price of the formula that matches the product, the approval number and the pack size exactly. If the BOM has no such formula it says so: add it to the BOM first. If there is no earlier rate, or the rate must change, use “New quote”.</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
      <Field label="Quote from"><select className="inp" value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}>{d.companies.rows.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Party (must already exist) *">
        {party ? <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b>{party.name}</b><button className="btn-ghost sm" onClick={() => { setParty(null); setPq(""); setLines((ls) => ls.map((l) => ({ ...l, look: null }))); }}>Change</button></div>
          : <><input className="inp" autoComplete="off" placeholder="Type part of the party name" value={pq} onChange={(e) => setPq(e.target.value)} />
            {found.map((p) => <div key={p.id} className="small-muted" style={{ cursor: "pointer", padding: "3px 0" }} onClick={() => { setParty(p); setPq(""); }}>{p.name}</div>)}</>}
      </Field>
      <Field label="Contact person"><input className="inp" autoComplete="off" value={f.contact_person} onChange={(e) => setF({ ...f, contact_person: e.target.value })} /></Field>
      <Field label="City"><input className="inp" autoComplete="off" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
      <Field label="State"><input className="inp" autoComplete="off" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></Field>
      <Field label="Email"><input className="inp" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
    </div>
    <h4 style={{ margin: "16px 0 6px" }}>Order slip details</h4>
    {lines.map((l, i) => <div key={i} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 10, marginBottom: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 8 }}>
        {party && <Field label={`Pick from ${party.name}'s products (party master)`} wide><select className="inp" value="" onChange={(e) => pick(i, e.target.value)}><option value="">{prods.length ? "Choose a product to fill everything…" : "No products on file for this party"}</option>{prods.map((x, k) => <option key={k} value={k}>{x.name}{x.pack_size ? ` · ${x.pack_size}` : ""}{x.approval_no ? ` · ${x.approval_no}` : ""}{x.rate ? ` · ₹${money(x.rate)}` : ""}</option>)}</select></Field>}
        <Field label="Product name *"><input className="inp" autoComplete="off" value={l.product_name} onChange={(e) => setLine(i, { product_name: e.target.value, look: null })} /></Field>
        <Field label="Composition / comparative product"><input className="inp" autoComplete="off" value={l.composition} onChange={(e) => setLine(i, { composition: e.target.value })} /></Field>
        <Field label="Approval number"><input className="inp" autoComplete="off" value={l.approval_no} onChange={(e) => setLine(i, { approval_no: e.target.value, look: null })} /></Field>
        <Field label="Pack size (e.g. 150 ml)"><input className="inp" autoComplete="off" value={l.pack_size} onChange={(e) => setLine(i, { pack_size: e.target.value })} /></Field>
        <Field label="Order qty *"><input className="inp" autoComplete="off" inputMode="numeric" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
        <Field label="Rate written on the slip"><input className="inp" autoComplete="off" inputMode="decimal" value={l.slip_rate} onChange={(e) => setLine(i, { slip_rate: e.target.value })} /></Field>
        <Field label="Bottle / tube"><input className="inp" autoComplete="off" value={l.bottle} onChange={(e) => setLine(i, { bottle: e.target.value })} /></Field>
        <Field label="Label stock as written on the slip (e.g. 1080) or the label name"><input className="inp" autoComplete="off" value={l.label} onChange={(e) => setLine(i, { label: e.target.value, look: null })} /></Field>
        <Field label="Special instructions"><input className="inp" autoComplete="off" value={l.instruction} onChange={(e) => setLine(i, { instruction: e.target.value })} /></Field>
      </div>
      <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn-ghost" onClick={() => look(i)}>Find the BOM rate</button>
        {lines.length > 1 && <button className="btn-ghost sm" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>Remove line</button>}
        {l.look && (l.look.source
          ? <span style={{ fontSize: 13 }}>{l.look.source.origin === "bom" ? `BOM sell price (${l.look.source.formula_name})` : l.look.source.origin === "master" ? "Rate in the party master" : "Last approved rate"} <b>₹{money(l.look.source.price)}</b> · {l.look.source.origin === "master" ? "updated " : l.look.source.origin === "bom" ? "" : `${l.look.source.quote_no} `}{l.look.source.origin === "bom" ? "" : `${dmy(l.look.source.date)} (${days(l.look.source.date)} days ago)`}{l.look.source.origin !== "bom" && days(l.look.source.date) > 90 && <b style={{ color: "#d97706" }}> · older than 90 days, the owner will see a warning</b>}
            {num(l.slip_rate) > 0 && Math.abs(num(l.slip_rate) - num(l.look.source.price)) > 0.005 && <b style={{ color: "#dc2626" }}> · the slip says ₹{money(l.slip_rate)}: check</b>}
            {l.approval_no && !l.look.approval?.found && <b style={{ color: "#dc2626" }}> · approval number not in the list</b>}</span>
          : <span style={{ color: "#dc2626", fontSize: 13 }}><b>{l.look.bom?.message || "No BOM rate found."}</b>{(l.look.bom?.hints || []).length > 0 && <span className="small-muted"> In BOM under this approval: {l.look.bom.hints.map((h) => typeof h === "object" ? `${h.name}` : h).join(", ")}</span>}</span>)}
      </div>
    </div>)}
    <button className="btn-ghost" onClick={() => setLines((ls) => [...ls, empty()])}>＋ Add another product</button>
    <Field label="Remarks for the owners (not on the quote)"><textarea className="inp" rows="2" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
    <button className="btn-primary" disabled={busy} onClick={save}>{busy ? "Sending…" : "Apply for approval"}</button>
  </div>;
}

// ---------- approver: the card, laid out like the paper order slip ----------
export function RepeatCard({ d, r, lines, busy, setBusy, valid }) {
  const [ask, dialog] = useConfirm(); const [looks, setLooks] = useState({}); const [note, setNote] = useState("");
  useEffect(() => { let live = true; (async () => { const m = {}; for (const l of lines) { const x = await supabase.rpc("zq_repeat_lookup", { p_party: r.party_id, p_product: l.product_name, p_approval: l.approval_no, p_label: slipStock(l.slip?.label) != null ? null : (l.slip?.label || null), p_pack: l.pack_size || null }); m[l.id] = x.data || null; } if (live) setLooks(m); })(); return () => { live = false; }; }, [r.id]); // eslint-disable-line
  const cat = d.catalog || { approvals: [], formulas: [], packing: [] };
  const rows = useMemo(() => lines.map((l) => {
    const s = l.slip || {}, src = l.source || {}, lk = looks[l.id], warn = [], ok = [];
    const ap = cat.approvals.find((a) => a.no === l.approval_no);
    const formula = l.formula_code || ap?.formula || null;
    if (!l.approval_no) warn.push("No approval number on the request."); else if (!ap && !lk?.approval?.found) warn.push(`Approval ${l.approval_no} is not in the approvals master.`); else { ok.push(`Approval ${l.approval_no} found`); if (lk?.approval && lk.approval.active === false) warn.push("This approval is marked inactive."); }
    if (!formula) warn.push("No formula linked: the BOM cost cannot be checked.");
    const age = src.origin === "bom" ? null : days(src.date); if (age != null && age > 90) warn.push(`The rate is ${age} days old (${src.quote_no}).`);
    if (num(s.slip_rate) > 0 && Math.abs(num(s.slip_rate) - num(l.proposed_price)) > 0.005) warn.push(`Slip rate ₹${money(s.slip_rate)} differs from the approved rate ₹${money(l.proposed_price)}.`);
    const usual = lk?.commercial?.primary_pack || null; let packDiff = false;
    if (usual && s.bottle && norm(usual) !== norm(s.bottle) && !norm(usual).includes(norm(s.bottle)) && !norm(s.bottle).includes(norm(usual))) { packDiff = true; warn.push(`Bottle / tube on the slip (${s.bottle}) differs from the usual (${usual}).`); }
    const srcPack = src.pack_size; const packSizeDiff = srcPack && l.pack_size && packKey(srcPack) !== packKey(l.pack_size);
    if (packSizeDiff) warn.push(`Pack size ${l.pack_size} differs from the last quote (${srcPack}).`);
    const lab = lk?.labels?.[0]; let labelNote = null;
    const ss = slipStock(s.label);
    if (ss != null) { labelNote = ss >= num(l.qty) ? { t: `Label stock on the slip: ${ss.toLocaleString("en-IN")} for ${num(l.qty).toLocaleString("en-IN")} needed`, bad: false } : { t: `Label stock on the slip is only ${ss.toLocaleString("en-IN")}, ${num(l.qty).toLocaleString("en-IN")} needed`, bad: true }; if (labelNote.bad) warn.push("Label stock is short for this quantity."); }
    else if (s.label) { if (!lk?.labels?.length) labelNote = { t: `No label matching “${s.label}” found in stock records.`, bad: true }; else { const have = num(lab.stock); labelNote = have >= num(l.qty) ? { t: `${lab.name}: ${have.toLocaleString("en-IN")} in stock for ${num(l.qty).toLocaleString("en-IN")} needed`, bad: false } : { t: `${lab.name}: only ${have.toLocaleString("en-IN")} in stock, ${num(l.qty).toLocaleString("en-IN")} needed`, bad: true }; if (labelNote.bad) warn.push("Label stock is short for this quantity."); } }
    // cost check: the build-up saved with the last approved quote, against today's BOM raw material and processing (packing and misc as then)
    const bld = d.lineCosts.rows.find((c) => c.line_id === src.line_id)?.build; let cost = null;
    if (bld && formula) {
      const row = d.costs.find((c) => c.code === (bld.formula || formula)), lc = row ? lineCost(row, [], d.rates, false, d.purchase, 0) : null;
      if (lc) { const thenMaking = num(bld.material) + num(bld.processing) + num(bld.wastage), nowMaking = lc.parts.rm + lc.parts.processing + (lc.wastePct / 100) * lc.parts.rm, extra = num(bld.packing_total) + num(bld.misc_total);
        const mThen = num(bld.margin_pct), mNow = nowMaking > 0 ? Math.round(((num(l.proposed_price) - extra - nowMaking) / nowMaking) * 1000) / 10 : null, move = thenMaking > 0 ? Math.round(((nowMaking - thenMaking) / thenMaking) * 1000) / 10 : null;
        cost = { thenMaking, nowMaking, extra, mThen, mNow, move, code: bld.formula || formula };
        if (move != null && Math.abs(move) > 5) warn.push(`Raw material and processing cost moved ${move > 0 ? "+" : ""}${move}% since the last quote.`);
        if (mNow != null && mNow < mThen - 0.05) warn.push(`Margin at this rate is ${mNow}% now against ${mThen}% then.`); }
    } else if (formula) {
      const row = d.costs.find((c) => c.code === formula), lc = row ? lineCost(row, [], d.rates, false, d.purchase, 0) : null;
      if (lc) { const nowMaking = lc.parts.rm + lc.parts.processing + (lc.wastePct / 100) * lc.parts.rm; cost = { bomOnly: true, nowMaking, mNow: nowMaking > 0 ? Math.round(((num(l.proposed_price) - nowMaking) / nowMaking) * 1000) / 10 : null }; }
      else if (src.origin !== "bom") warn.push("No cost build-up saved with the last quote: the cost cannot be compared.");
    }
    return { l, s, src, ap, formula, usual, packDiff, packSizeDiff, labelNote, cost, warn, ok };
  }), [lines, looks, d.lineCosts.rows, d.costs]); // eslint-disable-line
  const allWarn = rows.flatMap((x) => x.warn.map((w) => `Line ${x.l.line_no}: ${w}`));
  const approve = async () => {
    if (allWarn.length && note.trim().length < 3) return toast("There are warnings. Please type a short reason for approving anyway.", "err");
    if (!(await ask({ title: "Approve at the last rate?", body: `${r.customer_name}: ${rows.length} product(s) at the earlier approved rate${allWarn.length ? `, with ${allWarn.length} warning(s)` : ""}. The quote gets its number now.`, okText: "Approve" }))) return;
    setBusy(true); const res = await rpc("zq_approve_repeat", { p_request: r.id, p_valid_days: Number(valid) || 15, p_note: note.trim() || null, p_checks: { warnings: allWarn, lines: rows.map((x) => ({ line: x.l.line_no, approval: x.l.approval_no, formula: x.formula, rate: x.l.proposed_price, from: x.src.quote_no, cost: x.cost })) } }); setBusy(false);
    if (res.data) { toast(`Approved as ${res.data}`); d.reloadAll(); }
  };
  const giveBack = async () => { const why = window.prompt("Why is this request being returned?"); if (!why || !why.trim()) return; setBusy(true); const res = await rpc("zq_return_repeat", { p_request: r.id, p_reason: why.trim() }); setBusy(false); if (!res.error) { toast("Returned"); d.reloadAll(); } };
  const cell = { border: "1px solid #94a3b8", padding: "6px 8px", verticalAlign: "top", fontSize: 13 };
  return <div style={{ border: "2px solid #0f766e", borderRadius: 10, padding: 10, margin: "8px 0" }}>
    {dialog}
    <b>🔁 Repeat quote: existing party, existing rate</b> <span className="small-muted">· asked by {r.created_by_name} on {dmy(r.created_at)}</span>
    {rows.map(({ l, s, src, ap, formula, usual, packDiff, packSizeDiff, labelNote, cost, warn, ok }) => <div key={l.id} style={{ marginTop: 10 }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        <tr style={{ background: "#f1f5f9", fontWeight: 600 }}><td style={cell}>Party</td><td style={cell}>Product</td><td style={cell}>Composition / comparative</td><td style={cell}>Pack size</td><td style={cell}>Order qty</td><td style={cell}>Rate</td><td style={cell}>Approval</td></tr>
        <tr><td style={cell}>{r.customer_name}{r.city ? `, ${r.city}` : ""}</td><td style={cell}>{l.product_name}</td><td style={cell}>{s.composition || l.description || "—"}</td>
          <td style={{ ...cell, background: packSizeDiff ? "#fef3c7" : undefined }}>{l.pack_size || "—"}</td><td style={cell}>{Number(l.qty).toLocaleString("en-IN")}</td>
          <td style={{ ...cell, fontWeight: 700 }}>₹{money(l.proposed_price)}<div className="small-muted" style={{ fontWeight: 400 }}>{src.origin === "bom" ? `BOM sell price · ${src.formula_name || formula}` : `${src.quote_no} · ${dmy(src.date)}`}{src.origin === "zoho" ? " (Zoho)" : ""}</div></td>
          <td style={cell}>{l.approval_no || "—"}{ap && <div className="small-muted">{ap.cosmetic}{ap.products ? ` · ${ap.products}` : ""}</div>}</td></tr>
        <tr style={{ background: "#f1f5f9", fontWeight: 600 }}><td style={cell} colSpan={2}>Bottle / tube</td><td style={cell} colSpan={2}>Label / PM status</td><td style={cell} colSpan={3}>Special instructions</td></tr>
        <tr><td style={{ ...cell, background: packDiff ? "#fef3c7" : undefined }} colSpan={2}>On the slip: {s.bottle || "—"}<div className="small-muted">Usual for this party and approval: {usual || "not on file"}</div></td>
          <td style={{ ...cell, background: labelNote?.bad ? "#fee2e2" : undefined }} colSpan={2}>{s.label || "—"}{labelNote && <div className="small-muted">{labelNote.t}</div>}</td><td style={cell} colSpan={3}>{s.instruction || "—"}</td></tr>
      </tbody></table>
      <div style={{ fontSize: 12.5, margin: "6px 0", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: "6px 10px" }}>
        <b>Owner check</b> · formula {formula || "—"} · {ok.join(" · ") || "no confirmations"}
        {cost?.bomOnly ? <div>Rate is the BOM sell price. Raw material + processing + wastage today: <b>₹{money(cost.nowMaking)}</b> (packing not included); margin over that: <b>{cost.mNow}%</b>.</div> : cost ? <div>Raw material + processing + wastage: <b>₹{money(cost.nowMaking)}</b> today against ₹{money(cost.thenMaking)} at the last quote ({cost.move > 0 ? "+" : ""}{cost.move}%). Packing and misc as then: ₹{money(cost.extra)}. Margin at this rate: <b>{cost.mNow}%</b> now, {cost.mThen}% then.</div> : <div className="small-muted">Cost comparison not available.</div>}
        {warn.map((w, i) => <div key={i} style={{ color: "#b45309", fontWeight: 600 }}>⚠ {w}</div>)}
      </div>
    </div>)}
    {r.remarks && <p style={{ fontSize: 13 }}><b>Remarks:</b> {r.remarks}</p>}
    {allWarn.length > 0 && <Field label="Why approve despite the warnings? (kept in the record)"><input className="inp" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><button className="btn-primary" disabled={busy || r.created_by === d.me.id} onClick={approve}>Approve at this rate</button><button className="btn-ghost" disabled={busy} onClick={giveBack}>Return with a reason</button></div>
    {r.created_by === d.me.id && <div className="small-muted">You asked for this, so another approver must approve it.</div>}
  </div>;
}

// Repeat quotes with their trail: who applied, who approved or returned, and the checks.
export function RepeatHistory({ d }) {
  const reqs = d.requests.rows.filter((r) => r.kind === "repeat"); const ev = d.events.rows;
  if (!reqs.length) return <Empty>No repeat quotes yet.</Empty>;
  return <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Asked</th><th>Party</th><th>By</th><th>Status</th><th>Quote</th><th>Trail</th></tr></thead><tbody>
    {reqs.map((r) => <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => d.openRequest(r.id)}><td>{dmy(r.created_at)}</td><td>{r.customer_name}</td><td>{r.created_by_name}</td><td>{r.status}</td><td>{r.quote_no || "—"}</td>
      <td style={{ fontSize: 12 }}>{ev.filter((e) => e.request_id === r.id && e.kind.startsWith("repeat_")).map((e) => `${dmy(e.at)} ${e.kind.replace("repeat_", "")} (${e.by_name || ""})${e.kind === "repeat_approved" && e.detail?.checks?.warnings?.length ? ` with ${e.detail.checks.warnings.length} warning(s)` : ""}${e.kind === "repeat_returned" ? `: ${e.detail?.reason || ""}` : ""}`).join(" · ")}</td></tr>)}
  </tbody></table></div>;
}

// Products in the party master that cannot be priced from the BOM yet, with the reason: the BOM team's to-do list.
const GAP = { no_product: ["Not in BOM", "#dc2626"], wrong_pack: ["Pack size missing in BOM", "#d97706"], wrong_approval: ["Under another approval in BOM", "#d97706"], no_price: ["No sell price in BOM", "#7c3aed"], no_approval: ["No approval number in master", "#64748b"], no_pack: ["No pack size", "#64748b"], ambiguous: ["Duplicate in BOM", "#7c3aed"] };
export function BomGaps() {
  const [rows, setRows] = useState(null); const [f, setF] = useState(""); const [q, setQ] = useState("");
  useEffect(() => { supabase.rpc("zq_bom_gaps").then(({ data, error }) => { if (error) toast(error.message, "err"); setRows(data || []); }); }, []);
  if (!rows) return <div className="loading">Checking every party product against the BOM…</div>;
  const cnt = {}; for (const r of rows) cnt[r.status] = (cnt[r.status] || 0) + 1;
  const list = rows.filter((r) => (!f || r.status === f) && (!q || `${r.party} ${r.product} ${r.approval_no || ""}`.toLowerCase().includes(q.toLowerCase())));
  const csv = () => {
    const esc = (v) => { let t = String(v ?? ""); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
    const body = [["Party", "Product", "Approval", "Pack size", "Problem", "Detail"], ...list.map((r) => [r.party, r.product, r.approval_no, r.pack_size, GAP[r.status]?.[0] || r.status, r.message])].map((x) => x.map(esc).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + body], { type: "text/csv" })); a.download = "products-missing-in-bom.csv"; a.click();
  };
  return <>
    <p className="small-muted">Every active product of the party master is matched to the BOM by brand name, approval number and pack size. These cannot be priced from the BOM yet. Fix the BOM (add the formula, the pack size or the sell price) or the master (approval number, pack size), then they drop off this list.</p>
    <div className="nx-chips">{Object.entries(cnt).map(([k, n]) => <button key={k} className={f === k ? "on" : ""} style={{ "--c": GAP[k]?.[1] || "#64748b" }} onClick={() => setF(f === k ? "" : k)}>{GAP[k]?.[0] || k} <em>{n}</em></button>)}</div>
    <div style={{ display: "flex", gap: 8, margin: "8px 0", alignItems: "center", flexWrap: "wrap" }}><input className="inp" style={{ maxWidth: 320 }} autoComplete="off" placeholder="Search party, product or approval" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn-ghost" onClick={csv}>Download for Excel</button><span className="small-muted">{list.length} of {rows.length}</span></div>
    {!list.length ? <Empty>Nothing to show.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Party</th><th>Product</th><th>Approval</th><th>Pack</th><th>Problem</th></tr></thead><tbody>
      {list.slice(0, 400).map((r, i) => <tr key={i}><td>{r.party}</td><td>{r.product}</td><td>{r.approval_no || "—"}</td><td>{r.pack_size || "—"}</td><td><b style={{ color: GAP[r.status]?.[1] }}>{GAP[r.status]?.[0] || r.status}</b><div className="small-muted">{r.message}</div></td></tr>)}
    </tbody></table>{list.length > 400 && <div className="small-muted">Showing the first 400. Use the filters or download for Excel to see all.</div>}</div>}
  </>;
}
