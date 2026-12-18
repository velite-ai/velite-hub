import test from "node:test"; import assert from "node:assert/strict";
import { view, splitSave, checks, completeness, fieldsFor, partiesCsv, isReadOnly, FIELDS } from "../src/lib/partyMaster.js";

test("third-party view reads the base row and the profile", () => {
  const v = view("third_party", { name: "ABC PHARMA", gst_no: "03ABCDE1234F1Z5", location: "Ludhiana", phone: "9876543210" }, { pan: "ABCDE1234F", owner_name: "R Singh" });
  assert.equal(v.name, "ABC PHARMA"); assert.equal(v.gstin, "03ABCDE1234F1Z5"); assert.equal(v.city, "Ludhiana"); assert.equal(v.pan, "ABCDE1234F"); assert.equal(v.owner_name, "R Singh");
});
test("franchisee: console fields are read-only and divisions show as text", () => {
  const f = fieldsFor("franchisee"); assert.ok(f.find((x) => x.key === "tier"));
  assert.ok(isReadOnly(FIELDS.find((x) => x.key === "gstin"), "franchisee"));
  assert.ok(!isReadOnly(FIELDS.find((x) => x.key === "gstin"), "third_party"));
  const v = view("franchisee", { name: "X", divisions: ["A", "B"], tier: "GOLD" }, null); assert.equal(v.divisions, "A, B"); assert.equal(v.tier, "GOLD");
  assert.equal(fieldsFor("third_party").find((x) => x.key === "tier"), undefined);
});
test("splitSave sends only changes, to the right table, and keeps name_norm in step", () => {
  const before = view("third_party", { name: "ABC", phone: "1" }, {});
  const after = { ...before, name: "ABC Pharma Ltd", pan: "ABCDE1234F", phone: "9876543210" };
  const s = splitSave("third_party", before, after);
  assert.deepEqual(s.base, { name: "ABC Pharma Ltd", name_norm: "ABCPHARMALTD", phone: "9876543210" }); assert.deepEqual(s.profile, { pan: "ABCDE1234F" });
  assert.deepEqual(splitSave("third_party", before, before), { base: {}, profile: {} });
});
test("splitSave never writes console fields for a franchisee", () => {
  const before = view("franchisee", { name: "X", gstin: "G" }, {}); const s = splitSave("franchisee", before, { ...before, name: "Y", gstin: "Z", pan: "ABCDE1234F" });
  assert.deepEqual(s.base, {}); assert.deepEqual(s.profile, { pan: "ABCDE1234F" });
});
test("checks: GSTIN, PAN match, phone, email, PIN", () => {
  assert.deepEqual(checks({ gstin: "03ABCDE1234F1Z5", pan: "ABCDE1234F", phone: "9876543210", email: "a@b.in", pin_billing: "141001" }), {});
  assert.ok(checks({ gstin: "BAD" }).gstin); assert.ok(checks({ pan: "12" }).pan);
  assert.match(checks({ gstin: "03ABCDE1234F1Z5", pan: "ZZZZZ9999Z" }).pan, /does not match/);
  assert.ok(checks({ phone: "123" }).phone); assert.ok(checks({ email: "x" }).email); assert.ok(checks({ pin_delivery: "12" }).pin_delivery);
  assert.deepEqual(checks({ gstin: "", pan: "" }), {});
});
test("completeness counts required fields", () => {
  const v = view("third_party", { name: "A" }, {}); const c = completeness("third_party", v);
  assert.ok(c.pct < 20); assert.ok(c.missing.includes("gstin")); assert.ok(!c.missing.includes("name"));
});
test("csv has BOM, defuses formulas, quotes commas", () => {
  const v = view("third_party", { name: "=cmd", location: "A, B" }, {});
  const c = partiesCsv("third_party", [{ values: v, status: "validated", profile: { validated_by_name: "S", validated_at: "2026-12-18T10:00:00Z" } }]);
  assert.ok(c.startsWith("\ufeff")); assert.ok(c.includes("'=cmd")); assert.ok(c.includes('"A, B"')); assert.ok(c.includes("2026-12-18"));
});

import { formSpec, formPrefill, reviewRows, withAccepted, shareText } from "../src/lib/partyMaster.js";
test("the form never asks for commercial terms or internal links", () => {
  const keys = formSpec("franchisee").map((f) => f.key);
  for (const k of ["tier", "credit_limit", "special_discount_pct", "credit_days", "divisions", "code", "bom_client_ref", "notes", "is_active"]) assert.ok(!keys.includes(k), k);
  for (const k of ["name", "gstin", "pan", "billing_address", "usual_transporters"]) assert.ok(keys.includes(k), k);
  assert.ok(formSpec("third_party").every((f) => f.label && f.group));
});
test("prefill carries what we have as text", () => {
  const p = formPrefill("third_party", view("third_party", { name: "ABC", phone: "9876543210" }, {}));
  assert.equal(p.name, "ABC"); assert.equal(p.phone, "9876543210"); assert.equal(p.pan, "");
});
test("review shows only real changes, never blanks, and flags console-owned fields", () => {
  const cur = view("franchisee", { name: "APPLE", gstin: "G1", city: "Ambala" }, { pan: "" });
  const rows = reviewRows("franchisee", cur, { name: "APPLE", gstin: "G2", city: "", pan: "ABCDE1234F", email: "a@b.in" });
  assert.deepEqual(rows.map((r) => r.key).sort(), ["email", "gstin", "pan"]);
  assert.equal(rows.find((r) => r.key === "gstin").readOnly, true); assert.equal(rows.find((r) => r.key === "pan").readOnly, false);
  const after = withAccepted(cur, rows, new Set(["pan", "gstin"]));
  assert.equal(after.pan, "ABCDE1234F"); assert.equal(after.gstin, "G1"); assert.equal(after.email, "");
});
test("share text carries the link and the validity", () => {
  const t = shareText("ABC Pharma", "https://hub.velite.in/#/party-form/xyz", 14);
  assert.ok(t.whatsapp.includes("https://hub.velite.in/#/party-form/xyz")); assert.ok(t.whatsapp.includes("14 days")); assert.ok(t.emailSubject);
});
