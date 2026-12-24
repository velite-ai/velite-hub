// Who can open which Hub app, worked out from the same ticks the menu and the database use (data.jsx, hub_can_* functions).
// If a rule for opening an app changes there, change it here too. Owners have everything and are listed once, separately.
const mgr = (p) => p.role === "manager";
const F = (note = "") => ({ level: "full", note }), P = (note) => ({ level: "part", note });
const ADMIN = "Admin → Users";

export const APPS = [
  { k: "tpo", name: "Third-Party Orders", where: ADMIN, of: (p) => p.tpo_access ? F() : (p.tpo_views || []).length ? P(`Look only: ${[(p.tpo_views || []).includes("needs") && "raw material needed", (p.tpo_views || []).includes("packing") && "packing materials"].filter(Boolean).join(", ")}${(p.tpo_views || []).includes("reserve") ? ". Can reserve packing" : ""}`) : null },
  { k: "dispatch", name: "Dispatch", where: `${ADMIN} (Third-party)`, of: (p) => p.tpo_access ? F() : null },
  { k: "courier", name: "Courier", where: ADMIN, of: (p) => p.courier_access ? F("Also sees courier costs") : null },
  { k: "master", name: "Party master", where: `${ADMIN} (Third-party)`, of: (p) => p.tpo_access ? F() : p.party_master_access ? P("Party details only: no orders, rates or credit terms") : null },
  { k: "production", name: "Production", where: "Production → Access & audit", of: (p) => { const a = [p.production_access && "own batches and formula for the day", p.production_plan_access && "planning", p.production_store_access && "store (tick Dispensed)"].filter(Boolean); return a.length ? P(cap(a.join(", "))) : null; } },
  { k: "quotes", name: "Quotes", where: ADMIN, of: (p) => p.quotes_admin ? F("Sees BOM cost and approves") : p.quotes_access ? P(`Makes and shares quotes; cannot see BOM cost or approve${p.gst_access ? ". Confirms GST rates" : ""}`) : p.gst_access ? P("HSN & GST rates only") : null },
  { k: "qc", name: "QC Release", where: ADMIN, of: (p) => p.qc_access && p.qc_delete ? F("Can also delete") : p.qc_access || mgr(p) ? P("Adds and edits; cannot delete") : null },
  { k: "batches", name: "Batch Detail", where: ADMIN, of: (p) => p.batch_access || mgr(p) ? F() : p.qc_access ? P("Look only (through QC)") : null },
  { k: "materials", name: "Materials", where: ADMIN, of: (p) => { const l = p.material_lists || [], rm = l.includes("rm"), pm = l.includes("pm"); return mgr(p) || (rm && pm) ? F("Raw and packing") : rm ? P("Raw materials only") : pm ? P("Packing materials only") : null; } },
  { k: "masters", name: "Masters", where: `${ADMIN} (Third-party or Materials)`, of: (p) => p.tpo_access || p.party_master_access || mgr(p) || (p.material_lists || []).length ? P("Look only") : null },
  { k: "regulatory", name: "Regulatory", where: ADMIN, of: (p) => p.reg_access || mgr(p) ? P("Prepares MSDS and sees formulas; cannot approve an MSDS") : null },
  { k: "ipr", name: "Trademarks", where: ADMIN, of: (p) => p.ipr_access || mgr(p) ? F() : null },
  { k: "export", name: "Export", where: ADMIN, of: (p) => p.export_access ? F() : null },
  { k: "npd", name: "NPD", where: ADMIN, of: (p) => p.npd_edit ? P("Can edit; third-party projects only if named on them") : p.npd_access ? P("Look only; third-party projects only if named on them") : null },
  { k: "compliance", name: "Compliance", where: "Compliance (by giving a person an item)", of: (p, x) => mgr(p) ? F() : x.cmp.has(p.id) ? P("Only the items given to them") : null },
  { k: "compass", name: "Business Compass", where: "", of: () => null },
  { k: "admin", name: "Admin", where: "", of: () => null },
];
export const OPEN_TO_ALL = { myday: "My Day", tasks: "Tasks", daily: "Daily Report" };
function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export function accessList(profiles, cmpItems = []) {
  const cmp = new Set(); cmpItems.forEach((i) => { if (!i.deleted_at) { if (i.owner_id) cmp.add(i.owner_id); if (i.checker_id) cmp.add(i.checker_id); } });
  const on = (profiles || []).filter((p) => p.status === "approved").map((p) => ({ ...p, name: p.full_name || p.email || "(no name)" })).sort(byName);
  const owners = on.filter((p) => p.role === "owner"), team = on.filter((p) => p.role !== "owner");
  const apps = APPS.map((a) => {
    const rows = team.flatMap((p) => { const r = a.of(p, { cmp }); return r ? [{ id: p.id, name: p.name, ...r }] : []; });
    return { k: a.k, name: a.name, where: a.where, full: rows.filter((r) => r.level === "full"), part: rows.filter((r) => r.level === "part") };
  });
  const people = team.map((p) => ({ id: p.id, name: p.name, role: p.role, apps: apps.flatMap((a) => { const r = [...a.full, ...a.part].find((x) => x.id === p.id); return r ? [{ k: a.k, app: a.name, level: r.level, note: r.note }] : []; }) }));
  return { owners, team, apps, people };
}
export const accessCsv = (l) => [["App", "Person", "Access", "Which part"],
  ...l.apps.flatMap((a) => [...l.owners.map((o) => [a.name, o.name, "Full (owner)", ""]), ...a.full.map((r) => [a.name, r.name, "Full", r.note]), ...a.part.map((r) => [a.name, r.name, "Part", r.note])]),
  ...Object.values(OPEN_TO_ALL).map((n) => [n, "Everyone with a Hub login", "Full", "Own work"])];
