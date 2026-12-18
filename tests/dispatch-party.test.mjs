import test from "node:test"; import assert from "node:assert/strict";
import { partyOptions, linkedParty, matchByName, firstCarrier, dispatchPrefill, applyPrefill, unlinkedCount } from "../src/lib/dispatchParty.js";

const tp = [{ id: "t1", name: "Zed Pharma", location: "Pune", state: "MH", is_active: true, dispatch_through: "By road", delivery_address: "x" }, { id: "t2", name: "Alpha Labs", is_active: true }, { id: "t3", name: "Old Co", is_active: false }];
const fr = [{ code: "VF-1", name: "Shree Medico", city: "Gwalior", is_active: true }, { code: "VF-2", name: "Shree  Medico", is_active: true }];

test("picker lists active parties of the chosen type, A to Z", () => {
  assert.deepEqual(partyOptions("tp", tp, fr).map((p) => p.name), ["Alpha Labs", "Zed Pharma"]);
  assert.deepEqual(partyOptions("fr", tp, fr).map((p) => p.key).sort(), ["VF-1", "VF-2"]);
});
test("linked party follows the entry's type", () => {
  assert.equal(linkedParty({ source: "tp", tpo_party_id: "t1" }, tp, fr).name, "Zed Pharma");
  assert.equal(linkedParty({ source: "fr", fr_partner_code: "VF-1" }, tp, fr).city, "Gwalior");
  assert.equal(linkedParty({ source: "tp", tpo_party_id: null }, tp, fr), null);
});
test("name match needs exactly one party", () => {
  assert.equal(matchByName("zed  pharma", "tp", tp, fr).id, "t1");
  assert.equal(matchByName("Shree Medico", "fr", tp, fr), null);
  assert.equal(matchByName("", "tp", tp, fr), null);
});
test("prefill takes only what the master holds and never overwrites typed values", () => {
  assert.equal(firstCarrier("TCI Express, VRL"), "TCI Express");
  const pre = dispatchPrefill("tp", tp[0], { usual_transporters: "TCI; VRL", destination_station: "Pune", special_instructions: "Call before" });
  assert.deepEqual(pre, { instruction: "By road", transporter: "TCI", note: "Station: Pune · Call before" });
  assert.deepEqual(dispatchPrefill("tp", tp[1], null), {});
  const f = applyPrefill({ instruction: "BY HAND", transporter: "", note: "" }, pre);
  assert.equal(f.instruction, "BY HAND"); assert.equal(f.transporter, "TCI");
});
test("counts open entries with no master link", () => {
  const es = [{ source: "tp", tpo_party_id: "t1" }, { source: "tp" }, { source: "fr", dispatched_on: "2026-12-01" }, { source: "fr", cancelled_at: "x" }];
  assert.equal(unlinkedCount(es, tp, fr), 1);
});
