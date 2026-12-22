import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Field, Modal } from "./ui";
import { companyFor } from "../lib/quoteRules";

const RED = { border: "1px solid #fca5a5", background: "#fef2f2", borderRadius: 8, padding: "8px 12px", margin: "8px 0", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13 };
const AMBER = { color: "#b45309" };

// "Quote from": filled by the approval number of the products (VP / RVH), and can be changed by hand (e.g. a Healthcare product supplied by Velite India)
export function CompanyField({ companies, approvals, value, manual, onChange }) {
  const { company, mixed, no } = companyFor(approvals, companies); const want = company?.id || null;
  useEffect(() => { if (want && !manual && want !== value) onChange(want, false); }, [want, value, manual]); // eslint-disable-line
  const pick = (id) => (id === "" || id === want ? onChange(want, false) : onChange(id, true));
  return <Field label="Quote from (letterhead)"><select className="inp" value={manual || !want ? value : ""} onChange={(e) => pick(e.target.value)}>
    {want && <option value="">{company.name} (automatic)</option>}{companies.filter((c) => c.is_active && c.id !== want).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
    {want && !manual && <div className="small-muted">Chosen by approval number {no}. Change it if another company supplies this order.</div>}
    {want && manual && <div className="small-muted" style={AMBER}>Chosen by hand. {no} is a {company.name} product.</div>}
    {mixed && !manual && <div className="small-muted" style={{ color: "#b91c1c" }}>⚠ VP and RVH products together: make a separate quote for each company, or choose the company that supplies both.</div>}</Field>;
}

// On a saved quote: which letterhead it uses, a button to change it, and a red note when it does not match the approval number and nobody chose it
export function QuoteCompanyBar({ d, r, lines }) {
  const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false); const [c, setC] = useState("");
  if (["cancelled", "lost", "expired"].includes(r.status)) return null;
  const { company, mixed, no } = companyFor(lines.map((l) => l.approval_no), d.companies.rows), man = !!r.company_manual;
  const now = d.companies.rows.find((x) => x.id === r.company_id)?.name || "no company";
  const set = async (id) => { if (!id) return toast("Choose the company", "err"); setBusy(true); const { data, error } = await supabase.rpc("zq_choose_company", { p_request: r.id, p_company: id }); setBusy(false); if (error) return toast(error.message, "err"); toast(`This quote is now from ${data}`); setOpen(false); d.reloadAll(); };
  const wrong = !man && company && company.id !== r.company_id;
  return <>
    {mixed && !man && <div style={RED}><b>⚠ This quote has products of both Velite Pharmaceuticals (VP) and Velite Healthcare (RVH).</b> A proforma invoice needs a separate quote for each company, or choose the company that supplies both.</div>}
    {wrong && <div style={RED}><span><b>⚠ Wrong company.</b> {no} is a {company.name} product, but this quote is from {now}. If a proforma invoice is already made, cancel it first.</span>
      <button className="btn-primary sm" disabled={busy} onClick={() => set(company.id)}>Change to {company.name}</button></div>}
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13, margin: "6px 0" }}><span>Letterhead: <b>{now}</b>{man ? " (chosen by hand)" : ""}</span><button className="btn-ghost sm" onClick={() => { setC(r.company_id || ""); setOpen(true); }}>Change company…</button></div>
    {open && <Modal title="Which company is this quote from?" onClose={() => setOpen(false)} actions={<><button className="btn-ghost" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !c || (c === r.company_id && man)} onClick={() => set(c)}>Save</button></>}>
      <Field label="Company"><select className="inp" value={c} onChange={(e) => setC(e.target.value)}><option value="">Choose…</option>{d.companies.rows.filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name}{company?.id === x.id ? ` (by approval number ${no})` : ""}</option>)}</select></Field>
      <div className="small-muted">The quote and its proforma invoice will use this company’s name, address, GSTIN and bank details.{["sent", "accepted"].includes(r.status) ? " The party already has this quote with the earlier letterhead, so please send it again." : ""}</div>
    </Modal>}
  </>;
}
