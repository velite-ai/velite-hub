// "Sent documents" (Third-Party Orders): one line for each supplied order or bill, with the files that went to the party. Pure functions.
const clean = (v) => String(v ?? "").trim();
const KIND = { invoice: "Invoice", bilty: "Bilty", proof: "Proof of delivery" };
export const docLabel = (k) => KIND[k] || "File";
export const SHARE_FROM = "2026-12-12"; // sending from the Hub began on this day: older orders are not called "not shared"
const istDay = (ts) => (ts ? new Date(new Date(ts).getTime() + 330 * 60000).toISOString().slice(0, 10) : "");

// a WhatsApp message made by the Hub starts with "📎 Invoice-VH-1.pdf" when a file went with it
export function waDoc(m) {
  const name = (/^📎 ([^\n]+)/u.exec(m.body || "") || [])[1]; if (!name && !m.doc_path) return null;
  const kind = /^invoice/i.test(name || m.doc_path.split("/").pop()) ? "invoice" : "bilty";
  return { kind, name: name || docLabel(kind), path: m.doc_path || null };
}
// emails and WhatsApp messages of one record, newest first; the invoice and bilty sent on WhatsApp together count as one sending
export function sendsOf(mails, was) {
  const out = mails.filter((m) => m.status === "sent").map((m) => ({ via: "email", at: m.sent_at, by: m.sent_by_name, to: (m.to_addrs || []).join(", "), docs: (Array.isArray(m.attachments) ? m.attachments : []).map((a) => ({ kind: a.kind, name: a.name, path: a.path || null })) }));
  const w = was.filter((m) => m.direction === "out" && m.status !== "failed").sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))); let last = null;
  for (const m of w) {
    const d = waDoc(m), t = Date.parse(m.created_at);
    if (last && d && last.docs.length && last.to === m.phone && t - last.t < 120000 && !last.docs.some((x) => x.kind === d.kind)) { last.docs.push(d); last.t = t; continue; }
    last = { via: "whatsapp", at: m.created_at, t, by: m.sent_by_name, to: m.phone, docs: d ? [d] : [] }; out.push(last);
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
// the files to show: first what was sent (each file once), then files saved but not sent
export function filesOf(sends, saved) {
  const out = [], seen = new Set();
  for (const s of sends) for (const d of s.docs) { const k = d.path || `${d.kind}:${d.name}`; if (seen.has(k)) continue; seen.add(k); out.push({ ...d, sent: true }); }
  for (const [kind, path] of saved) if (path && !seen.has(path)) out.push({ kind, name: docLabel(kind), path, sent: false });
  return out;
}
export function sentDocRows({ orders, entries, lines, mails, was }) {
  const by = (list, k) => { const m = new Map(); for (const x of list) if (x[k]) { if (!m.has(x[k])) m.set(x[k], []); m.get(x[k]).push(x); } return m; };
  const mE = by(mails, "entry_id"), wE = by(was, "entry_id"), mO = by(mails.filter((m) => !m.entry_id), "order_id"), wO = by(was.filter((m) => !m.entry_id), "order_id"), lE = by(lines, "entry_id");
  const name = (o) => [clean(o?.brand_name), clean(o?.pack_size)].filter(Boolean).join(" "), oById = new Map(orders.map((o) => [o.id, o])), onBill = new Set(), rows = [];
  const add = (r, sends, saved) => { const files = filesOf(sends, saved), withDocs = sends.some((s) => s.docs.length); if (!sends.length && !files.length && !(r.supplied && r.supplied >= SHARE_FROM)) return;
    rows.push({ ...r, sends, files, shared: withDocs, date: sends[0] ? istDay(sends[0].at) : r.supplied || "" }); };
  for (const e of entries) {
    if (e.source !== "tp" || e.cancelled_at || !e.dispatched_on) continue;
    const ids = (lE.get(e.id) || []).map((l) => l.order_id); if (!ids.length && e.tpo_order_id) ids.push(e.tpo_order_id); ids.forEach((i) => onBill.add(i));
    add({ key: `e${e.id}`, bill: true, orderId: ids[0] || null, party: clean(e.party_name), product: ids.map((i) => name(oById.get(i))).filter(Boolean).join(", ") || clean(e.product), invoice: clean(e.ref_no), lr: clean(e.lr_no), transporter: clean(e.transporter), supplied: e.dispatched_on },
      sendsOf(mE.get(e.id) || [], wE.get(e.id) || []), [["invoice", e.invoice_path], ["bilty", e.bilty_path]]);
  }
  for (const o of orders) {
    if (o.deleted_at) continue;
    const m = mO.get(o.id) || [], w = wO.get(o.id) || [];
    if (onBill.has(o.id) && !m.length && !w.length && !o.invoice_path && !o.bilty_path) continue; // its bill has the line
    add({ key: `o${o.id}`, bill: false, orderId: o.id, party: clean(o.company_name), product: name(o), invoice: clean(o.invoice_no), lr: clean(o.lr_no), transporter: clean(o.transporter), supplied: o.dispatch_date || "" },
      sendsOf(m, w), [["invoice", o.invoice_path], ["bilty", o.bilty_path], ["proof", o.proof_path]]);
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.party.localeCompare(b.party));
}
export function filterSent(rows, { show = "sent", q = "", from = "", to = "" }) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => (show === "all" || (show === "sent") === r.shared) && (!from || r.date >= from) && (!to || (r.date && r.date <= to))
    && words.every((w) => `${r.party} ${r.product} ${r.invoice} ${r.lr} ${r.transporter}`.toLowerCase().includes(w)));
}
