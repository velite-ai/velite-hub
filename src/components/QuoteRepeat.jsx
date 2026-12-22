import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Field, Empty, useConfirm } from "./ui";
import { lineCost, termsFor, packKey, money, dmy, earlierPrices, companyFor } from "../lib/quoteRules";
import { CompanyField } from "./QuoteCompany";
import { BomChip, useProductMaster } from "./ProductPick";

// Repeat quotes: a preparer applies for approval of a quote for an EXISTING party at its EXISTING (last approved) rate.
// The rate is found again by the server (the screen cannot set it). An owner / approver then approves it on a card laid out like the paper order slip.
const rpc = async (name, args) => { const { data, error } = await supabase.rpc(name, args); if (error) { toast(error.message, "err"); return { error }; } return { data }; };
const days = (d) => d ? Math.floor((Date.now() - new Date(String(d).slice(0, 10)).getTime()) / 86400000) : null;
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const num = (n) => Number(n) || 0;
// "Label-1080" / "1080" on the slip is a stock figure (labels in stock), not a material name
const slipStock = (t) => { const m = String(t || "").match(/^\s*(?:labels?\s*)?[-:]?\s*(\d[\d,]*)\s*$/i); return m ? Number(m[1].replace(/,/g, "")) : null; };

// ---------- preparer: apply ----------
// BOM first: the products and rates come live from the BOM formulas of the brands linked to the party. The party master gives only the party's details;
// anything corrected here is written back to the master (contact fields only) and logged, so the master improves with use.
export function RepeatQuote({ d, onDone, prefill }) {
  const empty = () => ({ product_name: "", approval_no: "", formula: "", pack_size: "", qty: "", slip_rate: "", composition: "", bottle: "", label: "", instruction: "", look: null, order: null, mode: "", mode_note: "" });
  const ix = useProductMaster();
  const [parties, setParties] = useState([]); const [pq, setPq] = useState(""); const [party, setParty] = useState(null); const [card, setCard] = useState(null);
  const [f, setF] = useState({ company_id: d.companies.rows.find((c) => c.is_active)?.id || "", company_manual: false, contact_person: "", city: "", state: "", email: "", phone: "", address: "", remarks: "" });
  const [orders, setOrders] = useState([]); const [lines, setLines] = useState([empty()]); const [busy, setBusy] = useState(false); const [prods, setProds] = useState(null); const [stateNote, setStateNote] = useState("");
  useEffect(() => { supabase.rpc("zq_parties").then(({ data }) => setParties((data || []).filter((p) => p.is_active))); }, []);
  useEffect(() => {
    setProds(null); setCard(null); setOrders([]); if (!party) return; let live = true;
    supabase.rpc("zq_party_orders", { p_party: party.id }).then(({ data }) => { if (live) setOrders(data || []); });
    supabase.rpc("zq_party_bom_products", { p_party: party.id }).then(({ data }) => { if (live) setProds(data || []); });
    supabase.rpc("zq_party_card", { p_party: party.id }).then(({ data }) => { if (!live || !data) return; setCard(data);
      setF((x) => ({ ...x, contact_person: data.contact_person || "", city: data.city || "", state: data.state || "", email: data.email || "", phone: String(data.phone || "").replace(/^'/, ""), address: data.address || "" })); });
    return () => { live = false; };
  }, [party]);
  const terms = d.terms.rows.filter((t) => t.kind === "term" && t.is_active).sort((a, b) => a.sort - b.sort);
  const setLine = (i, v) => setLines((ls) => ls.map((l, j) => j === i ? { ...l, ...v } : l));
  const found = pq.trim().length >= 2 ? parties.filter((p) => p.name.toLowerCase().includes(pq.trim().toLowerCase())).slice(0, 8) : [];
  const cityOut = async () => {
    const c = f.city.trim(); if (!c) return;
    const { data } = await supabase.rpc("zq_state_for_city", { p_city: c });
    if (data) { setF((x) => ({ ...x, state: data })); setStateNote(""); } else if (!f.state.trim()) setStateNote("This city is not in the list yet: type the state. It is remembered for next time.");
  };
  const look = async (i) => {
    const l = lines[i]; if (!party) return toast("Choose the party first.", "err"); if (!l.product_name.trim()) return toast("Choose or type the product first.", "err");
    await lookWith(i, l);
  };
  const lookWith = async (i, l) => {
    const r = await rpc("zq_repeat_lookup", { p_party: party.id, p_product: l.product_name.trim(), p_approval: l.approval_no || null, p_label: slipStock(l.label) != null ? null : (l.label || null), p_pack: l.pack_size || null });
    if (r.data) setLine(i, { look: r.data, formula: r.data.source?.formula || "", bottle: l.bottle || r.data.commercial?.primary_pack || "" });
  };
  const pick = async (i, idx) => {
    const x = prods?.[idx]; if (!x) return;
    const v = { product_name: x.name, approval_no: x.approval_no || "", pack_size: x.pack_size || "", formula: x.code, look: null };
    setLine(i, v); await lookWith(i, { ...lines[i], ...v });
  };
  // Fill a line from one of this party's Third-Party orders (the order's price per piece becomes "Rate written on the slip"). The person chooses the order; nothing is matched by guesswork.
  const pickOrder = async (i, id) => {
    const o = orders.find((x) => x.id === id); if (!o) return;
    const cur = lines[i], nm = (t) => String(t || "").trim().toLowerCase();
    const bom = (prods || []).find((x) => x.ready && nm(x.name) === nm(o.brand_name) && (!o.pack_size || !x.pack_size || packKey(x.pack_size) === packKey(o.pack_size)));
    const v = { pack_size: o.pack_size || cur.pack_size, qty: o.qty ? String(o.qty) : cur.qty, slip_rate: String(o.price), composition: o.composition || cur.composition, instruction: o.instruction || cur.instruction,
      approval_no: bom?.approval_no || o.approval_no || cur.approval_no, product_name: bom?.name || cur.product_name || o.brand_name || "", formula: bom?.code || cur.formula, look: null,
      order: { id: o.id, date: o.order_date, price: Number(o.price), qty: o.qty, brand: o.brand_name, pack: o.pack_size } };
    setLine(i, v);
    if (party) await lookWith(i, { ...cur, ...v }); if (!bom) toast("Order filled in. This product has no BOM rate yet: you can still send it to the owners (tick the box under the line).");
  };
  // Coming from a Third-Party order: choose its party, then fill line 1 from that order once the party's orders and BOM products have loaded.
  const pre = useRef({ party: false, order: false });
  useEffect(() => { if (!prefill || pre.current.party || !parties.length) return; pre.current.party = true; const p = parties.find((x) => x.id === prefill.party_id); if (p) { setParty(p); setPq(p.name); } else toast("This party is not in the party master yet, so a repeat quote cannot be made. Use New quote.", "err"); }, [prefill, parties]); // eslint-disable-line
  useEffect(() => { if (!prefill || pre.current.order || !party || prods === null || !orders.length) return; pre.current.order = true; if (orders.some((o) => o.id === prefill.order_id)) pickOrder(0, prefill.order_id); else toast("That order has no price, so nothing was filled in."); }, [prefill, party, prods, orders]); // eslint-disable-line
  useEffect(() => { const first = d.companies.rows.find((c) => c.is_active)?.id; if (first && !f.company_id) setF((x) => (x.company_id ? x : { ...x, company_id: first })); }, [d.companies.rows]); // eslint-disable-line
  const save = async () => {
    if (!party) return toast("Choose the party.", "err");
    const co = companyFor(lines.map((l) => l.approval_no), d.companies.rows);
    if (co.mixed && !f.company_manual) return toast("VP products are from Velite Pharmaceuticals and RVH products from Velite Healthcare. Please make a separate quote for each company, or choose the company that supplies both.", "err");
    const companyId = (!f.company_manual && co.company?.id) || f.company_id;
    if (!companyId) return toast("Choose the company the quote is from.", "err");
    // find the BOM rate for any line not looked up yet, so nobody has to remember the button
    const lks = [];
    for (const [i, l] of lines.entries()) {
      if (!l.product_name.trim() || !num(l.qty)) return toast(`Line ${i + 1}: product and quantity are needed.`, "err");
      let lk = l.look;
      if (!lk) { const r = await rpc("zq_repeat_lookup", { p_party: party.id, p_product: l.product_name.trim(), p_approval: l.approval_no || null, p_label: slipStock(l.label) != null ? null : (l.label || null), p_pack: l.pack_size || null }); if (!r.data) return; lk = r.data; setLine(i, { look: lk, formula: lk.source?.formula || l.formula, bottle: l.bottle || lk.commercial?.primary_pack || "" }); }
      lks.push(lk);
    }
    for (const [i, l] of lines.entries()) if (!lks[i].source && !l.mode) return toast(`Line ${i + 1}: there is no BOM rate. Tick “Send to the owners without a BOM rate” under the line, then press Apply again.`, "err");
    setBusy(true);
    const head = { company_id: companyId, company_manual: !!f.company_manual, party_id: party.id, customer_name: party.name, contact_person: f.contact_person || null, city: f.city || null, state: f.state || null, email: f.email || null, phone: f.phone || null, remarks: f.remarks || null,
      party_update: { contact_person: f.contact_person, city: f.city, state: f.state, email: f.email, phone: f.phone, address: f.address },
      include_printed: false, terms: termsFor(terms, false, terms.filter((t) => t.default_on).map((t) => t.id)) };
    const res = await rpc("zq_apply_repeat", { p_head: head, p_lines: lines.map((l, idx) => ({ product_name: l.product_name.trim(), approval_no: l.approval_no.trim() || null, pack_size: l.pack_size || null, qty: num(l.qty), mode: lks[idx]?.source ? null : (l.mode || null), mode_note: lks[idx]?.source ? null : (l.mode_note || null), description: l.composition || null,
      formula_code: l.formula || null, slip: { order: l.order || null, slip_rate: l.slip_rate || null, composition: l.composition || null, bottle: l.bottle || null, label: l.label || null, instruction: l.instruction || null } })) });
    setBusy(false); if (res.error) return;
    toast(lks.some((k) => !k.source) ? "Sent to the owners. For a line with no BOM rate they decide: create the BOM or price it by hand." : "Sent to the owners for approval"); d.reloadAll(); onDone();
  };
  const ready = (prods || []).map((x, k) => ({ x, k })).filter((o) => o.x.ready), notReady = (prods || []).filter((x) => !x.ready);
  const inp = (key, label, extra = {}) => <Field label={label}><input className="inp" autoComplete="off" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...extra} /></Field>;
  return <div style={{ maxWidth: 940 }}>
    {prefill && <div style={{ background: "#fef3c7", border: "1px solid #f59e0b", borderRadius: 8, padding: "8px 12px", margin: "0 0 10px", fontSize: 13 }}><b>Not sent yet.</b> Your order is saved and filled in below. The request appears under <b>Quote requests</b> only after you pick the BOM product, press <b>Find the BOM rate</b> and then <b>Apply for approval</b> at the bottom.</div>}
    <p className="small-muted">For a party that already exists. The products and the rate come from the BOM: pick the product and its approval number, pack size and BOM sell price fill in. The party’s details come from the party master; correct them here if they are old and the master is updated too. If the BOM has no matching formula it says so: add it to the BOM first. For a new rate or a new party use “New quote”.</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
      <CompanyField companies={d.companies.rows} approvals={lines.map((l) => l.approval_no)} value={f.company_id} manual={f.company_manual} onChange={(id, m) => setF((x) => ({ ...x, company_id: id, company_manual: m }))} />
      <Field label="Party (must already exist) *">
        {party ? <div style={{ display: "flex", gap: 8, alignItems: "center" }}><b>{party.name}</b><button className="btn-ghost sm" onClick={() => { setParty(null); setPq(""); setLines([empty()]); setF((x) => ({ ...x, contact_person: "", city: "", state: "", email: "", phone: "", address: "" })); }}>Change</button></div>
          : <><input className="inp" autoComplete="off" placeholder="Type part of the party name" value={pq} onChange={(e) => setPq(e.target.value)} />
            {found.map((p) => <div key={p.id} className="small-muted" style={{ cursor: "pointer", padding: "3px 0" }} onClick={() => { setParty(p); setPq(""); }}>{p.name}</div>)}</>}
      </Field>
    </div>
    {party && <>
      <h4 style={{ margin: "14px 0 4px" }}>Party details <span className="small-muted" style={{ fontWeight: 400 }}>· from the party master{card?.contacts?.length ? ", contact from Zoho" : ""}. Correct anything that is old: the master is updated.</span></h4>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
        {inp("contact_person", "Contact person")}
        <Field label="City"><input className="inp" autoComplete="off" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} onBlur={cityOut} /></Field>
        <Field label="State (fills from the city)"><input className="inp" autoComplete="off" value={f.state} onChange={(e) => { setF({ ...f, state: e.target.value }); setStateNote(""); }} /></Field>
        {inp("email", "Email")}{inp("phone", "Phone")}{inp("address", "Address")}
      </div>
      {stateNote && <div className="small-muted" style={{ color: "#d97706" }}>{stateNote}</div>}
    </>}
    <h4 style={{ margin: "16px 0 6px" }}>Order slip details</h4>
    {party && prods && !prods.length && <div style={{ border: "1px solid #fecaca", background: "#fef2f2", borderRadius: 8, padding: 10, marginBottom: 10, fontSize: 13 }}><b>No BOM brand is linked to {party.name} yet.</b> An owner has to link the brand once (Quotes → Link BOM brands to parties). Until then the product cannot be picked.</div>}
    {lines.map((l, i) => <div key={i} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 10, marginBottom: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 8 }}>
        {party && <Field label={`Pick from the BOM products of ${party.name}`} wide><select className="inp" value="" onChange={(e) => pick(i, e.target.value)}><option value="">{prods === null ? "Loading…" : ready.length ? "Choose a product to fill everything…" : "No product ready to quote"}</option>
          {ready.map((o) => <option key={o.k} value={o.k}>{o.x.name}{o.x.pack_size ? ` · ${o.x.pack_size}` : ""} · {o.x.approval_no} · ₹{money(o.x.rate)}</option>)}
          {notReady.length > 0 && <optgroup label="Cannot be quoted yet: fix the BOM">{notReady.map((x) => <option key={x.code} value="" disabled>{x.full_name} — {x.why}</option>)}</optgroup>}</select></Field>}
        {party && orders.length > 0 && <Field label={`Or pull from an order of ${party.name} (rate comes from the order)`} wide><select className="inp" value="" onChange={(e) => pickOrder(i, e.target.value)}><option value="">Choose an order…</option>
          {orders.map((o) => <option key={o.id} value={o.id}>{o.order_date ? dmy(o.order_date) : "no date"} · {o.brand_name}{o.pack_size ? ` · ${o.pack_size}` : ""} · {o.qty ? Number(o.qty).toLocaleString("en-IN") + " pcs" : "qty ?"} · ₹{money(o.price)}{o.closed ? " (closed)" : ""}</option>)}</select></Field>}
        {l.order && <div className="small-muted" style={{ gridColumn: "1 / -1", color: "#0f766e" }}>✔ Rate ₹{money(l.order.price)} and quantity taken from the order of {l.order.date ? dmy(l.order.date) : "—"} ({l.order.brand}). <button type="button" className="btn-ghost sm" onClick={() => setLine(i, { order: null })}>remove link</button></div>}
        <Field label="Product name *"><input className="inp" autoComplete="off" value={l.product_name} onChange={(e) => setLine(i, { product_name: e.target.value, look: null })} /><BomChip ix={ix} name={l.product_name} pack={l.pack_size} code={l.formula || null} /></Field>
        <Field label="Composition / comparative product"><input className="inp" autoComplete="off" value={l.composition} onChange={(e) => setLine(i, { composition: e.target.value })} /></Field>
        <Field label="Approval number"><input className="inp" autoComplete="off" value={l.approval_no} onChange={(e) => setLine(i, { approval_no: e.target.value, look: null })} /></Field>
        <Field label="Pack size (e.g. 150 ml)"><input className="inp" autoComplete="off" value={l.pack_size} onChange={(e) => setLine(i, { pack_size: e.target.value, look: null })} /></Field>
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
          ? <span style={{ fontSize: 13 }}>BOM sell price ({l.look.source.formula_name}) <b>₹{money(l.look.source.price)}</b>
            {num(l.slip_rate) > 0 && Math.abs(num(l.slip_rate) - num(l.look.source.price)) > 0.005 && <b style={{ color: "#dc2626" }}> · the slip says ₹{money(l.slip_rate)}: check</b>}
            {l.approval_no && !l.look.approval?.found && <b style={{ color: "#dc2626" }}> · approval number not in the list</b>}</span>
          : <span style={{ color: "#dc2626", fontSize: 13 }}><b>{l.look.bom?.message || "No BOM rate found."}</b>{(l.look.bom?.hints || []).length > 0 && <span className="small-muted"> In BOM under this approval: {l.look.bom.hints.map((h) => typeof h === "object" ? `${h.name}` : h).join(", ")}</span>}</span>)}
      </div>
      {l.look && !l.look.source && <div style={{ marginTop: 8, border: "1px solid #fde68a", background: "#fffbeb", borderRadius: 8, padding: "8px 10px" }}>
        <div style={{ fontSize: 13, marginBottom: 6 }}><b>No BOM rate for this product.</b> You can still send it: the owners decide whether to create the BOM or to price it by hand.</div>
        <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={l.mode === "owner_decides"} onChange={(e) => setLine(i, { mode: e.target.checked ? "owner_decides" : "" })} /> Send to the owners without a BOM rate</label>
        {l.mode === "owner_decides" && <input className="inp" style={{ marginTop: 6 }} autoComplete="off" placeholder="Note for the owners (optional): new brand, what is needed…" value={l.mode_note} onChange={(e) => setLine(i, { mode_note: e.target.value })} />}
      </div>}
    </div>)}
    <button className="btn-ghost" onClick={() => setLines((ls) => [...ls, empty()])}>＋ Add another product</button>
    <Field label="Remarks for the owners (not on the quote)"><textarea className="inp" rows="2" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
    <button className="btn-primary" disabled={busy} onClick={save}>{busy ? "Sending…" : "Apply for approval"}</button>
  </div>;
}

