// Regulatory watch: reading official notice pages, and judging which notices matter to Velite. Pure functions, no network.

import { fixText } from "./text.js";

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const clean = (s) => fixText(decode(String(s || "").replace(/<[^>]+>/g, " ")));

// "2026-Nov-20" -> "2026-11-20"
export function cdscoDate(s) {
  const m = /^(\d{4})-([A-Za-z]{3})-(\d{1,2})$/.exec(String(s || "").trim());
  if (!m || !MONTHS[m[2].toLowerCase()]) return null;
  return `${m[1]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

// CDSCO notice tables: S.no | Title | Release Date | Download (pdf link) | Size
export function parseCdscoTable(html, base = "https://cdsco.gov.in") {
  const out = [];
  for (const row of String(html || "").match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    const cells = row.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (cells.length < 4) continue;
    const title = clean(cells[1]); const date = cdscoDate(clean(cells[2]));
    const href = /href=['"]([^'"]+)['"]/i.exec(cells[3]);
    if (!title || !date) continue;
    out.push({ title, date, url: href ? new URL(decode(href[1]), base).toString() : null, size: clean(cells[4] || "") || null });
  }
  return out;
}

// "25/11/2026" -> "2026-11-25"
export function dgftDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || "").trim());
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

// DGFT lists (notifications, public notices, circulars, trade notices): Sl.No. | Number | Year | Description | Date, with the pdf link in the row
export function parseDgftTable(html, base = "https://www.dgft.gov.in") {
  const out = [];
  for (const row of String(html || "").match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    const cells = row.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || [];
    if (cells.length < 5) continue;
    const number = clean(cells[1]), desc = clean(cells[3]), date = dgftDate(clean(cells[4]));
    if (!desc || !date) continue;
    const href = /href=['"]([^'"]+)['"]/i.exec(row);
    let url = null; try { url = href ? new URL(decode(href[1]).trim(), base).toString() : null; } catch { url = null; }
    out.push({ title: number ? `${number}: ${desc}` : desc, number: number || null, date, url, size: null });
  }
  return out;
}

// Gazette numbers in a title: "G.S.R. 985(E)", "S.O. 6380(E)"
export function docNumber(title) {
  const m = /\b(G\.?S\.?R\.?\s*\d+\s*\(E\)|S\.?O\.?\s*\d+\s*\(E\)|F\.?\s*No\.?\s*[\w./-]{4,40})/i.exec(String(title || ""));
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

export function docType(title) {
  const t = String(title || "");
  if (/(^|[^a-z])draft([^a-z]|$)/i.test(t)) return "draft";   // "_Draft" counts: underscore is not a word break
  if (/\bG\.?S\.?R\.?\s*\d+|\bS\.?O\.?\s*\d+|gazette/i.test(t)) return "gazette";
  if (/(^|[^a-z])circular([^a-z]|$)/i.test(t)) return "circular";
  if (/\bpublic notice\b|\bnotice\b/i.test(t)) return "notice";
  return "other";
}

// What Velite makes decides what matters: drugs (Velite Pharmaceuticals), cosmetics (Velite Healthcare), drug sales / export (Velite India).
const RULES = [
  // [pattern, weight, tag, firms]
  [/cosmetic/i, 3, "Cosmetics", ["VH"]],
  [/sun\s?screen|\bspf\b|uv filter/i, 3, "Sunscreen / UV filters", ["VH"]],
  [/schedule\s*m-?ii|\bcos-\d|form\s*cos|cosmetics rules/i, 3, "Cosmetics rules", ["VH"]],
  [/schedule\s*m\b|good manufacturing|\bgmp\b/i, 3, "GMP (Schedule M)", ["VP", "VH"]],
  [/drugs and cosmetics|drugs rules|drugs\s*&\s*cosmetics/i, 2.5, "Drugs & Cosmetics Act / Rules", ["VP", "VH", "VI"]],
  [/manufactur\w*\s+licen|loan licen|licen[cs]e\s+(fee|retention)|retention (fee|of licen)|form\s*(24|25|28)\b/i, 2.5, "Manufacturing licence", ["VP", "VH"]],
  [/sale licen|wholesale|retail licen|form\s*(20|21)\b/i, 2, "Sale licence", ["VI"]],
  [/\bdpco\b|\bnppa\b|price control|ceiling price|essential medicines|\bnlem\b/i, 2.5, "Drug pricing (NPPA / DPCO)", ["VP"]],
  [/legal metrology|packaged commodit|labell?ing|label\b/i, 2, "Labelling / Legal Metrology", ["VP", "VH", "VI"]],
  [/misleading|false claim|spurious|misbrand|adulterat|not of standard quality|\bnsq\b/i, 2, "Quality / claims enforcement", ["VP", "VH"]],
  [/ingredient|preservative|colou?r(ant)?|prohibit|\bban(ned)?\b|restrict/i, 1.5, "Ingredients / bans", ["VP", "VH"]],
  [/fixed[- ]dose combination|\bfdc\b|antimicrobial|antibiotic/i, 1.5, "Drug formulations", ["VP"]],
  [/export|import(?!\s+permission)|\bno objection\b|\bnoc\b|certificate of pharmaceutical|\bcopp\b|free sale/i, 1.5, "Export / import", ["VI", "VH", "VP"]],
  [/\bbis\b|indian standard|\bis\s*\d{3,6}\b|quality control order|\bqco\b/i, 2, "BIS standards", ["VH"]],
  [/\bepr\b|plastic|packaging waste|extended producer/i, 1.5, "Packaging / EPR", ["VP", "VH"]],
  [/sugam|online (application|portal)|post approval change|\bpac\b/i, 1, "CDSCO portal / process", ["VP", "VH", "VI"]],
  [/testing laborator|drug testing|\bnabl\b/i, 1, "Testing laboratories", ["VP", "VH"]],
  // foreign trade policy (DGFT)
  [/export promotion|\bepm\b|niryat|rodtep|rosctl|advance authori[sz]ation|export obligation|duty drawback|\bepcg\b|\bmeis\b|\biec\b|import export code|certificate of origin|\bfta\b|free trade agreement|\bcepa\b|\becta\b|\bnsws?\b/i, 2, "Export schemes / trade policy", ["VI", "VH", "VP"]],
  [/\b(3003|3004|3303|3304|3305|3307|3401|3402)\b|chapter\s*(30|33)\b|pharmaceutical|medicament|perfumery/i, 3, "Pharma / cosmetics trade codes", ["VP", "VH", "VI"]],
];
// Notices that are about one company or an internal appointment are rarely Velite's concern
const QUIET = [/\b(sugar|rice|wheat|onion|cotton|jute|tea|coffee|silver|gold|diamonds?|meat|halal|fish|steel|petroleum|crude|fertili[sz]er|urea|sandalwood|coal|lithium|batter(y|ies)|garlic|pulses|edible oil|millets?)\b/i, /cancellation of\s+(import )?permission|cancellation of registration/i, /\bm\/s\b/i, /appointment of|nomination of|onboarding|hospitality|officers of cdsco|capacity building|hrms|sla office/i];

// opts.skipTags: tags not to count for this source (DGFT titles nearly all say "export" or "import", which says nothing about Velite)
export function classify(title, opts = {}) {
  const t = String(title || ""); let score = 0; const tags = new Set(); const firms = new Set(); const skip = new Set(opts.skipTags || []);
  for (const [re, w, tag, fs] of RULES) if (!skip.has(tag) && re.test(t)) { score += w; tags.add(tag); fs.forEach((f) => firms.add(f)); }
  const quiet = QUIET.some((re) => re.test(t));
  if (quiet && score < 4) score = Math.min(score, 0.9);
  const relevance = score >= 3 ? "high" : score >= 1.5 ? "medium" : score > 0 ? "low" : "none";
  return { relevance, score, tags: [...tags], firms: [...firms].sort(), docType: docType(t), docNo: docNumber(t) };
}

// BIS draft standards: the title says what the standard is about; the committee name helps. Nearly every BIS title mentions an IS number, "labelling" or a bottle,
// so those generic words are not counted. Rules on the title and on the committee name are kept apart.
const BIS_SKIP = ["Export / import", "Labelling / Legal Metrology", "Packaging / EPR", "BIS standards", "Ingredients / bans"];
const BIS_TITLE_RULES = [
  [/soap|detergent|surface[- ]active|shampoo|hair (oil|dye|colou?r|care|conditioner)|skin (care|cream|lotion|cleanser)|toothpaste|perfum|essential oil|\btalc\b|petroleum jelly|emollient|cosmetic|sunscreen|lipstick|lip balm|nail (polish|enamel|varnish|lacquer)/i, 3, "Personal care / cosmetics standard", ["VH"]],
  [/packag|closure|laminat/i, 1.5, "Packaging", ["VP", "VH"]],
  [/pharmaceutical|\bdrugs?\b/i, 1.5, "Pharma", ["VP"]],
  [/ayurved|unani|siddha|homoeopath|herbal|botanical|ayush/i, 1, "AYUSH / herbal", ["VH", "VP"]],
];
const BIS_COMMITTEE_RULES = [
  [/soap|detergent|cosmetic|perfum/i, 3, "Personal care / cosmetics standard", ["VH"]],
  [/fragrance|flavour/i, 1.5, "Fragrance / essential oils", ["VH"]],
  [/plastics/i, 1.5, "Packaging", ["VP", "VH"]],
  [/ayurved|unani|siddha|homoeopath|ayush/i, 1, "AYUSH / herbal", ["VH", "VP"]],
];
export function classifyBis(title, committee = "") {
  const base = classify(title, { skipTags: BIS_SKIP });
  let score = base.score; const tags = new Set(base.tags); const firms = new Set(base.firms);
  const apply = (rules, text) => { for (const [re, w, tag, fs] of rules) if (re.test(text) && !tags.has(tag)) { score += w; tags.add(tag); fs.forEach((f) => firms.add(f)); } };
  apply(BIS_TITLE_RULES, String(title || "")); apply(BIS_COMMITTEE_RULES, String(committee || ""));
  const relevance = score >= 3 ? "high" : score >= 1.5 ? "medium" : score > 0 ? "low" : "none";
  return { relevance, score, tags: [...tags], firms: [...firms].sort() };
}

// Same notice read twice must give the same key
export function fingerprint(sourceId, item) {
  const norm = String(item.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 160);
  const id = /num_id=([^&]+)/.exec(item.url || "")?.[1] || "";
  return `${sourceId}|${item.date}|${id}|${norm}`;
}
