import test from "node:test"; import assert from "node:assert/strict";
import { gaps, lotsFor, lotWarning, recallCsv, bulkYield, yieldTotals } from "../src/lib/prodTrace.js";
const rel = { stage: "fp", entry_date: "2026-01-01", sampling_date: "2026-01-02", qc_release_date: "2026-01-05", qc_remarks: "Approved", micro_release_date: "2026-01-09", micro_remarks: "Approved" };
const good = { made: { status: "done", ingredients: 3, dispensed: 3, no_lot: 0, is_bulk: false }, raw: [], batches: [{ id: "b", batch_no: "V-1A", status: "made", qc: rel }], orders: [{ batch_id: "b", sent: [{ date: "2026-01-10" }] }], exports: [] };
test("a complete chain has no gaps", () => assert.deepEqual(gaps(good), []));
test("sent before release, or without release, is serious", () => {
  assert.equal(gaps({ ...good, orders: [{ batch_id: "b", sent: [{ date: "2026-01-08" }] }] })[0].level, "bad");
  assert.match(gaps({ ...good, batches: [{ ...good.batches[0], qc: null }] })[0].text, /not released \(no QC entry\)/);
});
test("missing parts are named", () => {
  const g = gaps({ made: { status: "done", ingredients: 5, dispensed: 4, no_lot: 2, is_bulk: true, bulk_no: "V-1" }, bulk_qc: null, raw: [{ ingredient: "X", lot: "L", qc: [{ stage: "raw", entry_date: "2026-01-01", sampling_date: "2026-01-01", qc_remarks: "Not approved" }] }], batches: [{ id: "b", batch_no: "V-1A", status: "made", qc: rel }], orders: [], exports: [] });
  assert.equal(g.length, 5); assert.equal(g.filter((x) => x.level === "bad").length, 1);
  assert.equal(gaps({ made: null, batches: [], orders: [], exports: [] }).length, 1);
  assert.deepEqual(gaps({ ...good, orders: [], exports: [{ batch_no: "V-1A" }] }), []);
});
const lots = [{ item: "Niacinamide IP", lot: "2026IN475", stage: "raw", entry_date: "2026-01-01", sampling_date: "2026-01-02", qc_release_date: "2026-01-03", qc_remarks: "Approved" }, { item: "PVP K 30 USP 26", lot: "77", stage: "raw", entry_date: "2026-01-01", sampling_date: "2026-01-02" }, { item: "Castor Oil", lot: "CRL/11", stage: "raw", entry_date: "2026-01-01" }];
test("lots of the same raw material only", () => { assert.deepEqual(lotsFor("NIACINAMIDE", lots).map((l) => l.lot), ["2026IN475"]); assert.deepEqual(lotsFor("PVP K-30", lots).map((l) => l.lot), ["77"]); assert.deepEqual(lotsFor("Glycerin", lots), []); });
test("a lot not released gives a warning; released or unknown does not", () => { assert.match(lotWarning("x9, 77", "PVP K-30", lots), /Waiting for QC/); assert.equal(lotWarning("2026in475", "Niacinamide", lots), ""); assert.equal(lotWarning("zzz", "Niacinamide", lots), ""); assert.equal(lotWarning("", "Niacinamide", lots), ""); });
test("recall list: one row per dispatch, same width", () => { const c = recallCsv({ batches: [{ certain: true, orders: [{ brand: "A", sent: [{ date: "2026-01-01" }, { date: "2026-01-02" }] }, { brand: "B", sent: [] }] }, { certain: false, orders: [] }] }); assert.equal(c.length, 5); assert.ok(c.every((r) => r.length === c[0].length)); });
test("yield", () => { assert.deepEqual(bulkYield({ made: 495, filled: 417.5, samples: 1, loss: 2 }), { balance: 74.5, pct: 84.3, lossPct: 0.4 }); assert.equal(yieldTotals([{ made: 100, filled: 90, samples: 1, loss: 1 }, { made: 100, filled: 95, samples: 0, loss: 2 }]).pct, 92.5); assert.equal(yieldTotals([]).pct, null); });
