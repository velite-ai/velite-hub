import test from "node:test"; import assert from "node:assert/strict";
import { fillRoute, routesOf, placesFor, sameRoute } from "../src/lib/exportRoutes.js";
const R = [{ id: "k", party_id: "a", port_discharge: "BIRATNAGAR", final_destination: "KATHMANDU", entry_point: "Jogbani", last_used: "2026-11-25" }, { id: "b", party_id: "a", port_discharge: "BIRATNAGAR", final_destination: "BHAKTAPUR", last_used: "2026-12-03" }, { id: "y", party_id: "b", port_discharge: "NEPALGUNJ", final_destination: "BUTWAL", last_used: "2026-12-01" }];
const A = { id: "a", country: "Nepal", entry_point: "Party entry" }, B = { id: "b", country: "Nepal" }, C = { id: "c", country: "Nepal", entry_point: "Sunauli" };
test("latest route fills an empty form; the buyer's entry point is the fallback", () => { assert.equal(routesOf(R, "a")[0].id, "b"); assert.deepEqual(fillRoute({}, {}, R, A).patch, { entry_point: "Party entry", port_discharge: "BIRATNAGAR", final_destination: "BHAKTAPUR" }); });
test("typed text is never replaced", () => { const f = fillRoute({ final_destination: "MY OWN" }, {}, R, A); assert.equal("final_destination" in f.patch, false); assert.equal(f.patch.port_discharge, "BIRATNAGAR"); assert.equal(f.auto.final_destination, undefined); });
test("changing the buyer changes only what the Hub filled", () => {
  const f = fillRoute({}, {}, R, A); const s = { ...f.patch, port_discharge: "TYPED" };
  const g = fillRoute(s, f.auto, R, B); assert.deepEqual(g.patch, { entry_point: "", final_destination: "BUTWAL" });
  const n = fillRoute({ ...f.patch }, f.auto, R, C); assert.deepEqual(n.patch, { entry_point: "Sunauli", port_discharge: "", final_destination: "" });
});
test("suggestions are per country, once each", () => { assert.deepEqual(placesFor(R, [A, B], "Nepal", "port_discharge"), ["BIRATNAGAR", "NEPALGUNJ"]); assert.deepEqual(placesFor(R, [A, B], "Iraq", "port_discharge"), []); assert.ok(sameRoute({ port_discharge: "biratnagar ", final_destination: "Kathmandu" }, R[0])); });
