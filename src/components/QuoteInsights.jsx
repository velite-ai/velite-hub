import { useMemo } from "react";
import { inr, money, dmy } from "../lib/quoteRules";

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const hrs = (h) => h == null ? "—" : h < 1 ? "under 1 hour" : h < 48 ? `${Math.round(h)} hours` : `${(h / 24).toFixed(1)} days`;
const Card = ({ label, value, sub }) => <div style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 14px", minWidth: 150, flex: "1 1 150px" }}><div className="small-muted" style={{ fontSize: 12 }}>{label}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{value}</div>{sub && <div className="small-muted" style={{ fontSize: 12 }}>{sub}</div>}</div>;
const Bar = ({ v, max, c = "#6366f1" }) => <div style={{ background: "#eef2ff", borderRadius: 4, height: 10, width: 140 }}><div style={{ background: c, borderRadius: 4, height: 10, width: `${max ? Math.max(2, (v / max) * 100) : 0}%` }} /></div>;

// Insights for approvers: how the new Hub quotes are going, and what the Zoho history shows.
export default function QuoteInsights({ d, quotes }) {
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
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 18, marginTop: 8 }}>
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