// ---------- approver: the card, laid out like the paper order slip ----------
// Earlier prices of this product: Zoho history and the quotes made in the Hub (this request left out), to this party and to others
function earlierOf(d, r, l) {
  const zohoIds = [r.contact_id, ...(d.contacts || []).filter((c) => r.party_id && c.party_id === r.party_id).map((c) => c.zoho_id)].filter(Boolean);
  const z = earlierPrices(d.history || [], l.product_name, zohoIds, l.pack_size);
  const key = String(l.product_name || "").trim().toLowerCase();
  const priceOf = Object.fromEntries((d.prices?.rows || []).map((p) => [p.line_id, p.price]));
  const reqOf = Object.fromEntries((d.requests?.rows || []).map((q) => [q.id, q]));
  const hub = (d.lines?.rows || []).filter((x) => x.id !== l.id && x.request_id !== r.id && String(x.product_name || "").trim().toLowerCase() === key && (!packKey(l.pack_size) || !packKey(x.pack_size) || packKey(x.pack_size) === packKey(l.pack_size)) && num(priceOf[x.id]) > 0 && ["approved", "sent", "accepted"].includes(reqOf[x.request_id]?.status))
    .map((x) => { const q = reqOf[x.request_id]; return { no: q.quote_no, date: String(q.approved_at || q.created_at || "").slice(0, 10), price: num(priceOf[x.id]), qty: num(x.qty), mine: !!r.party_id && q.party_id === r.party_id }; });
  const keep = (a) => ({ no: a.no, date: a.date, price: a.price, qty: a.qty });
  const mine = [...z.mine.map(keep), ...hub.filter((x) => x.mine).map(keep)].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 4);
  const mineNos = new Set(mine.map((x) => x.no));
  const all = [...z.all.map(keep), ...hub.map(keep)].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return { mine, others: all.filter((x) => !mineNos.has(x.no)).slice(0, 6), n: all.length, low: all.length ? Math.min(...all.map((x) => x.price)) : null, high: all.length ? Math.max(...all.map((x) => x.price)) : null };
}

