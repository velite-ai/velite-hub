// Run with: node tests/shipment.test.mjs
import assert from "node:assert/strict";
import { packLines, boxGroups, totals, preflight, repeatedLines } from "../src/lib/shipment.js";

// Real shipment EX65 (Nuderma, Oct 2026): 1000 pcs, 72 per carton, 2.2 / 8.9 kg, part carton typed as 2.0 / 8.0
const ex65 = packLines([{ qty: 1000, pcs_per_carton: 72, net_kg: 2.2, gross_kg: 8.9, partial_net: 2.0, partial_gross: 8.0 }]);
assert.equal(ex65.boxes, 14); assert.equal(ex65.net, 30.6); assert.equal(ex65.gross, 123.7);
assert.deepEqual([ex65.rows[0].from, ex65.rows[0].to, ex65.rows[1].from], [1, 13, 14]);
// part carton defaults in proportion when nothing is typed
const d = packLines([{ qty: 1000, pcs_per_carton: 72, net_kg: 2.2, gross_kg: 8.9 }]);
assert.equal(d.rows[1].net, 2.0); assert.equal(d.rows[1].gross, 7.9);
// two lines are numbered one after the other
const two = packLines([{ qty: 144, pcs_per_carton: 72, net_kg: 2, gross_kg: 8 }, { qty: 60, pcs_per_carton: 60, net_kg: 4, gross_kg: 5 }]);
assert.deepEqual(two.rows.map((r) => [r.from, r.to]), [[1, 2], [3, 3]]); assert.equal(two.boxes, 3);
// no carton size -> flagged, not guessed
assert.equal(packLines([{ qty: 10 }]).rows[0].unknown, true);
assert.deepEqual(totals([{ qty: 1000, rate: 145 }]), { qty: 1000, amount: 145000 });

// The EX157-style case: 2400 soaps in 20 cartons of 120, then two batches (60 + 40) that fill ONE carton together
const soap = { net_kg: 9, gross_kg: 10.88, pcs_per_carton: 120 };
const sh = packLines([{ ...soap, qty: 2400 }, { ...soap, qty: 60 }, { ...soap, qty: 40, shares_box: true }]);
assert.equal(sh.boxes, 21);                                              // 20 full + 1 shared carton, not 22
assert.deepEqual(sh.rows.map((r) => [r.from, r.to]), [[1, 20], [21, 21], [21, 21]]);
assert.equal(sh.rows[2].shared, true); assert.equal(sh.rows[2].boxes, 0);
assert.equal(sh.net, r1(180 + 4.5 + 3)); assert.equal(sh.gross, r1(217.6 + 5.4 + 3.6));  // each batch carries its own part weight
const g = boxGroups(sh);
assert.equal(g.length, 2); assert.equal(g[1].qty, 100); assert.equal(g[1].perBox, 100); assert.equal(g[1].members.length, 2);
assert.equal(g[1].net, 7.5); assert.equal(g[1].gross, 9);
// typed weights for a part win; weights of the shared part can be typed too
const t = packLines([{ ...soap, qty: 60, partial_net: 4.4, partial_gross: 5.3 }, { ...soap, qty: 40, shares_box: true, partial_net: 3.1, partial_gross: 3.7 }]);
assert.equal(t.boxes, 1); assert.equal(t.net, 7.5); assert.equal(t.gross, 9);
// the first line cannot share (nothing above it), and a line without the flag still makes its own box
assert.equal(packLines([{ ...soap, qty: 60, shares_box: true }]).boxes, 1);
assert.equal(packLines([{ ...soap, qty: 60 }, { ...soap, qty: 40 }]).boxes, 2);
// a box asked to hold more than a carton takes is warned about
const over = preflight({ ...{}, firm_id: "VH" }, [{ ...soap, name: "A", hsn: "3401", rate: 1, qty: 100 }, { ...soap, name: "A", hsn: "3401", rate: 1, qty: 100, shares_box: true }], { firm: null, party: null, country: null, today: "2026-12-05", others: [] });
assert.ok(over.some((x) => x.text.includes("Box 1 holds 200 pieces")));
function r1(n) { return Math.round(n * 10 + 1e-9) / 10; }

