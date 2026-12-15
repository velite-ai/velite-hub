import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Modal } from "./ui";
import { inr, money, dmy } from "../lib/quoteRules";
import PartyMasterReview from "./PartyMasterReview";

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const hrs = (h) => h == null ? "—" : h < 1 ? "under 1 hour" : h < 48 ? `${Math.round(h)} hours` : `${(h / 24).toFixed(1)} days`;
const Card = ({ label, value, sub }) => <div style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 14px", minWidth: 150, flex: "1 1 150px" }}><div className="small-muted" style={{ fontSize: 12 }}>{label}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{value}</div>{sub && <div className="small-muted" style={{ fontSize: 12 }}>{sub}</div>}</div>;
const Bar = ({ v, max, c = "#6366f1" }) => <div style={{ background: "#eef2ff", borderRadius: 4, height: 10, width: 140 }}><div style={{ background: c, borderRadius: 4, height: 10, width: `${max ? Math.max(2, (v / max) * 100) : 0}%` }} /></div>;

// Insights for approvers: how the new Hub quotes are going, and what the Zoho history shows.
function Overview({ d, quotes }) {
  const R = d.requests.rows;
  const fresh = useMemo(() => {
    const by = (s) => R.filter((r) => r.status === s).length;
    const won = by("accepted"), lost = by("lost"), exp = by("expired"), decided = won + lost + exp;
    const toApprove = R.filter((r) => r.approved_at).map((r) => (new Date(r.approved_at) - new Date(r.created_at)) / 36e5);
    const toShare = R.filter((r) => r.approved_at && r.sent_at).map((r) => (new Date(r.sent_at) - new Date(r.approved_at)) / 36e5);
    const reasons = {}; for (const r of R) if (r.status === "lost") { const k = String(r.outcome_reason || "No reason").trim().toLowerCase(); reasons[k] = (reasons[k] || 0) + 1; }
    const lineOf = Object.fromEntries(d.lines.rows.map((l) => [l.id, l]));
    const costOf = Object.fromEntries((d.lineCosts?.rows || []).map((c) => [c.line_id, c.cost_pc]));
    const marks = d.prices.rows.filter((p) => costOf[p.line_id] > 0 && p.price > 0).map((p) => ({ up: (p.price / costOf[p.line_id] - 1) * 100, name: lineOf[p.line_id]?.product_name }));
    return { total: R.length, by, won, lost, exp, decided, conv: decided ? Math.round(won / decided * 100) : null, toApprove: median(toApprove), toShare: median(toShare), reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]),
      markAvg: marks.length ? marks.reduce((s, m) => s + m.up, 0) / marks.length : null, markN: marks.length, below40: marks.filter((m) => m.up < 40).length };
  }, [R, d.prices.rows, d.lines.rows, d.lineCosts]);

  const hist = useMemo(() => {
    const sent = quotes.filter((q) => q.status === "sent");
    const month = {}; for (const q of quotes) { const k = String(q.quote_date || "").slice(0, 7); if (!k) continue; (month[k] ||= { n: 0, sent: 0, value: 0 }).n++; if (q.status === "sent") { month[k].sent++; month[k].value += Number(q.total) || 0; } }
    const months = Object.entries(month).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).reverse();
    const cust = {}; for (const q of sent) { const k = q.customer_name || "—"; (cust[k] ||= { n: 0, value: 0 }); cust[k].n++; cust[k].value += Number(q.total) || 0; }
    const topCust = Object.entries(cust).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
    const prod = {}; for (const h of d.history) { const k = String(h.item_name || "").trim(); if (!k || !(Number(h.price) > 0)) continue; (prod[k] ||= []).push({ p: Number(h.price), d: String(h.quote_date || "") }); }
    const topProd = Object.entries(prod).sort((a, b) => b[1].length - a[1].length).slice(0, 12).map(([k, v]) => { const ps = v.map((x) => x.p), last = [...v].sort((a, b) => b.d.localeCompare(a.d))[0]; return { name: k, n: v.length, min: Math.min(...ps), med: median(ps), max: Math.max(...ps), last: last.p, lastDate: last.d }; });
    return { total: quotes.length, sent: sent.length, never: quotes.length - sent.length, value: sent.reduce((s, q) => s + (Number(q.total) || 0), 0), months, topCust, topProd };
  }, [quotes, d.history]);

  const maxM = Math.max(1, ...hist.months.map(([, m]) => m.n));
  const maxC = Math.max(1, ...hist.topCust.map(([, c]) => c.n));
  return <div style={{ display: "grid", gap: 18 }}>
    <section>
      <h4 style={{ margin: "0 0 8px" }}>Quotes made in the Hub</h4>
      {!fresh.total ? <div className="small-muted">No quote requests yet. Figures appear here as soon as the first ones are made.</div> : <>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Card label="Requests" value={fresh.total} sub={`${fresh.by("requested")} waiting for a price`} />
          <Card label="Shared with parties" value={fresh.by("sent") + fresh.won + fresh.lost + fresh.exp} sub={`${fresh.by("approved")} approved, not yet shared`} />
          <Card label="Accepted" value={fresh.won} sub={fresh.conv == null ? "no result yet" : `${fresh.conv}% of ${fresh.decided} decided`} />
          <Card label="Lost or expired" value={fresh.lost + fresh.exp} />
          <Card label="Ask → approved" value={hrs(fresh.toApprove)} sub="typical (median)" />
          <Card label="Approved → shared" value={hrs(fresh.toShare)} sub="typical (median)" />
          <Card label="Price above BOM cost" value={fresh.markAvg == null ? "—" : `${fresh.markAvg.toFixed(0)}%`} sub={fresh.markN ? `average of ${fresh.markN} lines · ${fresh.below40} below +40%` : "needs priced lines"} />
        </div>
        {fresh.reasons.length > 0 && <div style={{ marginTop: 10, fontSize: 13 }}><b>Why quotes were lost:</b> {fresh.reasons.map(([k, n]) => `${k} (${n})`).join(" · ")}</div>}
      </>}
    </section>
    <section>
      <h4 style={{ margin: "0 0 8px" }}>History from Zoho</h4>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Card label="Quotes" value={hist.total.toLocaleString("en-IN")} sub={`${hist.never} never sent`} />
        <Card label="Sent" value={hist.sent.toLocaleString("en-IN")} />
        <Card label="Sent value" value={inr(hist.value).replace(".00", "")} sub="as quoted in Zoho (with GST)" />
      </div>
      <div className="small-muted" style={{ fontSize: 12.5, margin: "6px 0" }}>Old quotes have no recorded result, so conversion is only counted for quotes made in the Hub.</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))", gap: 18, marginTop: 8 }}>
        <div><b style={{ fontSize: 13 }}>Quotes per month (last 12)</b>
          <table className="tbl" style={{ fontSize: 13 }}><tbody>{hist.months.map(([k, m]) => <tr key={k}><td>{dmy(k + "-01").slice(3)}</td><td style={{ textAlign: "right" }}>{m.n}</td><td><Bar v={m.n} max={maxM} /></td><td className="small-muted" style={{ textAlign: "right" }}>{m.sent ? inr(m.value).replace(".00", "") : ""}</td></tr>)}</tbody></table></div>
        <div><b style={{ fontSize: 13 }}>Customers quoted most (sent)</b>
          <table className="tbl" style={{ fontSize: 13 }}><tbody>{hist.topCust.map(([k, c]) => <tr key={k}><td>{k}</td><td style={{ textAlign: "right" }}>{c.n}</td><td><Bar v={c.n} max={maxC} c="#0d9488" /></td></tr>)}</tbody></table></div>
      </div>
      <div style={{ marginTop: 12 }}><b style={{ fontSize: 13 }}>Products quoted most, and the price range quoted (per piece)</b>
        <div className="table-wrap"><table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Product</th><th style={{ textAlign: "right" }}>Times</th><th style={{ textAlign: "right" }}>Lowest</th><th style={{ textAlign: "right" }}>Typical</th><th style={{ textAlign: "right" }}>Highest</th><th style={{ textAlign: "right" }}>Last quoted</th></tr></thead>
          <tbody>{hist.topProd.map((p) => <tr key={p.name}><td>{p.name}</td><td style={{ textAlign: "right" }}>{p.n}</td><td style={{ textAlign: "right" }}>{money(p.min)}</td><td style={{ textAlign: "right" }}>{money(p.med)}</td><td style={{ textAlign: "right" }}>{money(p.max)}</td><td style={{ textAlign: "right" }}>{money(p.last)} <small className="small-muted">{dmy(p.lastDate)}</small></td></tr>)}</tbody></table></div></div>
    </section>
  </div>;
}


