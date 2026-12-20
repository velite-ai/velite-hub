import test from "node:test"; import assert from "node:assert/strict";
import { summarise, rowVariance, downtimeByReason, hm } from "../src/lib/prodReport.js";
const rows = [
  { floor: "ground", status: "done", planned_kg: 100, output_kg: 96, downtime_min: 30 },
  { floor: "ground", status: "in_progress", planned_kg: 50, downtime_min: 0 },
  { floor: "first", status: "cancelled", planned_kg: 80 },
  { floor: "first", status: "planned", planned_kg: 40, downtime_min: 0 },
];
test("summary", () => { const s = summarise(rows); assert.equal(s.ground.batches, 2); assert.equal(s.ground.done, 1); assert.equal(s.ground.yieldPct, 96); assert.equal(s.first.cancelled, 1); assert.equal(s.all.plannedKg, 190); assert.equal(s.all.downtime, 30); assert.equal(s.all.donePct, 33); });
test("variance", () => { assert.equal(rowVariance(rows[0]), -4); assert.equal(rowVariance(rows[1]), null); });
test("reasons", () => { assert.deepEqual(downtimeByReason([{ reason: "power_cut", minutes: 10 }, { reason: "breakdown", minutes: 40 }, { reason: "power_cut", minutes: 5 }]), [["breakdown", 40], ["power_cut", 15]]); });
test("hm", () => { assert.equal(hm(45), "45 min"); assert.equal(hm(135), "2 h 15 min"); });
import { packReconcile } from "../src/lib/prodReport.js";
test("pack reconcile", () => {
  const r = packReconcile({ bulk_kg: 100, unit_size: 50, target_pcs: 2000 }, [{ kind: "filled", qty: 1900 }, { kind: "packed", qty: 1800 }, { kind: "rejected", qty: 20 }, { kind: "leftover_kg", qty: 3 }]);
  assert.equal(r.used, 97); assert.equal(r.expected, 95); assert.equal(r.loss, 2); assert.equal(r.lossPct, 2.1); assert.equal(r.pctTarget, 90);
  assert.equal(packReconcile({ target_pcs: 10 }, []).loss, null);
});
import { summarisePack } from "../src/lib/prodReport.js";
test("pack summary", () => { const s = summarisePack([{ status: "done", target_pcs: 1000, filled: 1000, packed: 900, rejected: 20 }, { status: "cancelled", target_pcs: 500 }, { status: "planned", target_pcs: 500 }]); assert.equal(s.jobs, 2); assert.equal(s.target, 1500); assert.equal(s.packedPct, 60); assert.equal(s.rejectPct, 2); assert.equal(s.cancelled, 1); });
