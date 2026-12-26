import test from "node:test"; import assert from "node:assert/strict";
import { likeness, suggestBom, monthEnd, toQuery, logCsv } from "../src/lib/prodLog.js";
const bom = [["A", "PHOTOCROSS NANO GEL 50 SPF 50GM"], ["B", "PHOTOCROSS TOTAL NANOGEL SUNSCREEN 50GM"], ["C", "TRICHOGROW SHAMPOO 150ML"], ["D", "ACNECAV GEL 15GM"], ["E", "REROOT GEL 10GM"]].map(([code, name]) => ({ code, name, vh: true, vp: false }));
test("misspelt and reordered names find their BOM product", () => {
  assert.equal(suggestBom("TRICHOGROW SHMAPOO 150ML", "VH", bom)[0].code, "C");
  assert.equal(suggestBom("PHOTOCROSS NANOGEL SPF 50 50G", "VH", bom)[0].code, "A");
});
test("another brand, or the other company, is not offered", () => {
  assert.deepEqual(suggestBom("CLARIDO GEL 15GM", "VH", bom), []); assert.deepEqual(suggestBom("TRICHOGROW SHAMPOO 150ML", "VP", bom), []);
  assert.equal(suggestBom("X GEL 5G", "VP", [{ code: "Z", name: "X GEL", vh: false, vp: false }]).length, 1);
});
test("likeness", () => { assert.equal(likeness("abc", "abc"), 1); assert.equal(likeness("", "abc"), 0); assert.equal(likeness("ab", "cd"), 0); });
test("months", () => { assert.equal(monthEnd("2028-02"), "2028-02-29"); assert.equal(monthEnd("2026-12"), "2026-12-31"); assert.equal(monthEnd(""), ""); });
test("a chosen raw material replaces the typed text", () => {
  const f = { q: " a ", in: "all", ing: "glyc", rm: { id: "RM2" }, firm: "", from: "2026-01", to: "2026-02", stage: "", made: true, party: "", view: "batches" };
  assert.deepEqual(toQuery(f), { q: "a", in: "all", ing: "", rm: "RM2", firm: "", from: "2026-01-01", to: "2026-02-28", stage: "", src: "made", party: "", view: "batches" });
});
test("csv has one column per heading", () => {
  for (const [res, view] of [[{ rows: [{ firm: "VH", batch_no: "1", src: "batch", mfg: "2026-01-01" }] }, "batches"], [{ rows: [{ ing_src: "bom" }], unknown: 0 }, "batches"], [{ products: [{ firm: "VP" }], unknown: 2 }, "products"]]) { const c = logCsv(res, view); assert.equal(c[0].length, c[1].length); }
});
