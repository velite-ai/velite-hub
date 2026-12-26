import test from "node:test";
import assert from "node:assert/strict";
import { kgPerPiece, piecesFromKg, kgFromPieces, division, yieldOf, motherWarnings } from "../src/lib/prodMother.js";

test("kg per piece from the pack size, with density for ml only", () => {
  assert.equal(kgPerPiece("50G", 0.9), 0.05); assert.equal(kgPerPiece("100ML", null), 0.1);
  assert.ok(Math.abs(kgPerPiece("100 ml", 0.98) - 0.098) < 1e-9); assert.equal(kgPerPiece("1 KG"), 1); assert.equal(kgPerPiece("1L", 1.1), 1.1); assert.equal(kgPerPiece("Box"), null); assert.equal(kgPerPiece("30"), null);
});
test("kg and pieces both ways", () => {
  assert.equal(piecesFromKg(300, "100ML", null), 3000); assert.equal(piecesFromKg(98, "100ML", 0.98), 1000); assert.equal(piecesFromKg("", "100ML"), null);
  assert.equal(kgFromPieces(2400, "50G"), 120); assert.equal(kgFromPieces(1000, "?"), null);
});
test("division leaves cancelled brands out", () => {
  assert.deepEqual(division(500, [{ kg: 300 }, { kg: "120" }, { kg: 50, status: "cancelled" }]), { used: 420, left: 80, over: false }); assert.equal(division(100, [{ kg: 101 }]).over, true);
});
test("yield adds up to the bulk made", () => {
  assert.equal(yieldOf({ actual_kg: null }), null);
  assert.deepEqual(yieldOf({ actual_kg: 495, samples_kg: 1, loss_kg: 2, children: [{ status: "filled", bulk_kg: 298.5 }, { status: "filled", bulk_kg: 119 }, { status: "planned", bulk_kg: null }] }), { made: 495, filled: 417.5, samples: 1, loss: 2, balance: 74.5, pct: 84.3 });
});
test("warnings", () => {
  const now = Date.parse("2026-12-20T10:00:00Z"), base = { firm_id: "VH", batch_kg: 500, status: "done", actual_kg: 495, finished_at: "2026-12-10T10:00:00Z", hold_days: 7, children: [{ status: "planned", kg: 300 }] };
  assert.match(motherWarnings(base, "released", now).join(), /10 days old/);
  assert.match(motherWarnings({ ...base, hold_days: 11 }, "released", now).join(), /ends in 1 day$/);
  assert.deepEqual(motherWarnings({ ...base, hold_days: null }, "released", now), []);
  assert.deepEqual(motherWarnings({ ...base, closed_at: "x" }, "rejected", now), []);
  assert.match(motherWarnings({ ...base, hold_days: null, children: [{ status: "filled", kg: 500, bulk_kg: 500 }] }, "awaiting_qc", now).join("|"), /5 kg too much.*not released the bulk/);
  assert.match(motherWarnings({ status: "planned", batch_kg: 500, machine: { name: "M1", capacity_kg: 300 }, children: [{ status: "planned", kg: 600 }] }, null, now).join("|"), /capacity of M1.*need 600 kg/);
  assert.match(motherWarnings({ firm_id: "VP", batch_no: "V-050", mfg: "2027-01-01", series_year: 2026, status: "planned", batch_kg: 1, children: [] }, null, now).join(), /V-050 belongs to 2026/);
});
