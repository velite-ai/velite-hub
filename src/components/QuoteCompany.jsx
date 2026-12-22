import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Field } from "./ui";
import { companyFor } from "../lib/quoteRules";

const RED = { border: "1px solid #fca5a5", background: "#fef2f2", borderRadius: 8, padding: "8px 12px", margin: "8px 0", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13 };

// "Quote from": chosen by the approval number of the products; picked by hand only when no approval number says it
export function CompanyField({ companies, approvals, value, onChange }) {
  const { company, mixed, no } = companyFor(approvals, companies); const want = company?.id || null;
  useEffect(() => { if (want && want !== value) onChange(want); }, [want, value]); // eslint-disable-line
  return <Field label="Quote from"><select className="inp" value={value} disabled={!!want} onChange={(e) => onChange(e.target.value)}>{companies.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
    {want && <div className="small-muted">Chosen by approval number {no}</div>}
    {mixed && <div className="small-muted" style={{ color: "#b91c1c" }}>⚠ VP and RVH products together: make a separate quote for each company.</div>}</Field>;
}

// a quote made earlier with the wrong company: say so, and correct it with one press
export function WrongCompany({ d, r, lines }) {
  const [busy, setBusy] = useState(false);
  const { company, mixed, no } = companyFor(lines.map((l) => l.approval_no), d.companies.rows);
  if (["cancelled", "lost", "expired"].includes(r.status)) return null;
  if (mixed) return <div style={RED}><b>⚠ This quote has products of both Velite Pharmaceuticals (VP) and Velite Healthcare (RVH).</b> A proforma invoice needs a separate quote for each company.</div>;
  if (!company || company.id === r.company_id) return null;
  const now = d.companies.rows.find((c) => c.id === r.company_id)?.name || "no company";
  const fix = async () => { setBusy(true); const { error } = await supabase.rpc("zq_fix_company", { p_request: r.id }); setBusy(false); if (error) return toast(error.message, "err"); toast(`Company changed to ${company.name}`); d.reloadAll(); };
  return <div style={RED}><span><b>⚠ Wrong company.</b> {no} is a {company.name} product, but this quote is from {now}. If a proforma invoice is already made, cancel it first.</span>
    <button className="btn-primary sm" disabled={busy} onClick={fix}>Change to {company.name}</button></div>;
}
