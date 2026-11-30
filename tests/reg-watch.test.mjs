// Run with: node tests/reg-watch.test.mjs
import assert from "node:assert/strict";
import { cdscoDate, parseCdscoTable, parseDgftTable, dgftDate, classify, classifyBis, docNumber, docType, fingerprint } from "../supabase/functions/reg-watch/parsers.js";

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

// DGFT lists (rows as printed on dgft.gov.in, read 30 Nov 2026)
assert.equal(dgftDate("25/11/2026"), "2026-11-25"); assert.equal(dgftDate("9/1/2027"), "2027-01-09"); assert.equal(dgftDate("31/13/2026"), null);
const dg = `<table><tr><th>Sl.No.</th><th>Number</th><th>Year</th><th>Description</th><th>Date</th></tr>
<tr><td>1</td><td>51/2026-27</td><td>2026</td><td>Amendment in import policy of raw sugar classified under Exim Code 170114 of Chapter 17 of Schedule–1 (Import Policy) of ITC (HS), 2022- reg.</td><td>25/11/2026</td><td><a href="https://content.dgft.gov.in/Website/dgftprod/fa1ec280/Notification No. 51_0001.pdf">View</a></td></tr>
<tr><td>2</td><td>35/2026-27</td><td>2026-27</td><td>Amendments Guidelines for Market Access Support under Export Promotion Mission (EPM) — Niryat Disha</td><td>17/11/2026</td><td><a href="https://content.dgft.gov.in/x/Trade.pdf">View</a></td></tr>
<tr><td>3</td><td>12/2026-27</td><td>2026-27</td><td>Export policy of cosmetics under ITC(HS) 3304 and pharmaceutical products of Chapter 30</td><td>03/10/2026</td><td><a href="/relative/file.pdf">View</a></td></tr>
<tr><td>4</td><td></td><td></td><td>no date row</td><td></td></tr></table>`;
const dgi = parseDgftTable(dg);
assert.equal(dgi.length, 3); assert.equal(dgi[0].date, "2026-11-25"); assert.equal(dgi[0].number, "51/2026-27"); assert.ok(dgi[0].title.startsWith("51/2026-27: Amendment in import policy"));
assert.ok(dgi[0].url.includes("Notification%20No.%2051_0001.pdf")); assert.equal(dgi[2].url, "https://www.dgft.gov.in/relative/file.pdf");
const trade = { skipTags: ["Export / import"] };
assert.equal(classify(dgi[0].title, trade).relevance, "none");                       // raw sugar import policy: not Velite
assert.ok(["medium", "high"].includes(classify(dgi[1].title, trade).relevance));      // export promotion scheme
assert.ok(classify(dgi[1].title, trade).tags.includes("Export schemes / trade policy"));
assert.equal(classify(dgi[2].title, trade).relevance, "high");                       // cosmetics / pharma trade codes
assert.equal(classify("Export policy of lithium battery waste", trade).relevance, "none");
assert.notEqual(fingerprint("dgft_notifications", dgi[0]), fingerprint("dgft_notifications", dgi[1]));

// BIS draft standards
assert.equal(classifyBis("Liquid Toilet Cleaner Hydrochloric Acid Based Specification Second Revision Amendment -1", "CHD 25 - Soaps, Detergents And Surface Active Agents").relevance, "high");
assert.ok(classifyBis("Cosmetics Methods of test for sunscreen products", "CHD 21").tags.includes("Personal care / cosmetics standard"));
assert.equal(classifyBis("Methods of measurement of air pollution Part 13 total fluorides in ambient air (First Revision)", "CHD 35 - Air Quality").relevance, "none");
assert.ok(["medium", "high"].includes(classifyBis("Plastic bottles for packaging of liquid products", "PCD 12").relevance));
assert.equal(classifyBis("Stone aggregates for road construction", "CED 06 - Stones").relevance, "none");
// tightened BIS rules (false positives seen on the first real run, 30 Nov 2026)
assert.equal(classifyBis("Gypsum Plaster, Concrete and Products — Method of Test: Part 2 Gypsum Products/Section 8 Determination of Nail Resistance", "CED 04 - Building Limes And Gypsum Products").relevance, "none");
assert.equal(classifyBis("Bottle for Sterilized Milk — Specification ( First Revision of IS 5567 )", "FAD 33 - Dairy Equipment Sectional Committee").relevance, "none");
assert.equal(classifyBis("In vitro diagnostic medical devices — Information supplied by the manufacturer (labelling) Part 3", "MHD 14 - Hospital Planning").relevance, "none");
assert.equal(classifyBis("Cultivation of Aromatic Plants — Code of Practice Part 1 Geranium (First Revision)", "PCD 18 - Fragrance And Flavour").relevance, "medium");
assert.equal(classifyBis("Moringa oleifera Lam. Stem Bark for use in traditional medicine – Specification", "AYD 05 - Siddha Sectional Committee").relevance, "low");
assert.equal(classifyBis("Thermoplastic strappings — Specification", "PCD 12 - Plastics").relevance, "medium");
assert.equal(classifyBis("Liquid hair oil — Specification (First Revision)", "CHD 25 - Soaps, Detergents And Surface Active Agents").relevance, "high");
console.log("reg-watch tests passed");
