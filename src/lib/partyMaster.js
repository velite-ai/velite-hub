// Party master rules: which field lives where, what is checked, how complete a record is. No screen code here so it can be tested.
// kind: 'franchisee' (mastered in the console, read-only copy in fr_partners) | 'third_party' (tpo_parties, edited in the Hub).
// A field's store per kind: 'console:col' (read-only here), 'tpo:col' (tpo_parties), 'profile:col' (party_profiles).

export const GROUPS = [
  ["identity", "Identity"], ["statutory", "Statutory"], ["contacts", "Contacts"], ["addresses", "Addresses"],
  ["dispatch", "Dispatch"], ["commercial", "Commercial (team only)"], ["links", "Links and notes"],
];
export const ENTITY_TYPES = ["Proprietorship", "Partnership", "LLP", "Private Limited", "Public Limited", "Other"];
export const STATUS = { not_validated: "Not validated", submitted: "Submitted, awaiting validation", needs_review: "Needs review", validated: "Validated" };

const F = (key, label, group, stores, o = {}) => ({ key, label, group, stores, type: "text", ...o });
export const FIELDS = [
  F("code", "Console partner code", "links", { franchisee: "console:code" }),
  F("name", "Trade name", "identity", { franchisee: "console:name", third_party: "tpo:name" }, { required: true }),
  F("legal_name", "Legal name", "identity", { franchisee: "profile:legal_name", third_party: "profile:legal_name" }),
  F("entity_type", "Type of firm", "identity", { franchisee: "profile:entity_type", third_party: "profile:entity_type" }, { type: "select", options: ENTITY_TYPES }),
  F("owner_name", "Owner / proprietor", "identity", { franchisee: "console:owner_name", third_party: "profile:owner_name" }, { required: true }),
  F("is_active", "Active", "identity", { franchisee: "console:is_active", third_party: "tpo:is_active" }, { type: "bool" }),
  F("since", "Partner since", "identity", { franchisee: "console:since" }, { type: "date" }),
  F("gstin", "GSTIN", "statutory", { franchisee: "console:gstin", third_party: "tpo:gst_no" }, { required: true }),
  F("pan", "PAN", "statutory", { franchisee: "profile:pan", third_party: "profile:pan" }, { required: true }),
  F("drug_licence_no", "Drug licence no.", "statutory", { franchisee: "profile:drug_licence_no", third_party: "profile:drug_licence_no" }),
  F("drug_licence_expiry", "Drug licence valid till", "statutory", { franchisee: "profile:drug_licence_expiry", third_party: "profile:drug_licence_expiry" }, { type: "date" }),
  F("contact_name", "Main contact person", "contacts", { franchisee: "profile:contact_name", third_party: "profile:contact_name" }, { required: true }),
  F("contact_designation", "Designation", "contacts", { franchisee: "profile:contact_designation", third_party: "profile:contact_designation" }),
  F("phone", "Mobile / phone", "contacts", { franchisee: "console:phone", third_party: "tpo:phone" }, { required: true }),
  F("whatsapp", "WhatsApp number", "contacts", { franchisee: "profile:whatsapp", third_party: "profile:whatsapp" }),
  F("email", "Email", "contacts", { franchisee: "profile:email", third_party: "tpo:email" }, { required: true }),
  F("accounts_contact_name", "Accounts contact", "contacts", { franchisee: "profile:accounts_contact_name", third_party: "profile:accounts_contact_name" }),
  F("accounts_contact_phone", "Accounts phone", "contacts", { franchisee: "profile:accounts_contact_phone", third_party: "profile:accounts_contact_phone" }),
  F("accounts_contact_email", "Accounts email", "contacts", { franchisee: "profile:accounts_contact_email", third_party: "profile:accounts_contact_email" }),
  F("customer_care_no", "Customer care no.", "contacts", { franchisee: "profile:customer_care_no", third_party: "tpo:customer_care_no" }),
  F("customer_care_email", "Customer care email", "contacts", { franchisee: "profile:customer_care_email", third_party: "tpo:customer_care_email" }),
  F("billing_address", "Billing address", "addresses", { franchisee: "profile:billing_address", third_party: "tpo:billing_address" }, { type: "area", required: true }),
  F("pin_billing", "Billing PIN", "addresses", { franchisee: "profile:pin_billing", third_party: "profile:pin_billing" }),
  F("delivery_address", "Delivery address", "addresses", { franchisee: "profile:delivery_address", third_party: "tpo:delivery_address" }, { type: "area", required: true }),
  F("pin_delivery", "Delivery PIN", "addresses", { franchisee: "profile:pin_delivery", third_party: "profile:pin_delivery" }),
  F("city", "City / location", "addresses", { franchisee: "console:city", third_party: "tpo:location" }, { required: true }),
  F("district", "District", "addresses", { franchisee: "profile:district", third_party: "profile:district" }),
  F("state", "State", "addresses", { franchisee: "console:state", third_party: "tpo:state" }, { required: true }),
  F("region", "Region", "addresses", { franchisee: "profile:region", third_party: "tpo:region" }),
  F("delivery_type", "Delivery type", "dispatch", { franchisee: "profile:delivery_type", third_party: "tpo:delivery_type" }),
  F("dispatch_through", "Dispatch through", "dispatch", { franchisee: "profile:dispatch_through", third_party: "tpo:dispatch_through" }),
  F("usual_transporters", "Usual transporters", "dispatch", { franchisee: "profile:usual_transporters", third_party: "profile:usual_transporters" }),
  F("destination_station", "Destination station", "dispatch", { franchisee: "profile:destination_station", third_party: "profile:destination_station" }),
  F("special_instructions", "Special instructions", "dispatch", { franchisee: "profile:special_instructions", third_party: "profile:special_instructions" }, { type: "area" }),
  F("tier", "Tier", "commercial", { franchisee: "console:tier" }),
  F("special_discount_pct", "Special discount %", "commercial", { franchisee: "console:special_discount_pct" }),
  F("credit_limit", "Credit limit", "commercial", { franchisee: "console:credit_limit" }),
  F("credit_days", "Credit days", "commercial", { franchisee: "console:credit_days" }),
  F("territory_state", "Territory state", "commercial", { franchisee: "console:territory_state" }),
  F("divisions", "Divisions", "commercial", { franchisee: "console:divisions" }),
  F("bom_client_ref", "BOM app client reference", "links", { franchisee: "profile:bom_client_ref", third_party: "profile:bom_client_ref" }),
  F("crm_client_ref", "CRM client reference", "links", { franchisee: "profile:crm_client_ref", third_party: "profile:crm_client_ref" }),
  F("notes", "Notes", "links", { franchisee: "profile:notes", third_party: "tpo:notes" }, { type: "area" }),
];