// ---------- shared helpers ----------
const n0 = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const Rs0 = (v) => inr(Math.round(n0(v))).replace(".00", "");
const dayDiff = (a, b) => Math.round((new Date(String(b).slice(0, 10)) - new Date(String(a).slice(0, 10))) / 864e5);
const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(String(d).slice(0, 10)); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
function downloadCsv(name, head, rows) {
  const cell = (v) => { let t = v == null ? "" : String(v); if (/^[=+\-@]/.test(t)) t = "'" + t; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const Chip = ({ c, children }) => <span style={{ fontSize: 12, fontWeight: 600, color: c, border: `1px solid ${c}`, borderRadius: 999, padding: "1px 8px", whiteSpace: "nowrap" }}>{children}</span>;
const Th = ({ children, r }) => <th style={r ? { textAlign: "right" } : undefined}>{children}</th>;

// ---------- follow-up board: quotes still open ----------
function FollowUp({ d }) {
  const rows = useMemo(() => {
    const today = todayStr();
    const lineBy = {}; for (const l of d.lines.rows) (lineBy[l.request_id] ||= []).push(l);
    const priceOf = Object.fromEntries(d.prices.rows.map((p) => [p.line_id, n0(p.price)]));
    const last = {}; for (const e of d.events.rows) if (e.kind === "followup") { const t = String(e.at); if (!last[e.request_id] || t > last[e.request_id]) last[e.request_id] = t; }
    return d.requests.rows.filter((r) => r.status === "approved" || r.status === "sent").map((r) => {
      const ls = lineBy[r.id] || []; const value = ls.reduce((t, l) => t + n0(priceOf[l.id]) * n0(l.qty), 0);
      const until = r.quote_date ? addDays(r.quote_date, n0(r.valid_days) || 15) : null;
      const left = until ? dayDiff(today, until) : null;
      const sentAge = r.sent_at ? dayDiff(String(r.sent_at).slice(0, 10), today) : null;
      const lastF = last[r.id] ? dayDiff(String(last[r.id]).slice(0, 10), today) : null;
      const since = lastF != null && (sentAge == null || lastF < sentAge) ? lastF : sentAge;
      let act = ["#64748b", "Waiting"];
      if (r.status === "approved") act = ["#2563eb", "Approved, not shared yet"];
      else if (left != null && left <= 3) act = ["#dc2626", left < 0 ? "Validity over" : `Expires in ${left}d`];
      else if (since != null && since >= 2) act = ["#ea580c", `Follow up (${since}d quiet)`];
      else act = ["#0d9488", "Recently handled"];
      return { r, ls, value, until, left, sentAge, lastF, since, act };
    }).sort((a, b) => (a.left ?? 999) - (b.left ?? 999) || b.value - a.value);
  }, [d.requests.rows, d.lines.rows, d.prices.rows, d.events.rows]);
  const open = rows.length, openValue = rows.reduce((t, x) => t + x.value, 0), due = rows.filter((x) => x.act[1].startsWith("Follow up")).length, soon = rows.filter((x) => x.left != null && x.left <= 5).length;
  return <div>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <Card label="Open quotes" value={open} sub="approved or shared, no result yet" />
      <Card label="Value still open" value={Rs0(openValue)} sub="price × quantity, before GST" />
      <Card label="Need a follow-up" value={due} sub="shared 2+ days, no contact since" />
      <Card label="Expiring within 5 days" value={soon} />
    </div>
    {!open ? <div className="small-muted" style={{ marginTop: 10 }}>No open quotes. Quotes appear here once approved, until they are accepted, lost or expired.</div> : <div className="table-wrap" style={{ marginTop: 10 }}>
      <div style={{ marginBottom: 6 }}><button className="btn-ghost sm" onClick={() => downloadCsv("open-quotes.csv", ["Quote", "Customer", "Products", "Value", "Status", "Shared on", "Valid until", "Days left", "Days since last contact", "Next step"], rows.map((x) => [x.r.quote_no, x.r.customer_name, x.ls.map((l) => l.product_name).join("; "), Math.round(x.value), x.r.status, x.r.sent_at ? dmy(x.r.sent_at) : "", x.until ? dmy(x.until) : "", x.left ?? "", x.since ?? "", x.act[1]]))}>Download for Excel</button></div>
      <table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Quote</th><th>Customer</th><th>Products</th><Th r>Value</Th><th>Shared</th><th>Valid until</th><th>Next step</th></tr></thead><tbody>
        {rows.map((x) => <tr key={x.r.id} style={{ cursor: "pointer" }} onClick={() => d.openRequest(x.r.id)}>
          <td><b>{x.r.quote_no}</b></td><td>{x.r.customer_name}</td><td>{x.ls.slice(0, 2).map((l) => l.product_name).join(", ")}{x.ls.length > 2 ? ` +${x.ls.length - 2}` : ""}</td>
          <td style={{ textAlign: "right" }}>{Rs0(x.value)}</td><td>{x.r.sent_at ? `${dmy(x.r.sent_at)} (${x.sentAge}d)` : "—"}</td><td>{x.until ? `${dmy(x.until)}${x.left != null ? ` (${x.left}d)` : ""}` : "—"}</td><td><Chip c={x.act[0]}>{x.act[1]}</Chip></td></tr>)}
      </tbody></table></div>}
    <div className="small-muted" style={{ fontSize: 12.5, marginTop: 8 }}>Click a quote to open it and mark it accepted or lost, send a reminder, or note that you followed up. Quotes whose validity ends are marked Expired automatically every morning.</div>
  </div>;
}

// ---------- customers: everything quoted to each customer, from the Zoho history and the Hub quotes ----------
const normName = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function CustomerView({ d, quotes }) {
  const [q, setQ] = useState(""); const [f, setF] = useState("all"); const [sort, setSort] = useState("value"); const [open, setOpen] = useState(null);
  const data = useMemo(() => {
    const today = todayStr(); const C = {};
    const contactBy = Object.fromEntries((d.contacts || []).map((c) => [c.zoho_id, c]));
    const partyName = Object.fromEntries((d.tpoParties?.rows || []).map((p) => [p.id, p.name]));
    const get = (zid, name, party) => { const key = zid || "n:" + normName(name); const c = C[key] ||= { key, zid, name: name || "(no name)", party: null, quotes: [] }; if (party && !c.party) c.party = party; if (name && c.name === "(no name)") c.name = name; return c; };
    for (const x of quotes || []) { if (x.status !== "sent") continue; get(x.zoho_customer_id, contactBy[x.zoho_customer_id]?.display_name || x.customer_name, x.party_id).quotes.push({ src: "Zoho", no: x.quote_number, date: x.quote_date, value: n0(x.subtotal ?? x.total), state: "sent" }); }
    const lineBy = {}; for (const l of d.lines.rows) (lineBy[l.request_id] ||= []).push(l);
    const priceOf = Object.fromEntries(d.prices.rows.map((p) => [p.line_id, n0(p.price)]));
    for (const r of d.requests.rows) { if (!["approved", "sent", "accepted", "lost", "expired"].includes(r.status)) continue;
      const value = (lineBy[r.id] || []).reduce((t, l) => t + n0(priceOf[l.id]) * n0(l.qty), 0);
      get(r.contact_id, r.customer_name, r.party_id).quotes.push({ src: "Hub", no: r.quote_no, date: r.quote_date || String(r.created_at).slice(0, 10), value, state: r.status, id: r.id }); }
    const sentNos = new Set((quotes || []).filter((x) => x.status === "sent").map((x) => x.quote_number));
    const prods = {}; for (const h of d.history || []) { const c = C[h.zoho_customer_id || "n:" + normName(h.customer_name)]; if (!c || !h.item_name || !sentNos.has(h.quote_number)) continue; ((prods[c.key] ||= {})[normName(h.item_name)] ||= { name: h.item_name, n: 0, last: null, lastDate: "" }); const e = prods[c.key][normName(h.item_name)]; e.n++; if ((h.quote_date || "") >= e.lastDate) { e.lastDate = h.quote_date || ""; e.last = n0(h.price); } }
    const rows = Object.values(C).map((c) => {
      const ct = contactBy[c.zid]; c.quotes.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      const last = c.quotes[0]?.date || null; const since = last ? dayDiff(last, today) : null;
      const total = c.quotes.reduce((t, x) => t + x.value, 0); const hubOpen = c.quotes.filter((x) => x.src === "Hub" && ["approved", "sent"].includes(x.state)).length;
      const won = c.quotes.filter((x) => x.state === "accepted").length;
      return { ...c, city: ct?.city || "", phone: ct?.phone || "", email: ct?.email || "", partyName: partyName[c.party || ct?.party_id] || null, isParty: !!(c.party || ct?.party_id), n: c.quotes.length, total, last, since, hubOpen, won, prods: Object.values(prods[c.key] || {}).sort((a, b) => b.n - a.n) };
    });
    return rows;
  }, [d.contacts, d.tpoParties?.rows, d.lines.rows, d.prices.rows, d.requests.rows, d.history, quotes]);
  const chips = [["all", "All customers", () => true], ["active", "Quoted in last 90 days", (c) => c.since != null && c.since <= 90], ["quiet", "Gone quiet (90 days to 1 year)", (c) => c.since != null && c.since > 90 && c.since <= 365], ["old", "Over a year", (c) => c.since != null && c.since > 365], ["open", "Open Hub quote", (c) => c.hubOpen > 0], ["party", "Third-Party party", (c) => c.isParty], ["noparty", "Not a party", (c) => !c.isParty]];
  const pred = chips.find((x) => x[0] === f)[2];
  const rows = data.filter((c) => pred(c) && (!q || `${c.name} ${c.city}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "recent" ? String(b.last).localeCompare(String(a.last)) : sort === "count" ? b.n - a.n : b.total - a.total);
  const cur = open ? data.find((c) => c.key === open) : null;
  const all = data.length, active = data.filter(chips[1][2]).length, quiet = data.filter(chips[2][2]).length, tot = data.reduce((t, c) => t + c.total, 0), repeat = data.filter((c) => c.n >= 2).length;
  return <div>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <Card label="Customers quoted" value={all} sub={`${repeat} quoted more than once`} />
      <Card label="Quoted in last 90 days" value={active} />
      <Card label="Gone quiet" value={quiet} sub="last quote 90 days to a year ago" />
      <Card label="Value quoted, all time" value={Rs0(tot)} sub="before GST; sent quotes only" />
    </div>
    <div className="nx-chips" style={{ marginTop: 10 }}>{chips.map(([k, l, fn]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{l} <b>{data.filter(fn).length}</b></button>)}</div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
      <input className="inp" style={{ maxWidth: 260 }} placeholder="Customer or city…" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="inp" style={{ maxWidth: 200 }} value={sort} onChange={(e) => setSort(e.target.value)}><option value="value">Biggest value first</option><option value="recent">Most recent first</option><option value="count">Most quotes first</option><option value="name">Name A to Z</option></select>
      <button className="btn-ghost sm" onClick={() => downloadCsv("customers-quoted.csv", ["Customer", "City", "Quotes", "Value quoted", "Last quote", "Days since", "Open Hub quotes", "Accepted (Hub)", "Third-Party party", "Phone", "Email"], rows.map((c) => [c.name, c.city, c.n, Math.round(c.total), c.last ? dmy(c.last) : "", c.since ?? "", c.hubOpen, c.won, c.partyName || (c.isParty ? "Yes" : ""), c.phone, c.email]))}>Download for Excel</button>
    </div>
    <div className="table-wrap"><table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Customer</th><th>City</th><Th r>Quotes</Th><Th r>Value quoted</Th><th>Last quote</th><th>Notes</th></tr></thead><tbody>
      {rows.slice(0, 300).map((c) => <tr key={c.key} style={{ cursor: "pointer" }} onClick={() => setOpen(c.key)}>
        <td><b>{c.name}</b></td><td>{c.city}</td><td style={{ textAlign: "right" }}>{c.n}</td><td style={{ textAlign: "right" }}>{Rs0(c.total)}</td>
        <td>{c.last ? `${dmy(c.last)} (${c.since}d ago)` : "—"}</td>
        <td style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>{c.hubOpen > 0 && <Chip c="#2563eb">{c.hubOpen} open</Chip>}{c.since != null && c.since > 90 && c.since <= 365 && <Chip c="#ea580c">quiet</Chip>}{c.isParty && <Chip c="#7c3aed">Third-Party party</Chip>}</td></tr>)}
    </tbody></table>{rows.length > 300 && <div className="small-muted">Showing the first 300 of {rows.length}. Use the search or a filter to narrow down.</div>}{!rows.length && <div className="small-muted" style={{ padding: 8 }}>No customers match.</div>}</div>
    <div className="small-muted" style={{ fontSize: 12.5, marginTop: 8 }}>Built from the Zoho quote history (quotes that were sent) and the Hub quotes. Customers are the Zoho customers; a Third-Party party tag shows where the customer is also a party in Third-Party Orders. Accepted and lost results exist only for Hub quotes: the Zoho history never recorded them.</div>
    {cur && <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 50, display: "flex", justifyContent: "flex-end" }} onClick={() => setOpen(null)}>
      <div style={{ background: "#fff", width: "min(560px, 100%)", height: "100%", overflow: "auto", padding: 16 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><h3 style={{ margin: 0 }}>{cur.name}</h3><button className="btn-ghost sm" onClick={() => setOpen(null)}>Close</button></div>
        <div className="small-muted" style={{ margin: "4px 0 10px" }}>{[cur.city, cur.phone, cur.email, cur.partyName && `Third-Party party: ${cur.partyName}`].filter(Boolean).join(" · ")}</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><Card label="Quotes" value={cur.n} /><Card label="Value quoted" value={Rs0(cur.total)} /><Card label="Last quote" value={cur.last ? dmy(cur.last) : "—"} sub={cur.since != null ? `${cur.since} days ago` : ""} /></div>
        {cur.prods.length > 0 && <><h4 style={{ margin: "14px 0 4px" }}>Products quoted (Zoho history)</h4><table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Product</th><Th r>Times</Th><Th r>Last price</Th><th>On</th></tr></thead><tbody>{cur.prods.slice(0, 30).map((p) => <tr key={p.name}><td>{p.name}</td><td style={{ textAlign: "right" }}>{p.n}</td><td style={{ textAlign: "right" }}>{p.last ? money(p.last) : "—"}</td><td>{p.lastDate ? dmy(p.lastDate) : ""}</td></tr>)}</tbody></table></>}
        <h4 style={{ margin: "14px 0 4px" }}>All quotes</h4>
        <table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Date</th><th>Quote</th><Th r>Value</Th><th>Where</th></tr></thead><tbody>{cur.quotes.map((x, i) => <tr key={i} style={x.id ? { cursor: "pointer" } : undefined} onClick={x.id ? () => { setOpen(null); d.openRequest(x.id); } : undefined}><td>{x.date ? dmy(x.date) : "—"}</td><td>{x.no || "—"}</td><td style={{ textAlign: "right" }}>{Rs0(x.value)}</td><td>{x.src === "Hub" ? `Hub · ${x.state}` : "Zoho history"}</td></tr>)}</tbody></table>
      </div></div>}
  </div>;
}

// ---------- monthly summary email: preview a month and send it to yourself ----------
function SummaryEmail({ onClose }) {
  const months = useMemo(() => { const out = []; const t = new Date(); for (let i = 1; i <= 6; i++) { const x = new Date(t.getFullYear(), t.getMonth() - i, 1); out.push([`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-01`, x.toLocaleString("en-IN", { month: "long", year: "numeric" })]); } return out; }, []);
  const [m, setM] = useState(months[0][0]); const [html, setHtml] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; setHtml(""); supabase.rpc("zq_summary_html", { p_month: m }).then(({ data, error }) => { if (live) setHtml(error ? `<p style="color:#b91c1c;font-family:Arial">Could not make the summary: ${error.message}</p>` : data); }); return () => { live = false; }; }, [m]);
  const send = async () => { setBusy(true); const { error } = await supabase.rpc("zq_send_summary_to_me", { p_month: m }); setBusy(false); if (error) toast("Not sent: " + error.message, "err"); else toast("Sent to your own email address"); };
  return <Modal wide xl title="Monthly summary email" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" disabled={busy || !html} onClick={send}>{busy ? "Sending…" : "Send this one to my email"}</button></>}>
    <p className="small-muted">This is the email that goes out on the 1st of each month for the month just ended. Pick a month to see how it looks. “Send this one to my email” sends only to your own login’s address.</p>
    <select className="inp" style={{ maxWidth: 220, marginBottom: 8 }} value={m} onChange={(e) => setM(e.target.value)}>{months.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    <iframe title="Summary preview" sandbox="" srcDoc={html} style={{ width: "100%", height: 560, border: "1px solid #e2e8f0", borderRadius: 8, background: "#fff" }} />
  </Modal>;
}

// ---------- pricing health: from the build-up saved with each approved price ----------
function Pricing({ d }) {
  const data = useMemo(() => {
    const lineBy = Object.fromEntries(d.lines.rows.map((l) => [l.id, l])), reqBy = Object.fromEntries(d.requests.rows.map((r) => [r.request_id || r.id, r]));
    const priceBy = Object.fromEntries(d.prices.rows.map((p) => [p.line_id, p]));
    const costNow = Object.fromEntries((d.costs || []).map((c) => [c.code, n0(c.cost?.rm_pc)]));
    const rows = (d.lineCosts?.rows || []).filter((c) => c.build && priceBy[c.line_id]).map((c) => {
      const b = c.build, price = n0(priceBy[c.line_id].price), l = lineBy[c.line_id], r = reqBy[c.request_id];
      const now = b.formula ? costNow[b.formula] : null; const drift = now && b.material ? (now / b.material - 1) * 100 : null;
      return { id: c.line_id, r, l, price, b, vsTotal: b.total ? (price / b.total - 1) * 100 : null, vsSell: b.bom_sell_price ? (price / b.bom_sell_price - 1) * 100 : null,
        packShare: price ? b.packing_total / price * 100 : null, drift, open: r && (r.status === "approved" || r.status === "sent") };
    }).sort((a, z) => String(z.r?.approved_at || "").localeCompare(String(a.r?.approved_at || "")));
    const avg = (a) => a.length ? a.reduce((t, x) => t + x, 0) / a.length : null;
    return { rows, margin: avg(rows.map((x) => n0(x.b.margin_pct))), pack: avg(rows.filter((x) => x.packShare != null).map((x) => x.packShare)),
      belowTotal: rows.filter((x) => x.vsTotal != null && x.vsTotal < -0.5).length, belowSell: rows.filter((x) => x.vsSell != null && x.vsSell < 0).length,
      drifted: rows.filter((x) => x.open && x.drift != null && Math.abs(x.drift) >= 3) };
  }, [d.lines.rows, d.requests.rows, d.prices.rows, d.lineCosts, d.costs]);
  if (!data.rows.length) return <div className="small-muted">Nothing to show yet. From now on every approved price keeps how it was built (material cost, margin, packing, miscellaneous), and this page analyses it. Quotes approved before this change have no build-up saved.</div>;
  const f1 = (v) => v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
  return <div>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <Card label="Prices analysed" value={data.rows.length} />
      <Card label="Average margin typed" value={data.margin == null ? "—" : `${data.margin.toFixed(1)}%`} sub="on material cost + processing + wastage" />
      <Card label="Packing share of price" value={data.pack == null ? "—" : `${data.pack.toFixed(0)}%`} sub="average" />
      <Card label="Priced below the build-up total" value={data.belowTotal} sub="final price under A + packing + misc" />
      <Card label="Priced below BOM sell price" value={data.belowSell} />
      <Card label="Open quotes with a changed material cost" value={data.drifted.length} sub="BOM material cost moved 3%+ since approval" />
    </div>
    {data.drifted.length > 0 && <div style={{ marginTop: 10, fontSize: 13, background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 8, padding: "8px 10px" }}><b>Check these open quotes:</b> {data.drifted.map((x) => `${x.r.quote_no} ${x.l?.product_name} (material cost ${f1(x.drift)})`).join(" · ")}</div>}
    <div className="table-wrap" style={{ marginTop: 10 }}>
      <div style={{ marginBottom: 6 }}><button className="btn-ghost sm" onClick={() => downloadCsv("quote-pricing.csv", ["Quote", "Approved", "Customer", "Product", "Qty", "Final price", "Material cost", "Processing", "Wastage", "Margin %", "A", "Packing", "Misc", "Total build-up", "BOM sell price", "vs total %", "vs sell price %"], data.rows.map((x) => [x.r?.quote_no, x.r?.approved_at ? dmy(x.r.approved_at) : "", x.r?.customer_name, x.l?.product_name, x.l?.qty, x.price, x.b.material, x.b.processing, x.b.wastage, x.b.margin_pct, x.b.a, x.b.packing_total, x.b.misc_total, x.b.total, x.b.bom_sell_price ?? "", x.vsTotal?.toFixed(1) ?? "", x.vsSell?.toFixed(1) ?? ""]))}>Download for Excel</button></div>
      <table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Quote</th><th>Product</th><Th r>Final price</Th><Th r>Material</Th><Th r>Margin</Th><Th r>Packing</Th><Th r>Build-up total</Th><Th r>vs total</Th><Th r>BOM sell</Th><Th r>vs sell</Th></tr></thead><tbody>
        {data.rows.slice(0, 60).map((x) => <tr key={x.id} style={{ cursor: "pointer" }} onClick={() => x.r && d.openRequest(x.r.id)}>
          <td><b>{x.r?.quote_no}</b><br /><small className="small-muted">{x.r?.customer_name}</small></td><td>{x.l?.product_name}</td><td style={{ textAlign: "right" }}><b>{money(x.price)}</b></td><td style={{ textAlign: "right" }}>{money(x.b.material)}</td>
          <td style={{ textAlign: "right" }}>{n0(x.b.margin_pct)}%</td><td style={{ textAlign: "right" }}>{money(x.b.packing_total)}</td><td style={{ textAlign: "right" }}>{money(x.b.total)}</td>
          <td style={{ textAlign: "right", color: x.vsTotal != null && x.vsTotal < -0.5 ? "#dc2626" : undefined }}>{f1(x.vsTotal)}</td><td style={{ textAlign: "right" }}>{x.b.bom_sell_price ? money(x.b.bom_sell_price) : "—"}</td>
          <td style={{ textAlign: "right", color: x.vsSell != null && x.vsSell < 0 ? "#dc2626" : undefined }}>{f1(x.vsSell)}</td></tr>)}
      </tbody></table></div>
  </div>;
}

// ---------- price history of one product (Zoho history + quotes made in the Hub) ----------
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function PriceChart({ pts, lines }) {
  const W = 760, H = 260, L = 54, R = 14, T = 12, B = 30;
  const xs = pts.map((p) => new Date(p.date).getTime()), ys = [...pts.map((p) => p.price), ...lines.map((l) => l.v)];
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 864e5 * 30), y0 = Math.min(...ys) * 0.9, y1 = Math.max(...ys) * 1.08 || 1;
  const X = (t) => L + (t - x0) / (x1 - x0) * (W - L - R), Y = (v) => H - B - (v - y0) / (y1 - y0 || 1) * (H - T - B);
  const ticks = [0, 1, 2, 3, 4].map((i) => y0 + (y1 - y0) * i / 4);
  const years = []; for (let y = new Date(x0).getFullYear(); y <= new Date(x1).getFullYear(); y++) years.push(y);
  const sorted = [...pts].sort((a, b) => a.date.localeCompare(b.date));
  return <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", maxWidth: 860, height: "auto", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8 }} role="img" aria-label="Price history">
    {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="#eef2f7" /><text x={L - 6} y={Y(t) + 4} fontSize="11" textAnchor="end" fill="#64748b">{Math.round(t)}</text></g>)}
    {years.map((y) => { const t = new Date(`${y}-01-01`).getTime(); return t >= x0 && t <= x1 ? <g key={y}><line x1={X(t)} x2={X(t)} y1={T} y2={H - B} stroke="#eef2f7" /><text x={X(t) + 3} y={H - 10} fontSize="11" fill="#64748b">{y}</text></g> : null; })}
    {lines.map((l) => <g key={l.label}><line x1={L} x2={W - R} y1={Y(l.v)} y2={Y(l.v)} stroke={l.c} strokeDasharray="5 4" /><text x={W - R} y={Y(l.v) - 4} fontSize="11" textAnchor="end" fill={l.c}>{l.label} {money(l.v)}</text></g>)}
    <polyline points={sorted.map((p) => `${X(new Date(p.date).getTime())},${Y(p.price)}`).join(" ")} fill="none" stroke="#a5b4fc" strokeWidth="1.5" />
    {sorted.map((p, i) => <circle key={i} cx={X(new Date(p.date).getTime())} cy={Y(p.price)} r={p.hub ? 5 : 3.5} fill={p.hub ? "#16a34a" : "#6366f1"} stroke="#fff"><title>{`${dmy(p.date)} · ${money(p.price)}${p.qty ? ` × ${p.qty}` : ""} · ${p.who || ""}${p.hub ? " (Hub)" : ""}`}</title></circle>)}
  </svg>;
}
function ProductPrices({ d }) {
  const [q, setQ] = useState(""); const [pick, setPick] = useState("");
  const names = useMemo(() => { const m = {}; for (const h of d.history) { const k = norm(h.item_name); if (!k || !(n0(h.price) > 0)) continue; (m[k] ||= { name: String(h.item_name).trim(), n: 0 }).n++; } return Object.values(m).sort((a, b) => b.n - a.n); }, [d.history]);
  const hits = q.trim().length >= 2 ? names.filter((x) => norm(x.name).includes(norm(q))).slice(0, 8) : [];
  const key = norm(pick);
  const pts = useMemo(() => {
    if (!key) return [];
    const z = d.history.filter((h) => norm(h.item_name) === key && n0(h.price) > 0 && h.quote_date).map((h) => ({ date: String(h.quote_date).slice(0, 10), price: n0(h.price), qty: n0(h.qty), who: h.customer_name, no: h.quote_number }));
    const lineBy = Object.fromEntries(d.lines.rows.map((l) => [l.id, l])), reqBy = Object.fromEntries(d.requests.rows.map((r) => [r.id, r]));
    const hub = d.prices.rows.filter((p) => norm(lineBy[p.line_id]?.product_name) === key && reqBy[p.request_id]?.approved_at).map((p) => ({ date: String(reqBy[p.request_id].approved_at).slice(0, 10), price: n0(p.price), qty: n0(lineBy[p.line_id]?.qty), who: reqBy[p.request_id].customer_name, no: reqBy[p.request_id].quote_no, hub: true }));
    return [...z, ...hub];
  }, [key, d.history, d.lines.rows, d.requests.rows, d.prices.rows]);
  const fm = useMemo(() => key ? (d.catalog?.formulas || []).find((f) => norm(f.name) === key) : null, [key, d.catalog]);
  const sell = fm ? d.sell?.[fm.code]?.price : null, matCost = fm ? (d.costs || []).find((c) => c.code === fm.code)?.cost : null;
  const lines = [sell > 0 && { label: "BOM sell price", v: n0(sell), c: "#0d9488" }, matCost?.total_pc > 0 && { label: "BOM cost", v: n0(matCost.total_pc), c: "#dc2626" }].filter(Boolean);
  const ps = pts.map((p) => p.price).sort((a, b) => a - b), med = ps.length ? (ps.length % 2 ? ps[(ps.length - 1) / 2] : (ps[ps.length / 2 - 1] + ps[ps.length / 2]) / 2) : null;
  const lastP = [...pts].sort((a, b) => b.date.localeCompare(a.date))[0];
  return <div>
    <div style={{ position: "relative", maxWidth: 420 }}><input className="inp" autoComplete="off" placeholder="Search a product (type 2+ letters)…" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && <div style={{ position: "absolute", zIndex: 5, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 240, overflow: "auto" }}>{hits.map((h) => <div key={h.name} style={{ padding: "6px 8px", cursor: "pointer", fontSize: 13 }} onClick={() => { setPick(h.name); setQ(""); }}>{h.name} <small className="small-muted">{h.n} quotes</small></div>)}</div>}</div>
    {!names.length && <div className="small-muted" style={{ marginTop: 8 }}>The Zoho history is still loading…</div>}
    {!pick ? <div style={{ marginTop: 12 }}><b style={{ fontSize: 13 }}>Most quoted products</b><div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>{names.slice(0, 16).map((h) => <button key={h.name} className="btn-ghost sm" onClick={() => setPick(h.name)}>{h.name} <small className="small-muted">{h.n}</small></button>)}</div></div> : <div style={{ marginTop: 12 }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
        <Card label={pick} value={`${pts.length} quotes`} sub={pts.length ? `${dmy([...pts].sort((a, b) => a.date.localeCompare(b.date))[0].date)} to ${dmy(lastP.date)}` : ""} />
        <Card label="Lowest · typical · highest" value={ps.length ? `${money(ps[0])} · ${money(med)} · ${money(ps[ps.length - 1])}` : "—"} />
        <Card label="Last quoted" value={lastP ? money(lastP.price) : "—"} sub={lastP ? `${dmy(lastP.date)} · ${lastP.who || ""}` : ""} />
        {sell > 0 && <Card label="BOM sell price now" value={money(sell)} sub={lastP ? `last quote ${(((lastP.price / sell) - 1) * 100).toFixed(1)}% vs it` : ""} />}
      </div>
      {pts.length > 1 ? <PriceChart pts={pts} lines={lines} /> : <div className="small-muted">Not enough quotes to draw a chart.</div>}
      <div className="small-muted" style={{ fontSize: 12.5, margin: "4px 0 8px" }}>Purple dots are Zoho quotes, green dots are quotes made in the Hub. {fm ? `Compared with the BOM product ${fm.name}.` : "No BOM product has exactly this name, so no BOM lines are drawn."} <a href="#x" onClick={(e) => { e.preventDefault(); setPick(""); }}>Choose another product</a></div>
      <div className="table-wrap" style={{ maxHeight: 300, overflow: "auto" }}><table className="tbl" style={{ fontSize: 13 }}><thead><tr><th>Date</th><th>Quote</th><th>Customer</th><Th r>Qty</Th><Th r>Price</Th></tr></thead><tbody>
        {[...pts].sort((a, b) => b.date.localeCompare(a.date)).map((p, i) => <tr key={i}><td>{dmy(p.date)}</td><td>{p.no}{p.hub ? " (Hub)" : ""}</td><td>{p.who}</td><td style={{ textAlign: "right" }}>{p.qty ? p.qty.toLocaleString("en-IN") : ""}</td><td style={{ textAlign: "right" }}>{money(p.price)}</td></tr>)}</tbody></table></div>
    </div>}
  </div>;
}

// ---------- the page ----------
export default function QuoteInsights({ d, quotes }) {
  const [tab, setTab] = useState("follow"); const [mail, setMail] = useState(false);
  const TABS = [["follow", "📞 Follow-up board"], ["customers", "👥 Customers"], ["pricing", "💰 Pricing health"], ["product", "📈 Product prices"], ["parties", "🗂 Party master"], ["overview", "📊 Overview"]];
  return <div>
    <div className="nx-chips" style={{ marginBottom: 12 }}>{TABS.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}<button onClick={() => setMail(true)}>✉ Monthly summary email</button></div>
    {mail && <SummaryEmail onClose={() => setMail(false)} />}
    {tab === "follow" ? <FollowUp d={d} /> : tab === "customers" ? <CustomerView d={d} quotes={quotes} /> : tab === "pricing" ? <Pricing d={d} /> : tab === "product" ? <ProductPrices d={d} /> : tab === "parties" ? <PartyMasterReview who={d.me?.full_name || "approver"} /> : <Overview d={d} quotes={quotes} />}
  </div>;
}
