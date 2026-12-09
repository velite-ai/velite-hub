// Looks up a brand in the Trademarks app's "Third-party Brands" list (hub_ipr_third_party).
const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const words = (s) => String(s || "").toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 2 && !["PRIVATE", "LIMITED", "PVT", "LTD", "PHARMA", "PHARMACEUTICALS", "HEALTHCARE", "LIFESCIENCES", "COSMECEUTICALS", "INTERNATIONAL", "THE", "AND"].includes(w));

// rows: hub_ipr_third_party rows (not deleted); brand: the order's brand; party: the order's party name.
// Returns { rec, how: "exact" | "close" } or null. When several marks match, the one whose client resembles the party wins.
export function findTrademark(rows, brand, party) {
  const b = norm(brand);
  if (b.length < 3) return null;
  const live = (rows || []).filter((r) => !r.deleted_at && r.brand);
  const pw = words(party);
  const clientScore = (r) => { const cw = words(r.client); return cw.length && pw.length ? cw.filter((w) => pw.includes(w)).length : 0; };
  const best = (list) => list.slice().sort((x, y) => clientScore(y) - clientScore(x) || (y.status === "Registered") - (x.status === "Registered"))[0];
  const exact = live.filter((r) => norm(r.brand) === b);
  if (exact.length) return { rec: best(exact), how: "exact", clientDiffers: clientScore(best(exact)) === 0 && pw.length > 0 && new Set(exact.map((r) => norm(r.client))).size > 1 ? true : undefined };
  // the order brand often carries a variant ("EPIFLORA DARK SPOT CORRECTION SERUM"): accept a mark that starts it, or that it starts
  const close = live.filter((r) => { const m = norm(r.brand); return m.length >= 4 && (b.startsWith(m) || m.startsWith(b)); });
  const withClient = close.filter((r) => clientScore(r) > 0);
  if (withClient.length) return { rec: best(withClient), how: "close" };
  // the party's spelling often differs from the client on record ("HAUTER COSMOCEUTICALS" / "HAUTEUR COSMECEUTICALS"):
  // when the mark is distinctive and belongs to one client only, accept it but say the client differs
  const marks = [...new Set(close.map((r) => norm(r.brand)))], clients = [...new Set(close.map((r) => norm(r.client)))];
  if (close.length && marks.length === 1 && clients.length === 1 && marks[0].length >= 5) return { rec: best(close), how: "close", clientDiffers: true };
  return null;
}

// what the Trademarks app record suggests for the order's three answers
export const suggestFrom = (rec) => ({ registered: rec?.status === "Registered" ? "Yes" : "No", affidavit: rec?.undertaking_name ? "Yes" : "" });
