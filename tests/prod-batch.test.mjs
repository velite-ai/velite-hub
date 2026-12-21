import test from "node:test";
import assert from "node:assert/strict";
import { phState, tickProgress, checkFinish, recordHtml } from "../src/lib/prodBatch.js";

test("pH state: in range, out of range, nothing to compare", () => {
  assert.equal(phState(5.5, 5, 6), "ok");
  assert.equal(phState(5, 5, 6), "ok");
  assert.equal(phState(6.01, 5, 6), "out");
  assert.equal(phState(4.9, 5, 6), "out");
  assert.equal(phState(5.5, null, null), null);
  assert.equal(phState(null, 5, 6), null);
  assert.equal(phState("", 5, 6), null);
});

test("tick progress counts dispensed, added and lines still missing a tick", () => {
  const lines = [{ dispensed_at: "x", added_at: "y" }, { dispensed_at: "x" }, {}];
  assert.deepEqual(tickProgress(lines), { total: 3, dispensed: 2, added: 1, missing: 2 });
  assert.deepEqual(tickProgress(null), { total: 0, dispensed: 0, added: 0, missing: 0 });
});

test("finish form: room temperature, humidity and pH needed; batch temperature and kg optional", () => {
  const ok = { room: "24", humidity: "55", ph: "5.6", batchTemp: "", actualKg: "", reason: "" };
  const r = checkFinish(ok, 0);
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, { room: 24, humidity: 55, ph: 5.6, batchTemp: null, actualKg: null, reason: null });
  assert.equal(checkFinish({ ...ok, room: "" }, 0).ok, false);
  assert.equal(checkFinish({ ...ok, humidity: "120" }, 0).ok, false);
  assert.equal(checkFinish({ ...ok, ph: "15" }, 0).ok, false);
  assert.equal(checkFinish({ ...ok, ph: "abc" }, 0).ok, false);
  assert.equal(checkFinish({ ...ok, actualKg: "0" }, 0).ok, false);
  assert.equal(checkFinish({ ...ok, batchTemp: "70", actualKg: "11.6" }, 0).values.batchTemp, 70);
});

test("finish form: unticked ingredients need a reason", () => {
  const f = { room: "24", humidity: "55", ph: "5.6", batchTemp: "", actualKg: "", reason: "  " };
  assert.equal(checkFinish(f, 2).ok, false);
  const r = checkFinish({ ...f, reason: "Weighed but forgot to tick" }, 2);
  assert.equal(r.ok, true);
  assert.equal(r.values.reason, "Weighed but forgot to tick");
});

test("batch record escapes everything and shows the warning", () => {
  const b = { name: "<b>Serum</b>", kind: "velite", batch_kg: 12, version: 1, plan_date: "2026-12-21", status: "done", ph_min: 5, ph_max: 6, final_ph: 7, room_temp: 24, humidity: 60,
    lines: [{ sr: 1, ingredient: "<script>x</script>", qty: 1.2, dispensed_at: "2026-12-21T05:00:00Z", dispensed_by: "A & B", dispensed_kg: 1.2, lot: "L<1>", added_at: "2026-12-21T05:30:00Z", added_by: "C" }],
    entries: [{ at: "2026-12-21T06:00:00Z", by_name: "Shiwani", entry: { type: "note", text: "foam <img src=x onerror=1>" } }, { at: "2026-12-21T06:00:00Z", by_name: "S", entry: { type: "output", kg: 3 } }] };
  const html = recordHtml(b);
  assert.ok(!html.includes("<script>x"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("A &amp; B"));
  assert.ok(html.includes("outside the allowed range"));
  assert.ok(html.includes("Dispensed 1 of 1"));
  assert.ok(!html.includes(">3<"));
});

test("batch record groups ingredients under their phases", () => {
  const b = { name: "S", batch_kg: 1, version: 1, plan_date: "2026-12-21", status: "done", phases: [{ id: "A", name: "Water <phase>", note: "heat" }],
    lines: [{ sr: 1, ingredient: "Water", qty: 1, phase: "A" }, { sr: 2, ingredient: "Loose", qty: 1 }], entries: [] };
  const html = recordHtml(b);
  assert.ok(html.includes("Phase A — Water &lt;phase&gt; · heat"));
  assert.ok(html.includes(">Other<"));
});

test("batch record includes the SOP, escaped, with ticked steps", () => {
  const b = { name: "S", batch_kg: 1, version: 1, plan_date: "2026-12-21", status: "done", phases: [{ id: "A", name: "Water" }], lines: [], entries: [],
    sop: { revision: 2, approved_by: "Sangeeta <x>", steps: [{ n: 1, phase: "", text: "Clean <b>vessel</b>" }, { n: 2, phase: "A", text: "Heat", done_at: "2026-12-21T05:00:00Z", done_by: "Shiwani" }] } };
  const html = recordHtml(b);
  assert.ok(html.includes("SOP (revision 2, approved by Sangeeta &lt;x&gt;)"));
  assert.ok(html.includes("Clean &lt;b&gt;vessel&lt;/b&gt;"));
  assert.ok(html.includes("✓ Shiwani"));
  assert.ok(html.includes("Phase A — Water"));
});
