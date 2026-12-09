import test from "node:test"; import assert from "node:assert/strict";
import { classifyPacking, buildMaterials } from "../src/lib/packingRules.js";
const c = (n, t = "Packing Materials") => classifyPacking(n, t);
test("printed", () => {
  assert.deepEqual(c("CARTON KRIZON CREAM 20GM"), { type: "Carton", kind: "Printed" });
  assert.deepEqual(c("TUBE  CAVICLOB N CREAM 20GM"), { type: "Tube", kind: "Printed" });
  assert.deepEqual(c("LABEL REROOT SERUM 50GM", "Cartons & Labels"), { type: "Label", kind: "Printed" });
  assert.deepEqual(c("PRODUCT INSERT TRICHOGAIN SCALP SERUM 75ML", "Cartons & Labels"), { type: "Insert", kind: "Printed" });
  assert.deepEqual(c("S_BOX 19_3PLY ANAROOT SERUM (28*28*12", "Cartons & Labels"), { type: "Box", kind: "Printed" });
  assert.deepEqual(c("HOLOGRAM XYZ", "Others"), { type: "Hologram", kind: "Printed" });
});
test("unprinted", () => {
  assert.deepEqual(c("BOTTLE FLIPTOP WHITE BOTTLE 50ML"), { type: "Bottle", kind: "Unprinted" });
  assert.deepEqual(c("50ml PET MILKY SLEEK WHITE BOTTLE"), { type: "Bottle", kind: "Unprinted" });
  assert.deepEqual(c("15ML UNDER EYE ROLL ON BOTTLE WHITE WITH STEEL BALL+CLEAR CAP"), { type: "Bottle", kind: "Unprinted" });
  assert.deepEqual(c("PUMP 24/410 ON OFF DISPENSER"), { type: "Pump", kind: "Unprinted" });
  assert.deepEqual(c("PLUG WHITE 50/100 gm for PP JAR"), { type: "Plug", kind: "Unprinted" });
  assert.deepEqual(c("PRODUCT TRAY C ULTRA VITAMIN C SERUM 15ML", "Others"), { type: "Tray", kind: "Unprinted" });
});
test("foil lids and brushes", () => {
  assert.deepEqual(c("ALUMINIUM FOILS LIDS 65MM DIA VH"), { type: "Lid", kind: "Unprinted" });
  assert.deepEqual(c("OCTOBRUSH"), { type: "Brush", kind: "Unprinted" });
});
test("not packing", () => {
  assert.equal(c("FORMULA- SUNSCREEN SPF 50+ NANOGEL", "Others"), null);
  assert.equal(c("TRANSCUTOL-P", "Others"), null);
  assert.equal(c("CAPRYLIC GLYCERIDE", "Others"), null);
  assert.equal(c("WATER 10 LITRE", "Packing Materials"), null);
});
test("dedupe by name", () => {
  const r = buildMaterials([{ name: "CARTON A 20GM", item_type: "Cartons & Labels" }, { name: "carton  a 20gm", item_type: "Cartons & Labels", unit: "Pcs" }, { name: "RAW", item_type: "Others" }]);
  assert.equal(r.rows.length, 1); assert.equal(r.skipped, 1);
});
