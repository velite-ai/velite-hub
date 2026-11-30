// Run with: node tests/reg-watch.test.mjs
import assert from "node:assert/strict";
import { cdscoDate, parseCdscoTable, classify, docNumber, docType, fingerprint } from "../supabase/functions/reg-watch/parsers.js";

assert.equal(cdscoDate("2026-Nov-11"), "2026-11-11"); assert.equal(cdscoDate("2026-Dec-5"), "2026-12-05"); assert.equal(cdscoDate("garbage"), null);

// rows as CDSCO prints them (read 28 Nov 2026)
const html = `<table><tr><th>S.no</th><th>Title</th><th>Release Date</th><th>Download Pdf</th><th>Pdf Size</th></tr>
<tr><td>1</td>
<td>Cancellation of  Import permission - 374/10, Registration certificate- SVH-I granted for purified TT  &amp; Bordetella of M/s Sanofi Healthcare India Private</td>
<td>2026-Nov-11</td>
<td><a href='/opencms/opencms/system/modules/CDSCO.WEB/elements/download_file_division.jsp?num_id=MTQ4NTE='><i class="fa fa-file-pdf-o"></i></a></td>
<td>620 KB</td></tr>
<tr><td>2</td><td>2026.11.06 G.S.R. 985(E)_Draft Notification regarding amendment in Schedule M of the Drugs Rules, 1945</td><td>2026-Nov-06</td>
<td><a href='/opencms/opencms/system/modules/CDSCO.WEB/elements/download_file_division.jsp?num_id=MTQ4ODc='></a></td><td>476 KB</td></tr>
<tr><td>3</td><td>Appointment of Central Compounding Authority Order</td><td>2026-Oct-28</td><td><a href='/a?num_id=X'></a></td><td>93 KB</td></tr>
<tr><td>4</td><td>broken row without a date</td><td></td><td></td><td></td></tr></table>`;
const items = parseCdscoTable(html);
assert.equal(items.length, 3);
assert.equal(items[0].date, "2026-11-11"); assert.ok(items[0].title.includes("& Bordetella")); assert.equal(items[0].url, "https://cdsco.gov.in/opencms/opencms/system/modules/CDSCO.WEB/elements/download_file_division.jsp?num_id=MTQ4NTE=");

// what matters to Velite
const gsr = classify(items[1].title);
assert.equal(gsr.relevance, "high"); assert.equal(gsr.docType, "draft"); assert.equal(gsr.docNo, "G.S.R. 985(E)");
assert.ok(gsr.tags.includes("GMP (Schedule M)")); assert.ok(gsr.firms.includes("VP"));
assert.ok(["none", "low"].includes(classify(items[0].title).relevance));   // one company import permission: not Velite concern
assert.equal(classify(items[2].title).relevance === "none" || classify(items[2].title).relevance === "low", true);
const cos = classify("Misleading or false claims of the product FatX solution registered under Cosmetics Rules");
assert.equal(cos.relevance, "high"); assert.deepEqual(cos.firms.includes("VH"), true);
assert.equal(classify("Draft notification: sunscreen products and UV filters under Cosmetics Rules, 2020").relevance, "high");
assert.equal(classify("Notification regarding Indian Standard IS 19685 for sunscreen").relevance, "high");
assert.equal(classify("Holiday list 2027").relevance, "none");
assert.equal(docType("Circular regarding online application for post approval changes"), "circular");
assert.equal(docNumber("S.O. 6380(E)_Notification of Government Analysts"), "S.O. 6380(E)");

// same notice twice gives the same key; a different one does not
assert.equal(fingerprint("cdsco_gaz", items[1]), fingerprint("cdsco_gaz", { ...items[1] }));
assert.notEqual(fingerprint("cdsco_gaz", items[1]), fingerprint("cdsco_gaz", items[0]));
console.log("reg-watch tests passed");