// BOM cost build-up and earlier prices, shown to the approver before approving and kept with the approval
export function CostBox({ cost, earlier, rate, src, kept, revisedFrom }) {
  const cell = { padding: "3px 8px", borderBottom: "1px solid #e2e8f0" }; const r = { ...cell, textAlign: "right" };
  const p = cost?.parts; const pkg = cost?.packing; const hasFull = !!pkg && (pkg.items?.length > 0 || pkg.box > 0);
  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: 12, marginTop: 8 }}>
    <div>
      <b>BOM cost (per piece)</b>
      {!p ? <div className="small-muted">{kept ? "Not saved with this approval (it was approved before the cost table was kept)." : "No BOM cost found for this formula."}</div> : <table style={{ borderCollapse: "collapse", width: "100%", marginTop: 3 }}><tbody>
        <tr><td style={cell}>Raw material</td><td style={r}>₹{money(p.rm)}</td></tr>
        <tr><td style={cell}>Processing</td><td style={r}>₹{money(p.processing)}</td></tr>
        <tr><td style={cell}>Wastage ({p.wastePct}% on material)</td><td style={r}>₹{money(p.waste)}</td></tr>
        <tr style={{ fontWeight: 700 }}><td style={cell}>Making cost</td><td style={r}>₹{money(cost.nowMaking)}</td></tr>
        {cost.packing?.items?.map((x) => <tr key={x.id}><td style={cell}>{x.name}{x.qty !== 1 ? ` × ${x.qty}` : ""} <small className="small-muted">{x.rate > 0 ? (x.src === "purchase" ? `packing, Purchase rate${x.date ? " of " + dmy(x.date) : ""}` : "packing, BOM rate") : "no rate"}</small></td><td style={r}>₹{money(x.value)}</td></tr>)}
        {hasFull && <>
          {cost.packing.extraWaste > 0.005 && <tr><td style={cell}>Wastage on packing ({p.wastePct}%)</td><td style={r}>₹{money(cost.packing.extraWaste)}</td></tr>}
          {cost.packing.box > 0 && <tr><td style={cell}>Box items (shrink, corrugated box)</td><td style={r}>₹{money(cost.packing.box)}</td></tr>}
          <tr style={{ fontWeight: 700 }}><td style={cell}>{cost.packing.bomFull != null && Math.abs(cost.packing.bomFull - cost.packing.full) > 0.005 ? "Full cost (packing at Purchase rates)" : "Full BOM cost (same as the BOM app)"}</td><td style={r}>₹{money(cost.packing.full)}</td></tr>
          {cost.packing.bomFull != null && Math.abs(cost.packing.bomFull - cost.packing.full) > 0.005 && <tr><td style={cell}>Same items at the BOM app's own rates (= the BOM app total)</td><td style={r}>₹{money(cost.packing.bomFull)}</td></tr>}</>}
        {cost.packingThen > 0 && <tr><td style={cell}>Packing at the last quote</td><td style={r}>₹{money(cost.packingThen)}</td></tr>}
        {cost.miscThen > 0 && <tr><td style={cell}>Other charges at the last quote</td><td style={r}>₹{money(cost.miscThen)}</td></tr>}
        <tr><td style={cell}>{src?.origin === "bom" ? "BOM sell price" : "Rate being approved"}</td><td style={{ ...r, fontWeight: 700 }}>₹{money(rate)}</td></tr>
        {revisedFrom != null && <tr><td style={cell}>Revised from</td><td style={r}>₹{money(revisedFrom)}</td></tr>}
        <tr><td style={cell}>{hasFull ? "Margin over full BOM cost" : "Margin over making cost"}</td><td style={r}>{hasFull ? (cost.packing.full > 0 ? `${Math.round((num(rate) / cost.packing.full - 1) * 1000) / 10}%` : "—") : cost.nowMaking > 0 ? `${Math.round(((num(rate) - num(cost.extra)) / cost.nowMaking - 1) * 1000) / 10}%` : "—"}</td></tr></tbody></table>}
      {p && cost.bomOnly && (cost.packing?.items?.length ? <div className="small-muted" style={{ fontSize: 12 }}>Packing is the BOM formula's packing at BOM rates (no earlier quote has a saved cost build-up).{cost.packing.missing?.length ? ` No rate for: ${cost.packing.missing.join(", ")}.` : ""}</div> : <div className="small-muted" style={{ fontSize: 12 }}>Packing is not included here: the BOM formula lists no packing and no earlier quote has a saved cost build-up.{cost.packing?.box > 0 ? " The BOM's box cost is included." : ""}</div>)}
    </div>
    <div>
      <b>Earlier prices of this product</b>
      {kept && !earlier ? <div className="small-muted" style={{ marginTop: 3 }}>Not saved with this approval.</div> : !earlier?.n ? <div className="small-muted" style={{ marginTop: 3 }}>No earlier quote found, in Zoho or in the Hub. This is the first quote for this product.</div> : <div style={{ marginTop: 3 }}>
        <div><u>To this party</u>: {earlier.mine.length ? earlier.mine.map((x) => `₹${money(x.price)} (${dmy(x.date)})`).join(", ") : "none"}</div>
        <div><u>To others</u>: {earlier.others.length ? earlier.others.map((x) => `₹${money(x.price)}${x.qty ? ` ×${x.qty.toLocaleString("en-IN")}` : ""} (${dmy(x.date)})`).join(", ") : "none"}</div>
        <div className="small-muted">{earlier.n} earlier quote{earlier.n === 1 ? "" : "s"} · lowest ₹{money(earlier.low)} · highest ₹{money(earlier.high)}</div></div>}
    </div>
  </div>;
}

// For an approved repeat quote: the owner check as it was when it was approved
export function RepeatKept({ d, r }) {
  const ev = d.events.rows.filter((e) => e.request_id === r.id && e.kind === "repeat_approved").slice(-1)[0];
  const lines = ev?.detail?.checks?.lines || [];
  if (!lines.length) return null;
  return <details open style={{ border: "1px solid #99f6e4", borderRadius: 8, padding: "6px 10px", margin: "8px 0", background: "#f0fdfa" }}>
    <summary><b>Owner check kept with the approval</b> <span className="small-muted">· {ev.by_name} · {dmy(ev.at)}</span></summary>
    {ev.detail.revise_reason && <div style={{ fontSize: 13 }}><b>Rate revised:</b> {ev.detail.revise_reason}</div>}
    {ev.detail.remarks && <div style={{ fontSize: 13 }}><b>Remarks:</b> {ev.detail.remarks}</div>}
    {(ev.detail.checks.warnings || []).map((w, i) => <div key={i} style={{ color: "#b45309", fontSize: 13 }}>⚠ {w}</div>)}
    {lines.map((x, i) => <div key={i} style={{ marginTop: 6 }}>{x.product || `Line ${x.line}`}{x.formula ? <span className="small-muted"> · formula {x.formula}</span> : ""}<CostBox kept cost={x.cost} earlier={x.earlier} rate={x.rate} revisedFrom={x.revisedFrom} src={{ origin: x.from === "BOM sell price" ? "bom" : "quote" }} /></div>)}
  </details>;
}

// Other products under the same approval number, with their BOM sell price, so the rate can be compared on the same card
export function SiblingPrices({ d, approval, list, formula, rate, pick }) {
  if (!approval) return null;
  if (list == null) return <div className="small-muted" style={{ marginTop: 6 }}>Loading the other products of approval {approval}…</div>;
  const cell = { padding: "3px 8px", borderBottom: "1px solid #e2e8f0" }, r = { ...cell, textAlign: "right" };
  // packing of each formula (what the BOM lists, at BOM / Purchase rates, per piece): same or different, and its cost
  const cat = d.catalog || { formulas: [], packing: [] }, pb = Object.fromEntries((cat.packing || []).map((x) => [x.id, x]));
  const packOf = (code) => {
    const fm = cat.formulas.find((x) => x.code === code), row = d.costs.find((c) => c.code === code); if (!fm || !row) return null;
    const pcs = Number(fm.pcs) || 1, plist = (fm.pack || []).map((q) => ({ id: q.id, name: pb[q.id]?.name || q.id, category: pb[q.id]?.category || "", qty_pc: Math.round((q.qty / pcs) * 10000) / 10000 }));
    const pk = plist.length ? lineCost(row, plist, d.rates, true, d.purchase, 0) : null;
    return { sig: plist.map((q) => `${q.id}:${q.qty_pc}`).sort().join("|"), names: plist.map((q) => q.name).join(", "), n: plist.length, cost: pk ? pk.parts.unprinted + pk.parts.printed + pk.parts.box : 0 };
  };
  const mine = packOf(formula);
  const others = list.filter((x) => x.code !== formula && num(x.sell_price) > 0);
  const prices = others.map((x) => num(x.sell_price));
  return <div style={{ marginTop: 8 }}>
    <b>Other products under approval {approval}</b> <span className="small-muted">· BOM sell price, for comparison</span>
    {!list.length ? <div className="small-muted">No other BOM formula carries this approval number.</div> : <table style={{ borderCollapse: "collapse", width: "100%", marginTop: 3 }}>
      <thead><tr style={{ background: "#f1f5f9", textAlign: "left" }}><th style={cell}>Product</th><th style={cell}>Brand</th><th style={cell}>Pack</th><th style={r}>BOM sell price</th><th style={r}>vs this rate</th><th style={cell}>Packing</th><th style={cell}>Last quoted in the Hub</th>{pick && <th style={cell}></th>}</tr></thead>
      <tbody>{list.map((x) => { const me = x.code === formula, pk = packOf(x.code), dd = num(x.sell_price) > 0 && num(rate) > 0 ? Math.round((num(x.sell_price) / num(rate) - 1) * 1000) / 10 : null;
        return <tr key={x.code} style={me ? { background: "#ecfdf5", fontWeight: 700 } : undefined}>
          <td style={cell}>{x.name}{me ? " ← this line" : ""}</td><td style={cell}>{x.brand || "—"}</td><td style={cell}>{x.pack ? `${x.pack} ml` : "—"}</td>
          <td style={r}>{num(x.sell_price) > 0 ? `₹${money(x.sell_price)}` : "no price"}</td>
          <td style={r}>{me || dd == null ? "—" : `${dd > 0 ? "+" : ""}${dd}%`}</td>
          <td style={cell} title={pk?.names || ""}>{me ? (pk ? (pk.n ? `₹${money(pk.cost)}` : "none listed") : "—") : !pk || !mine ? "no packing data" : pk.sig === mine.sig ? <b style={{ color: "#0f766e" }}>Same packing</b> : <span style={{ color: "#b45309" }}><b>Different</b> · ₹{money(pk.cost)} ({pk.cost - mine.cost >= 0 ? "+" : "−"}₹{money(Math.abs(pk.cost - mine.cost))}) <span className="small-muted">so the rate without packing is ₹{money(num(x.sell_price) - pk.cost)} against ₹{money(num(rate) - mine.cost)}</span></span>}</td>
          <td style={cell}>{x.last ? `₹${money(x.last.price)} · ${x.last.party} · ${dmy(x.last.date)}` : "—"}</td>{pick && <td style={cell}>{x.code === formula ? (num(x.sell_price) > 0 ? <button type="button" className="btn-primary sm" disabled={pick.busy} onClick={() => pick.use(x.code)} title="The BOM now has a sell price for this linked formula">Use this rate</button> : <span className="small-muted">linked</span>) : parseFloat(pick.pack) > 0 && parseFloat(pick.pack) === Number(x.pack) ? (num(x.sell_price) > 0 ? <button type="button" className="btn-primary sm" disabled={pick.busy} onClick={() => pick.use(x.code)} title="Use this formula's BOM sell price for this line">Use this rate</button> : <button type="button" className="btn-ghost sm" disabled={pick.busy} onClick={() => pick.use(x.code)} title="The BOM has no sell price for it yet: link it so its cost shows, then type the price by hand">Link (cost only)</button>) : <span className="small-muted" title="Pack size differs">—</span>}</td>}</tr>; })}</tbody></table>}
    {others.length > 0 && <div className="small-muted" style={{ fontSize: 12 }}>Packing is the BOM formula's packing at BOM / Purchase rates, per piece (hover for the items). Other products: lowest ₹{money(Math.min(...prices))}, highest ₹{money(Math.max(...prices))}{num(rate) > 0 ? ` · this rate ₹${money(rate)}` : ""}.</div>}
  </div>;
}

export function RepeatCard({ d, r, lines, busy, setBusy, valid }) {
  const [ask, dialog] = useConfirm(); const [looks, setLooks] = useState({}); const [note, setNote] = useState("");
  const [rv, setRv] = useState({}); const [why, setWhy] = useState(""); const [rem, setRem] = useState(""); const [onQuote, setOnQuote] = useState(false);
  const eff = (l) => { const v = rv[l.id]; return v !== undefined && String(v).trim() !== "" ? Number(v) : num(l.proposed_price); };
  const changed = (l) => { const v = rv[l.id]; return v !== undefined && String(v).trim() !== "" && Math.abs(Number(v) - num(l.proposed_price)) > 0.0049; };
  useEffect(() => { let live = true; (async () => { const m = {}; for (const l of lines) { const x = await supabase.rpc("zq_repeat_lookup", { p_party: r.party_id, p_product: l.product_name, p_approval: l.approval_no, p_label: slipStock(l.slip?.label) != null ? null : (l.slip?.label || null), p_pack: l.pack_size || null }); m[l.id] = x.data || null; } if (live) setLooks(m); })(); return () => { live = false; }; }, [r.id]); // eslint-disable-line
  const [sibs, setSibs] = useState({});
  const autoChecked = useRef(false);
  useEffect(() => { if (autoChecked.current || r.status !== "requested" || !lines.some((l) => l.proposed_price == null)) return; autoChecked.current = true; supabase.rpc("zq_recheck_bom", { p_request: r.id }).then(({ data, error }) => { if (!error && data > 0) { toast(`BOM formula found automatically for ${data} line(s)`); d.reloadAll(); } }); }, [r.id]); // eslint-disable-line
  useEffect(() => { const nos = [...new Set(lines.map((l) => (l.approval_no || "").trim()).filter(Boolean))]; if (!nos.length) return; let live = true; (async () => { const m = {}; for (const no of nos) { const x = await supabase.rpc("zq_approval_siblings", { p_approval: no }); m[no] = x.data || []; } if (live) setSibs(m); })(); return () => { live = false; }; }, [lines]);
  const [orderNow, setOrderNow] = useState({});
  useEffect(() => { const ids = lines.map((l) => l.slip?.order?.id).filter(Boolean); if (!ids.length) return; let live = true; supabase.rpc("zq_orders_price", { p_ids: ids }).then(({ data }) => { if (live) setOrderNow(Object.fromEntries((data || []).map((x) => [x.id, x]))); }); return () => { live = false; }; }, [lines]);
  const cat = d.catalog || { approvals: [], formulas: [], packing: [] };
  const rows = useMemo(() => lines.map((l) => {
    const s = l.slip || {}, src = l.source || {}, lk = looks[l.id], warn = [], ok = [];
    const ap = cat.approvals.find((a) => a.no === l.approval_no);
    const formula = l.formula_code || ap?.formula || null;
    if (!l.approval_no) warn.push("No approval number on the request."); else if (!ap && !lk?.approval?.found) warn.push(`Approval ${l.approval_no} is not in the approvals master.`); else { ok.push(`Approval ${l.approval_no} found`); if (lk?.approval && lk.approval.active === false) warn.push("This approval is marked inactive."); }
    if (!formula) warn.push("No formula linked: the BOM cost cannot be checked.");
    const age = src.origin === "bom" ? null : days(src.date); if (age != null && age > 90) warn.push(`The rate is ${age} days old (${src.quote_no}).`);
    if (l.proposed_price != null && num(s.slip_rate) > 0 && Math.abs(num(s.slip_rate) - num(l.proposed_price)) > 0.005) warn.push(`Slip rate ₹${money(s.slip_rate)} differs from the approved rate ₹${money(l.proposed_price)}.`);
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
        cost = { thenMaking, nowMaking, extra, mThen, mNow, move, code: bld.formula || formula, parts: { rm: lc.parts.rm, processing: lc.parts.processing, wastePct: lc.wastePct, waste: (lc.wastePct / 100) * lc.parts.rm }, packingThen: num(bld.packing_total), miscThen: num(bld.misc_total) };
        if (move != null && Math.abs(move) > 5) warn.push(`Raw material and processing cost moved ${move > 0 ? "+" : ""}${move}% since the last quote.`);
        if (mNow != null && mNow < mThen - 0.05) warn.push(`Margin at this rate is ${mNow}% now against ${mThen}% then.`); }
    } else if (formula) {
      const row = d.costs.find((c) => c.code === formula), lc = row ? lineCost(row, [], d.rates, false, d.purchase, 0) : null;
      if (lc) { const nowMaking = lc.parts.rm + lc.parts.processing + (lc.wastePct / 100) * lc.parts.rm;
        // packing from the BOM formula (bottle, cap, carton...) at BOM / Purchase rates
        const cat = d.catalog || { formulas: [], packing: [] }, fm = cat.formulas.find((x) => x.code === formula), pcs = Number(fm?.pcs) || 1, pb = Object.fromEntries((cat.packing || []).map((x) => [x.id, x]));
        const plist = (fm?.pack || []).map((q) => ({ id: q.id, name: pb[q.id]?.name || q.id, category: pb[q.id]?.category || "", qty_pc: Math.round((q.qty / pcs) * 10000) / 10000 }));
        const pk = lineCost(row, plist, d.rates, true, d.purchase, 0), pkb = lineCost(row, plist, d.rates, true, null, 0);
        const packing = pk ? { items: pk.items, total: pk.parts.unprinted + pk.parts.printed, missing: pk.missing, extraWaste: Math.max(0, pk.parts.waste - (lc.wastePct / 100) * lc.parts.rm), box: pk.parts.box, full: pk.parts.rm + pk.parts.unprinted + pk.parts.printed + pk.parts.processing + pk.parts.waste + pk.parts.box, bomFull: pkb.parts.rm + pkb.parts.unprinted + pkb.parts.printed + pkb.parts.processing + pkb.parts.waste + pkb.parts.box } : null;
        cost = { bomOnly: true, packing, nowMaking, mNow: nowMaking > 0 ? Math.round(((num(l.proposed_price) - nowMaking) / nowMaking) * 1000) / 10 : null, parts: { rm: lc.parts.rm, processing: lc.parts.processing, wastePct: lc.wastePct, waste: (lc.wastePct / 100) * lc.parts.rm } }; }
      else if (src.origin !== "bom") warn.push("No cost build-up saved with the last quote: the cost cannot be compared.");
    }
    const earlier = earlierOf(d, r, l);
    return { l, s, src, ap, formula, usual, packDiff, packSizeDiff, labelNote, cost, earlier, warn, ok };
  }), [lines, looks, d.lineCosts.rows, d.costs, d.history, d.requests.rows, d.prices.rows]); // eslint-disable-line
  const allWarn = rows.flatMap((x) => x.warn.map((w) => `Line ${x.l.line_no}: ${w}`));
  const approve = async () => {
    for (const x of rows) { const v = rv[x.l.id]; if (v !== undefined && String(v).trim() !== "" && !(Number(v) > 0)) return toast(`Line ${x.l.line_no}: the revised rate must be a number above zero.`, "err"); }
    for (const x of rows) { if (x.l.proposed_price == null && !(Number(rv[x.l.id]) > 0)) return toast(`Line ${x.l.line_no}: no BOM rate yet. Type the price by hand, or create the BOM and press “Check BOM again”.`, "err"); }
    const anyChanged = rows.some((x) => changed(x.l)); if (anyChanged && why.trim().length < 3) return toast("Please write the reason for the revised rate.", "err");
    if (allWarn.length && note.trim().length < 3) return toast("There are warnings. Please type a short reason for approving anyway.", "err");
    if (!(await ask({ title: "Approve at the last rate?", body: `${r.customer_name}: ${rows.length} product(s) at ${anyChanged ? "a revised rate" : "the earlier approved rate"}${allWarn.length ? `, with ${allWarn.length} warning(s)` : ""}. The quote gets its number now.`, okText: "Approve" }))) return;
    setBusy(true); const res = await rpc("zq_approve_repeat", { p_request: r.id, p_valid_days: Number(valid) || 15, p_note: note.trim() || null, p_rates: Object.fromEntries(rows.filter((x) => changed(x.l)).map((x) => [x.l.id, Number(rv[x.l.id])])), p_rate_reason: anyChanged ? why.trim() : null, p_remarks: rem.trim() && !onQuote ? rem.trim() : null, p_quote_note: rem.trim() && onQuote ? rem.trim() : null, p_checks: { warnings: allWarn, lines: rows.map((x) => ({ line: x.l.line_no, approval: x.l.approval_no, formula: x.formula, rate: eff(x.l), revisedFrom: changed(x.l) ? num(x.l.proposed_price) : null, from: x.src.quote_no, product: x.l.product_name, cost: x.cost, earlier: x.earlier })) } }); setBusy(false);
    if (res.data) { toast(`Approved as ${res.data}`); d.reloadAll(); }
  };
  const noRate = lines.filter((l) => l.proposed_price == null).length;
  const recheck = async () => { setBusy(true); const res = await rpc("zq_recheck_bom", { p_request: r.id }); setBusy(false); if (res.error) return; toast(res.data > 0 ? `BOM formula found for ${res.data} line(s). If it has no sell price, type the price by hand.` : "Still no BOM rate: the BOM is not ready for this product yet."); if (res.data > 0) d.reloadAll(); };
  const giveBack = async () => { const why = window.prompt("Why is this request being returned?"); if (!why || !why.trim()) return; setBusy(true); const res = await rpc("zq_return_repeat", { p_request: r.id, p_reason: why.trim() }); setBusy(false); if (!res.error) { toast("Returned"); d.reloadAll(); } };
  const cell = { border: "1px solid #94a3b8", padding: "6px 8px", verticalAlign: "top", fontSize: 13 };
  return <div style={{ border: "2px solid #0f766e", borderRadius: 10, padding: 10, margin: "8px 0" }}>
    {dialog}
    <b>🔁 Repeat quote: existing party, existing rate</b> <span className="small-muted">· asked by {r.created_by_name} on {dmy(r.created_at)}</span>
    {rows.map(({ l, s, src, ap, formula, usual, packDiff, packSizeDiff, labelNote, cost, earlier, warn, ok }) => <div key={l.id} style={{ marginTop: 10 }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}><tbody>
        <tr style={{ background: "#f1f5f9", fontWeight: 600 }}><td style={cell}>Party</td><td style={cell}>Product</td><td style={cell}>Composition / comparative</td><td style={cell}>Pack size</td><td style={cell}>Order qty</td><td style={cell}>Rate</td><td style={cell}>Approval</td></tr>
        <tr><td style={cell}>{r.customer_name}{r.city ? `, ${r.city}` : ""}</td><td style={cell}>{l.product_name}</td><td style={cell}>{s.composition || l.description || "—"}</td>
          <td style={{ ...cell, background: packSizeDiff ? "#fef3c7" : undefined }}>{l.pack_size || "—"}</td><td style={cell}>{Number(l.qty).toLocaleString("en-IN")}</td>
          <td style={{ ...cell, fontWeight: 700 }}>{l.proposed_price == null ? <span style={{ color: "#b45309" }}>No rate yet</span> : <>₹{money(l.proposed_price)}</>}<div style={{ fontWeight: 400, marginTop: 4 }}><label className="small-muted">{l.proposed_price == null ? "Price by hand ₹" : "Revised rate ₹"}<input className="inp" autoComplete="off" inputMode="decimal" style={{ width: 90, marginLeft: 4 }} placeholder={l.proposed_price == null ? "required" : "optional"} value={rv[l.id] ?? ""} onChange={(e) => setRv((x) => ({ ...x, [l.id]: e.target.value }))} /></label></div><div className="small-muted" style={{ fontWeight: 400 }}>{src.origin === "owner_decides" ? "No BOM rate: owner decides" : src.origin === "bom_needed" ? "Owner to create the BOM first" : src.origin === "manual" ? (src.priced_by_hand ? "Priced by hand" : "Owner to price by hand") : src.origin === "bom" ? `BOM sell price · ${src.formula_name || formula}` : `${src.quote_no} · ${dmy(src.date)}`}{src.origin === "zoho" ? " (Zoho)" : ""}</div>{l.proposed_price == null && src.linked_formula && <div className="small-muted" style={{ fontWeight: 400 }}>BOM formula {src.linked_formula} is linked ({src.linked_formula_name}): its cost is in the check below, but the BOM has no sell price.</div>}{l.proposed_price == null && <div className="small-muted" style={{ fontWeight: 400, color: "#b45309" }}>Your call: type a price by hand, or create the BOM in the BOM app and press “Check BOM again”.{src.note ? ` Preparer: ${src.note}` : ""}</div>}</td>
          <td style={cell}>{l.approval_no || "—"}{ap && <div className="small-muted">{ap.cosmetic}{ap.products ? ` · ${ap.products}` : ""}</div>}</td></tr>
        <tr style={{ background: "#f1f5f9", fontWeight: 600 }}><td style={cell} colSpan={2}>Bottle / tube</td><td style={cell} colSpan={2}>Label / PM status</td><td style={cell} colSpan={3}>Special instructions</td></tr>
        <tr><td style={{ ...cell, background: packDiff ? "#fef3c7" : undefined }} colSpan={2}>On the slip: {s.bottle || "—"}<div className="small-muted">Usual for this party and approval: {usual || "not on file"}</div></td>
          <td style={{ ...cell, background: labelNote?.bad ? "#fee2e2" : undefined }} colSpan={2}>{s.label || "—"}{labelNote && <div className="small-muted">{labelNote.t}</div>}</td><td style={cell} colSpan={3}>{s.instruction || "—"}</td></tr>
      </tbody></table>
      <div style={{ fontSize: 12.5, margin: "6px 0", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: "6px 10px" }}>
        <b>Owner check</b> · formula {formula || "—"} · {ok.join(" · ") || "no confirmations"}
        {cost?.bomOnly ? <div>Rate is the BOM sell price. Raw material + processing + wastage today: <b>₹{money(cost.nowMaking)}</b> {cost.packing?.items?.length ? <>; full BOM cost with packing, wastage on it and box items: <b>₹{money(cost.packing.full)}</b>; margin over that: <b>{cost.packing.full > 0 ? Math.round((num(eff(l)) / cost.packing.full - 1) * 1000) / 10 : "—"}%</b>.</> : <> (packing not included); margin over that: <b>{cost.mNow}%</b>.</>}</div> : cost ? <div>Raw material + processing + wastage: <b>₹{money(cost.nowMaking)}</b> today against ₹{money(cost.thenMaking)} at the last quote ({cost.move > 0 ? "+" : ""}{cost.move}%). Packing and misc as then: ₹{money(cost.extra)}. Margin at this rate: <b>{cost.mNow}%</b> now, {cost.mThen}% then.</div> : <div className="small-muted">Cost comparison not available.</div>}
        <CostBox cost={cost} earlier={earlier} rate={eff(l)} revisedFrom={changed(l) ? num(l.proposed_price) : null} src={src} />
        <SiblingPrices pick={l.proposed_price == null ? { pack: l.pack_size, busy, use: async (code) => { setBusy(true); const res = await rpc("zq_use_bom_formula", { p_line: l.id, p_code: code }); setBusy(false); if (res.error) return; toast(Number(res.data) > 0 ? `BOM rate ₹${money(res.data)} used for this line` : "Formula linked for its cost. The BOM has no sell price yet: type the price by hand."); d.reloadAll(); } } : null} d={d} approval={(l.approval_no || "").trim()} list={l.approval_no ? sibs[(l.approval_no || "").trim()] : undefined} formula={formula} rate={eff(l)} />
        {s.order && (() => { const op = num(s.order.price), now = orderNow[s.order.id], bom = num(l.proposed_price), diff = bom > 0 ? Math.round(((op - bom) / bom) * 1000) / 10 : null;
          return <div style={{ marginTop: 4 }}><b>Party order rate</b> ₹{money(op)} <span className="small-muted">(Third-Party order of {s.order.date ? dmy(s.order.date) : "—"}, {s.order.brand}{s.order.qty ? `, ${Number(s.order.qty).toLocaleString("en-IN")} pcs` : ""})</span> · BOM rate ₹{money(bom)}{diff != null && <b style={{ color: Math.abs(diff) > 0.05 ? "#b45309" : "#0f766e" }}> · {diff > 0 ? "+" : ""}{diff}%</b>}
            {now && (now.deleted ? <div style={{ color: "#b45309", fontWeight: 600 }}>⚠ That order has since been removed.</div> : num(now.price) > 0 && Math.abs(num(now.price) - op) > 0.005 ? <div style={{ color: "#b45309", fontWeight: 600 }}>⚠ The price on the order was changed after this request: now ₹{money(now.price)}.</div> : null)}</div>; })()}
        {warn.map((w, i) => <div key={i} style={{ color: "#b45309", fontWeight: 600 }}>⚠ {w}</div>)}
      </div>
    </div>)}
    {r.remarks && <p style={{ fontSize: 13 }}><b>Remarks:</b> {r.remarks}</p>}
    {rows.some((x) => changed(x.l)) && <Field label="Reason for the revised rate (kept in the record)"><input className="inp" autoComplete="off" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="for example: raw material cost has gone up" /></Field>}
    <Field label="Remarks (optional)"><textarea className="inp" rows={2} value={rem} onChange={(e) => setRem(e.target.value)} placeholder="Added to the quote's remarks under your name" /></Field>
    {rem.trim() && <label style={{ fontSize: 13, display: "block", marginBottom: 6 }}><input type="checkbox" checked={onQuote} onChange={(e) => setOnQuote(e.target.checked)} /> Also show this on the printed quote (as the note) instead of keeping it internal</label>}
    {allWarn.length > 0 && <Field label="Why approve despite the warnings? (kept in the record)"><input className="inp" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><button className="btn-primary" disabled={busy || r.created_by === d.me.id} onClick={approve}>Approve at this rate</button>{noRate > 0 && <button className="btn-ghost" disabled={busy} onClick={recheck} title="After the BOM is created in the BOM app">Check BOM again ({noRate} line{noRate === 1 ? "" : "s"} without a rate)</button>}<button className="btn-ghost" disabled={busy} onClick={giveBack}>Return with a reason</button></div>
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

// BOM-side to-do list: formulas that cannot be quoted yet, and brands that have no party.
export function BomGaps() {
  const [r, setR] = useState(null); const [q, setQ] = useState(""); const [tab, setTab] = useState("formulas");
  useEffect(() => { supabase.rpc("zq_bom_gaps2").then(({ data, error }) => { if (error) toast(error.message, "err"); setR(data || { formulas: [], brands: [] }); }); }, []);
  if (!r) return <div className="loading">Checking the BOM…</div>;
  const list = r.formulas.filter((x) => !q || `${x.name} ${x.brand || ""} ${x.approval_no || ""} ${x.why}`.toLowerCase().includes(q.toLowerCase()));
  const csv = () => {
    const esc = (v) => { let t = String(v ?? ""); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
    const body = [["Code", "Formula", "Brand owner", "Approval", "To fix in the BOM"], ...list.map((x) => [x.code, x.name, x.brand, x.approval_no, x.why])].map((x) => x.map(esc).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + body], { type: "text/csv" })); a.download = "bom-to-fix.csv"; a.click();
  };
  return <>
    <p className="small-muted">The BOM is the first source for repeat quotes. A formula can be quoted when it has a brand owner linked to a party, is approved, and has an approval number, a pack size and a sell price. This list drops items off as soon as the BOM is fixed.</p>
    <div className="nx-chips"><button className={tab === "formulas" ? "on" : ""} onClick={() => setTab("formulas")}>Formulas to fix <em>{r.formulas.length}</em></button><button className={tab === "brands" ? "on" : ""} onClick={() => setTab("brands")}>Brands with no party <em>{r.brands.length}</em></button></div>
    {tab === "formulas" ? <>
      <div style={{ display: "flex", gap: 8, margin: "8px 0", alignItems: "center", flexWrap: "wrap" }}><input className="inp" style={{ maxWidth: 320 }} autoComplete="off" placeholder="Search formula, brand or approval" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn-ghost" onClick={csv}>Download for Excel</button><span className="small-muted">{list.length} of {r.formulas.length}</span></div>
      {!list.length ? <Empty>Nothing to show.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Formula</th><th>Brand owner</th><th>Approval</th><th>To fix in the BOM</th></tr></thead><tbody>
        {list.slice(0, 400).map((x) => <tr key={x.code}><td>{x.name}<div className="small-muted">{x.code}</div></td><td>{x.brand || "—"}</td><td>{x.approval_no || "—"}</td><td><b style={{ color: "#d97706" }}>{x.why}</b></td></tr>)}
      </tbody></table>{list.length > 400 && <div className="small-muted">Showing the first 400. Use search or download for Excel.</div>}</div>}
    </> : (!r.brands.length ? <Empty>Every BOM brand is linked to a party.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Brand owner in the BOM</th><th>Formulas</th></tr></thead><tbody>{r.brands.map((b) => <tr key={b.brand}><td>{b.brand}</td><td>{b.formulas}</td></tr>)}</tbody></table><div className="small-muted">An owner links these under “Link BOM brands to parties”.</div></div>)}
  </>;
}

// One-time review: which party each BOM brand owner belongs to. Names are matched automatically; an approver confirms. A brand may serve several parties.
export function BrandLinks({ d }) {
  const [rows, setRows] = useState(null); const [pq, setPq] = useState({}); const [parties, setParties] = useState([]); const [f, setF] = useState("todo"); const [q, setQ] = useState(""); const [chg, setChg] = useState([]); const [busy, setBusy] = useState(false);
  const load = async () => { const { data, error } = await supabase.rpc("zq_brand_review"); if (error) toast(error.message, "err"); setRows(data || []); const c = await supabase.rpc("zq_party_changes_list"); setChg(c.data || []); };
  useEffect(() => { load(); supabase.rpc("zq_parties").then(({ data }) => setParties((data || []).filter((p) => p.is_active))); }, []);
  if (!rows) return <div className="loading">Matching BOM brands to parties…</div>;
  const ok = d.isApprover;
  const act = async (name, args) => { setBusy(true); const r = await rpc(name, args); setBusy(false); if (!r.error) load(); return r; };
  const state = (r) => r.linked.length ? "linked" : r.skipped ? "skipped" : "todo";
  const cnt = { todo: 0, linked: 0, skipped: 0 }; rows.forEach((r) => { cnt[state(r)]++; });
  const list = rows.filter((r) => (f === "all" || state(r) === f) && (!q || r.brand.toLowerCase().includes(q.toLowerCase()) || r.linked.some((p) => p.name.toLowerCase().includes(q.toLowerCase()))));
  const nExact = rows.filter((r) => !r.linked.length && !r.skipped && r.suggest.some((s) => s.how === "exact")).length;
  return <>
    <p className="small-muted">Each brand owner in the BOM must be linked to the party it supplies, once. Linked brands show their products when the party is chosen on a Repeat quote. A brand can be linked to more than one party. {ok ? "" : "Only an owner can link."}</p>
    <div className="nx-chips">{[["todo", "To review"], ["linked", "Linked"], ["skipped", "Not a party"], ["all", "All"]].map(([k, t]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{t} <em>{k === "all" ? rows.length : cnt[k]}</em></button>)}</div>
    <div style={{ display: "flex", gap: 8, margin: "8px 0", alignItems: "center", flexWrap: "wrap" }}><input className="inp" style={{ maxWidth: 300 }} autoComplete="off" placeholder="Search brand or party" value={q} onChange={(e) => setQ(e.target.value)} />
      {ok && nExact > 0 && <button className="btn-primary" disabled={busy} onClick={async () => { const r = await act("zq_brand_confirm_exact", {}); if (r.data != null) toast(`${r.data} brand(s) linked`); }}>Confirm the {nExact} exact name matches</button>}</div>
    <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Brand owner in the BOM</th><th>Linked to</th><th>{ok ? "Suggested / choose" : ""}</th></tr></thead><tbody>
      {list.map((r) => { const typed = (pq[r.brand] || "").trim().toLowerCase(); const hits = typed.length >= 2 ? parties.filter((p) => p.name.toLowerCase().includes(typed)).slice(0, 6) : [];
        return <tr key={r.brand}><td>{r.brand}<div className="small-muted">{r.formulas} formula{r.formulas === 1 ? "" : "s"}</div></td>
          <td>{r.linked.map((p) => <div key={p.id}><b>{p.name}</b> {ok && <button className="btn-ghost sm" disabled={busy} onClick={() => act("zq_brand_link", { p_brand: r.brand, p_party: p.id, p_on: false })}>Remove</button>}</div>)}{r.skipped && <span className="small-muted">Not a party (skipped)</span>}{!r.linked.length && !r.skipped && <span className="small-muted">—</span>}</td>
          <td>{ok && <>
            {r.suggest.filter((s) => !r.linked.some((p) => p.id === s.id)).map((s) => <div key={s.id}><button className="btn-ghost sm" disabled={busy} onClick={() => act("zq_brand_link", { p_brand: r.brand, p_party: s.id, p_on: true })}>Link</button> {s.name} <span className="small-muted">({s.how === "exact" ? "same name" : s.how === "close" ? "close name" : "similar, check"})</span></div>)}
            <input className="inp" style={{ maxWidth: 240, marginTop: 4 }} autoComplete="off" placeholder="Or search another party" value={pq[r.brand] || ""} onChange={(e) => setPq({ ...pq, [r.brand]: e.target.value })} />
            {hits.map((p) => <div key={p.id} className="small-muted" style={{ cursor: "pointer", padding: "2px 0" }} onClick={() => { act("zq_brand_link", { p_brand: r.brand, p_party: p.id, p_on: true }); setPq({ ...pq, [r.brand]: "" }); }}>＋ {p.name}</div>)}
            {!r.linked.length && (r.skipped ? <div><button className="btn-ghost sm" onClick={() => act("zq_brand_skip", { p_brand: r.brand, p_on: false })}>Undo skip</button></div> : <div><button className="btn-ghost sm" onClick={() => act("zq_brand_skip", { p_brand: r.brand, p_on: true })}>Not a party: skip</button></div>)}</>}</td></tr>; })}
    </tbody></table></div>
    {ok && <>
      <h4 style={{ margin: "18px 0 4px" }}>Party details changed from quotes</h4>
      <p className="small-muted">Corrections typed on a Repeat quote are saved to the party master. Each is listed here with the old value, so a wrong one can be undone.</p>
      {!chg.length ? <Empty>No changes yet.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>When</th><th>Party</th><th>Field</th><th>Was</th><th>Now</th><th>By</th><th></th></tr></thead><tbody>
        {chg.slice(0, 40).map((c) => <tr key={c.id} style={c.undone ? { opacity: 0.5 } : null}><td>{dmy(c.at)}</td><td>{c.party}</td><td>{c.field.replace("_", " ")}</td><td>{c.old || "—"}</td><td>{c.new}</td><td>{c.by}</td><td>{c.undone ? "Undone" : <button className="btn-ghost sm" onClick={() => act("zq_party_change_undo", { p_change: c.id })}>Undo</button>}</td></tr>)}
      </tbody></table></div>}</>}
  </>;
}