const firm = { id: "VH", name: "VH", iec: "1", gstin: "g", signatory_name: "S", bank: { account: "1", ifsc: "X" }, lut: { no: "L" } };
const party = { name: "P", address: "a", ids: { PAN: "1" }, usual_firm: "VH" };
const s = { firm_id: "VH", invoice_no: "EX70", invoice_date: "2026-11-20", currency: "INR", final_destination: "Kathmandu" };
const good = { name: "A", hsn: "3304", qty: 100, rate: 10, pcs_per_carton: 50, net_kg: 1, gross_kg: 2, batch_no: "B1", mfg: "2026-10-01", exp: "2028-09-01", batch_id: "b" };
const ctx = (o = {}) => ({ firm, party, country: { party_ids: ["PAN", "EXIM"] }, today: "2026-11-25", others: [], batchState: { b: "released" }, ...o });
assert.ok(preflight(s, [good], ctx()).some((x) => x.text.includes("EXIM")));                 // missing buyer ID
assert.equal(preflight(s, [good], ctx({ country: { party_ids: ["PAN"] } })).filter((x) => x.level === "error").length, 0);
assert.ok(preflight(s, [good], ctx({ country: { party_ids: [] }, batchState: { b: "awaiting_qc" } })).some((x) => x.text.includes("not released")));
assert.ok(preflight(s, [{ ...good, exp: "2027-03-01" }], ctx({ country: { party_ids: [] } })).some((x) => x.level === "warn" && x.text.includes("shelf life")));
assert.ok(preflight(s, [{ ...good, exp: "2026-10-01" }], ctx({ country: { party_ids: [] } })).some((x) => x.text.includes("expired")));
assert.ok(preflight({ ...s, currency: "USD" }, [good], ctx({ country: { party_ids: [] } })).some((x) => x.text.includes("exchange rate")));
assert.ok(preflight(s, [good], ctx({ country: { party_ids: [] }, others: [{ firm_id: "VH", invoice_no: "ex70" }] })).some((x) => x.text.includes("already used")));
// EX163: the 19-piece part carton came out as a second line of the same 3019 pieces: 264 boxes instead of 105, invoice overstated
const ac = { name: "ACNEMIST GEL 100G", hsn: "33049930", batch_no: "571", rate: 52.5 };
const dup = [{ ...ac, qty: 3019, pcs_per_carton: 40, net_kg: 4, gross_kg: 7 }, { ...ac, qty: 3019, pcs_per_carton: 19, net_kg: 1.9, gross_kg: 3.3 }];
assert.equal(packLines(dup).boxes, 75 + 1 + 158 + 1);
assert.equal(packLines([dup[0]]).boxes, 76);                                  // one line already makes 75 full boxes + the 19-piece part carton
const pre = preflight(s, dup, ctx());
assert.ok(pre.some((x) => x.level === "error" && x.text.includes("Lines 1 and 2") && x.text.includes("copied line")));
assert.ok(!preflight(s, [dup[0]], ctx()).some((x) => x.text.includes("copied line")));
assert.deepEqual(repeatedLines(dup).map((r) => [r.first, r.second, r.identical]), [[0, 1, true]]);
// same product and batch but a different quantity: a warning, not an error; a different batch: nothing
const warnOnly = preflight(s, [dup[0], { ...dup[1], qty: 19 }], ctx());
assert.ok(warnOnly.some((x) => x.level === "warn" && x.text.includes("Lines 1 and 2")) && !warnOnly.some((x) => x.text.includes("copied line")));
assert.ok(!preflight(s, [dup[0], { ...dup[1], batch_no: "572" }], ctx()).some((x) => x.text.includes("Lines 1 and 2")));
console.log("shipment tests passed");
