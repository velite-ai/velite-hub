import test from "node:test"; import assert from "node:assert/strict";
import { findTrademark, suggestFrom } from "../src/lib/tpTrademark.js";
const rows = [
  { id: 1, client: "GARY PHARMACEUTICALS PRIVATE LIMITED", brand: "ANAMOIST", status: "Registered", app_no: "5254335" },
  { id: 2, client: "SAION INTERNATIONAL", brand: "EPIFLORA DARK SPOT CORRECTION SERUM", status: "Search Pending", undertaking_name: "u.pdf" },
  { id: 3, client: "OTHER CO", brand: "ANAMOIST", status: "Objected" },
  { id: 4, client: "X", brand: "GONE", status: "Registered", deleted_at: "2026-01-01" },
];
test("exact match, ignoring case and spacing", () => { assert.equal(findTrademark(rows, "Ana-Moist", "Gary Pharmaceuticals")?.rec.id, 1); });
test("two marks with the same name: the client that matches the party wins", () => { assert.equal(findTrademark(rows, "ANAMOIST", "Other Co")?.rec.id, 3); });
test("order brand carries a variant: close match needs the client to agree", () => {
  assert.equal(findTrademark(rows, "EPIFLORA DARK SPOT CORRECTION SERUM 30ML", "Saion International")?.how, "close");
  const odd = findTrademark(rows, "EPIFLORA DARK SPOT CORRECTION SERUM 30ML", "Someone Else"); // one client owns the mark: accepted, flagged
  assert.equal(odd.rec.id, 2); assert.equal(odd.clientDiffers, true);
});
test("spelling of the party differs from the client on record", () => {
  const r = [{ id: 9, client: "HAUTEUR COSMECEUTICALS OPC P.LTD", brand: "CAPIROOT", status: "Registered" }];
  const m = findTrademark(r, "CAPIROOT SHAMPOO", "DERMEDA (DR UDAY SHANKAR)/ HAUTER COSMOCEUTICALS");
  assert.equal(m.rec.id, 9); assert.equal(m.clientDiffers, true);
  assert.equal(findTrademark([{ id: 1, client: "A", brand: "ZINC" , status: "Registered"}], "ZINC GEL", "B"), null); // short mark: not distinctive
});
test("deleted and unknown marks are ignored", () => { assert.equal(findTrademark(rows, "GONE", "X"), null); assert.equal(findTrademark(rows, "NOPE", "X"), null); });
test("suggestions", () => {
  assert.deepEqual(suggestFrom(rows[0]), { registered: "Yes", affidavit: "" });
  assert.deepEqual(suggestFrom(rows[1]), { registered: "No", affidavit: "Yes" });
});
