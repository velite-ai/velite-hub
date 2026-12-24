// Was a consignment's paperwork sent to the party? Pure functions.
import { SHARE_FROM } from "./sentDocs.js";
const clean = (v) => String(v ?? "").trim();
const has = (text, v) => { const c = clean(v); return c.length >= 4 && new RegExp(`(^|[^A-Za-z0-9])${c.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")}($|[^A-Za-z0-9])`, "i").test(String(text || "")); };
const latest = (rows) => rows.reduce((m, r) => (!m || r.at > m.at ? r : m), null);
// sent from the consignment itself, or from the full order in a message that names this consignment's LR or invoice number
export function sentState(entry, orderIds, mails, was) {
  const ids = new Set(orderIds), pick = (rows, at) => latest(rows.flatMap((m) => {
    if (m.entry_id) return m.entry_id === entry.id ? [{ at: m[at], own: true }] : [];
    return ids.has(m.order_id) && (has(m.body, entry.lr_no) || has(m.body, entry.ref_no)) ? [{ at: m[at], own: false }] : []; }));
  const email = pick(mails.filter((m) => m.status === "sent"), "sent_at"), whatsapp = pick(was.filter((m) => m.direction === "out" && m.status !== "failed"), "created_at");
  return { email, whatsapp, any: !!(email || whatsapp) };
}
export const orderIdsOf = (entry, lines) => { const l = lines.filter((x) => x.entry_id === entry.id).map((x) => x.order_id); return l.length ? l : entry.tpo_order_id ? [entry.tpo_order_id] : []; };
// third-party consignments that have left but whose party got nothing from the Hub
export const notSent = (entries, lines, mails, was, from = SHARE_FROM) => entries.filter((e) => e.source === "tp" && !e.cancelled_at && e.dispatched_on && e.dispatched_on >= from && !sentState(e, orderIdsOf(e, lines), mails, was).any).sort((a, b) => String(b.dispatched_on).localeCompare(String(a.dispatched_on)));