export const fieldsFor = (kind) => FIELDS.filter((f) => f.stores[kind]);
const where = (f, kind) => { const [store, col] = (f.stores[kind] || "").split(":"); return { store, col }; };
export const isReadOnly = (f, kind) => where(f, kind).store === "console";
export const norm = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const text = (v) => { const s = String(v ?? "").trim(); return s || null; };

// the values of one party, whichever table each came from. base = tpo_parties row or fr_partners row; profile may be undefined.
export function view(kind, base, profile) {
  const out = {};
  for (const f of fieldsFor(kind)) {
    const { store, col } = where(f, kind);
    const src = store === "profile" ? profile : base;
    let v = src ? src[col] : null;
    if (f.key === "divisions" && Array.isArray(v)) v = v.join(", ");
    out[f.key] = v ?? (f.type === "bool" ? true : "");
  }
  return out;
}

// what to write: only changed, editable fields, split into the base table and the profile table
export function splitSave(kind, before, after) {
  const base = {}, profile = {};
  for (const f of fieldsFor(kind)) {
    if (isReadOnly(f, kind)) continue;
    const a = f.type === "bool" ? !!after[f.key] : text(after[f.key]);
    const b = f.type === "bool" ? !!before[f.key] : text(before[f.key]);
    if (a === b) continue;
    const { store, col } = where(f, kind);
    (store === "tpo" ? base : profile)[col] = a;
    if (store === "tpo" && col === "name") base.name_norm = norm(a);
  }
  return { base, profile };
}

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const digits = (s) => String(s ?? "").replace(/\D/g, "");
const phoneOk = (s) => { const d = digits(s); return d.length === 10 || (d.length === 12 && d.startsWith("91")) || (d.length === 11 && d.startsWith("0")); };

