import assert from "node:assert";
import { parseCsv, asDate } from "../src/lib/tpCsv.js";
const r = parseCsv('Company,Brand,Remarks\r\n"A, B Ltd",Gel 50G,"line1\nline2"\r\n\r\nC,"He said ""hi""",\r\n');
assert.equal(r.length, 3); assert.equal(r[1][0], "A, B Ltd"); assert.equal(r[1][2], "line1\nline2"); assert.equal(r[2][1], 'He said "hi"');
assert.equal(asDate("05/08/2026"), "2026-08-05"); assert.equal(asDate("2026-08-05T10:00"), "2026-08-05"); assert.equal(asDate("5-8-26"), "2026-08-05"); assert.equal(asDate("x"), null); assert.equal(asDate(""), null);
console.log("tp csv ok");
