import test from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { APPS, OPEN_TO_ALL, accessList, accessCsv } from "../src/lib/whoHasAccess.js";
const p = (id, x = {}) => ({ id, full_name: id, role: "member", status: "approved", material_lists: [], tpo_views: [], ...x });
const P = [p("Own", { role: "owner" }), p("Mgr", { role: "manager" }), p("Tp", { tpo_access: true }), p("View", { tpo_views: ["packing"], material_lists: ["pm"] }), p("Qc", { qc_access: true }), p("QcDel", { qc_access: true, qc_delete: true }), p("Q", { quotes_access: true }), p("QA", { quotes_admin: true }), p("Gst", { gst_access: true }), p("Store", { production_store_access: true, production_plan_access: true }), p("Off", { status: "disabled", tpo_access: true }), p("Cour", { courier_access: true }), p("None")];
const l = accessList(P, [{ owner_id: "Qc" }, { checker_id: "None", deleted_at: "x" }]); const app = (k) => l.apps.find((a) => a.k === k), n = (r) => r.map((x) => x.name).join();
test("full and part access follow the ticks; owners apart, switched-off people left out", () => {
  assert.equal(n(l.owners), "Own"); assert.ok(!l.team.some((x) => x.name === "Off"));
  assert.equal(n(app("tpo").full), "Tp"); assert.equal(n(app("tpo").part), "View"); assert.equal(app("tpo").part[0].note, "Look only: packing materials"); assert.equal(n(app("dispatch").part), "");
  assert.equal(n(app("quotes").full), "QA"); assert.equal(n(app("quotes").part), "Gst,Q"); assert.equal(n(app("qc").full), "QcDel"); assert.equal(n(app("qc").part), "Mgr,Qc");
  assert.equal(n(app("batches").full), "Mgr"); assert.equal(n(app("batches").part), "Qc,QcDel"); assert.equal(app("production").part[0].note, "Planning, store (tick Dispensed)");
  assert.equal(n(app("compliance").part), "Qc"); assert.equal(n(app("compliance").full), "Mgr"); assert.equal(app("admin").full.length + app("compass").part.length, 0); });
test("courier follows its own tick", () => { assert.equal(n(app("courier").full), "Cour"); });
test("by person, and the Excel list", () => { assert.deepEqual(l.people.find((x) => x.name === "None").apps, []); assert.ok(accessCsv(l).some((r) => r[0] === "Export" && r[1] === "Own" && r[2] === "Full (owner)")); });
test("every tab of the Hub is covered", () => { const src = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8"); const tabs = [...src.slice(src.indexOf("const TABS"), src.indexOf("function useHashTab")).matchAll(/k: "(\w+)"/g)].map((m) => m[1]); const known = [...APPS.map((a) => a.k), ...Object.keys(OPEN_TO_ALL), "tpoview"]; assert.deepEqual(tabs.filter((t) => !known.includes(t)), []); });