// plain-language problems per field key (empty when fine; empty values are not problems, completeness covers those)
export function checks(v) {
  const p = {}; const has = (k) => String(v[k] ?? "").trim() !== "";
  const gst = String(v.gstin ?? "").trim().toUpperCase(), pan = String(v.pan ?? "").trim().toUpperCase();
  if (has("gstin") && !GSTIN.test(gst)) p.gstin = "GSTIN should be 15 characters, like 03ABCDE1234F1Z5.";
  if (has("pan") && !PAN.test(pan)) p.pan = "PAN should be 10 characters, like ABCDE1234F.";
  if (!p.gstin && !p.pan && has("gstin") && has("pan") && gst.slice(2, 12) !== pan) p.pan = "PAN does not match the GSTIN.";
  for (const k of ["phone", "whatsapp", "accounts_contact_phone", "customer_care_no"]) if (has(k) && !phoneOk(v[k])) p[k] = "Needs a 10-digit number.";
  for (const k of ["email", "accounts_contact_email", "customer_care_email"]) if (has(k) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v[k]).trim())) p[k] = "This does not look like an email address.";
  for (const k of ["pin_billing", "pin_delivery"]) if (has(k) && !/^\d{6}$/.test(String(v[k]).trim())) p[k] = "PIN is 6 digits.";
  return p;
}

// share of the required fields that are filled (0..100) and which are missing
export function completeness(kind, v) {
  const req = fieldsFor(kind).filter((f) => f.required);
  const missing = req.filter((f) => String(v[f.key] ?? "").trim() === "").map((f) => f.key);
  return { pct: req.length ? Math.round(((req.length - missing.length) / req.length) * 100) : 100, missing };
}

export const statusOf = (profile) => (profile?.validation_status) || "not_validated";

// Excel download (CSV with BOM, formulas defused)
const cell = (x) => { let s = String(x ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function partiesCsv(kind, rows) {
  const fs = fieldsFor(kind);
  const head = [...fs.map((f) => f.label), "Completeness %", "Validation", "Validated by", "Validated on"];
  const lines = rows.map((r) => [...fs.map((f) => r.values[f.key]), completeness(kind, r.values).pct, STATUS[r.status], r.profile?.validated_by_name || "", r.profile?.validated_at ? String(r.profile.validated_at).slice(0, 10) : ""].map(cell).join(","));
  return "\ufeff" + [head.map(cell).join(","), ...lines].join("\r\n");
}

// ---- the party form (stage B) ----
const NOT_ASKED = new Set(["code", "is_active", "since", "notes", "bom_client_ref", "crm_client_ref"]);
// the fields a party is asked for: everything except commercial terms and our own links and notes
export const formSpec = (kind) => fieldsFor(kind).filter((f) => f.group !== "commercial" && !NOT_ASKED.has(f.key))
  .map((f) => ({ key: f.key, label: f.label, group: f.group, type: f.type, required: !!f.required, ...(f.options ? { options: f.options } : {}) }));
export const formPrefill = (kind, values) => Object.fromEntries(formSpec(kind).map((f) => [f.key, values[f.key] == null ? "" : String(values[f.key])]));

// what the party changed or added, against what is in the master now
export function reviewRows(kind, values, answers) {
  const rows = [];
  for (const f of fieldsFor(kind)) {
    if (!(f.key in (answers || {}))) continue;
    const cur = String(values[f.key] ?? "").trim(), ans = String(answers[f.key] ?? "").trim();
    if (cur === ans || (!ans && !cur)) continue;
    if (!ans) continue; // a blank answer never wipes what we have
    rows.push({ key: f.key, label: f.label, group: f.group, current: cur, answer: ans, readOnly: isReadOnly(f, kind) });
  }
  return rows;
}
// the values after accepting the chosen keys
export const withAccepted = (values, rows, accepted) => { const v = { ...values }; for (const r of rows) if (accepted.has(r.key) && !r.readOnly) v[r.key] = r.answer; return v; };

export function shareText(name, url, days = 14) {
  const body = `Dear ${name},\n\nPlease fill in your party details for Velite using this private link. It takes about 5 minutes and no login is needed:\n${url}\n\nThe link works once and is valid for ${days} days.\n\nThank you,\nVelite`;
  return { whatsapp: body, emailSubject: "Velite: please confirm your party details", emailBody: body };
}
