import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, toast } from "../lib/data";
import { SearchBox } from "../components/ui";
import { suggestPurchase } from "../lib/packLink";

// Match packing items: every packing item in the BOM formulas is linked ONCE to the item of the same name in the Purchase app, which holds the real stock.
// Names are only used to suggest; nothing is linked until you confirm.
const qty = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

export default function TpPackLinks({ pms, neededIds }) {
  const { tpoPackingMaterials } = useData();
  const links = useTable("bom_pm_link", { order: "bom_pm_id", ascending: true });
  const mats = useMemo(() => tpoPackingMaterials.rows.filter((m) => m.is_active && m.purchase_key), [tpoPackingMaterials.rows]);
  const byKey = useMemo(() => Object.fromEntries(mats.map((m) => [m.purchase_key, m])), [mats]);
  const byName = useMemo(() => Object.fromEntries(mats.map((m) => [String(m.material_name).trim().toUpperCase(), m])), [mats]);
  const linkOf = useMemo(() => Object.fromEntries(links.rows.map((l) => [l.bom_pm_id, l])), [links.rows]);
  const [show, setShow] = useState("todo"); const [q, setQ] = useState(""); const [pick, setPick] = useState({}); const [busy, setBusy] = useState(false);
  const rows = useMemo(() => pms.rows.map((p) => ({ p, link: linkOf[p.id] || null, sug: linkOf[p.id] ? [] : suggestPurchase(p.name, mats), needed: neededIds.has(p.id) })), [pms.rows, linkOf, mats, neededIds]);
  const todo = rows.filter((r) => !r.link), todoNeeded = todo.filter((r) => r.needed);
  const exact = todo.filter((r) => r.sug[0]?.exact);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => (show === "all" || (show === "todo" ? !r.link : show === "needed" ? !r.link && r.needed : show === "linked" ? r.link?.status === "linked" : r.link?.status === "not_stocked"))
    && (!words.length || words.every((w) => `${r.p.name} ${r.p.category || ""}`.toLowerCase().includes(w))))
    .sort((a, b) => Number(b.needed) - Number(a.needed) || (b.sug[0]?.score || 0) - (a.sug[0]?.score || 0) || String(a.p.name).localeCompare(String(b.p.name)));
  const save = async (list, okMsg) => {
    setBusy(true);
    const r = await supabase.from("bom_pm_link").upsert(list, { onConflict: "bom_pm_id" });
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return false; }
    await links.reload(); toast(okMsg); return true;
  };
  const link = async (r, key) => {
    const m = byKey[key] || byName[String(key || "").trim().toUpperCase()];
    if (!m) { toast("Pick an item from the list: that name is not in the Purchase app list.", "err"); return; }
    if (await save([{ bom_pm_id: r.p.id, purchase_key: m.purchase_key, status: "linked" }], "Linked")) setPick((x) => ({ ...x, [r.p.id]: "" }));
  };
  const unlink = async (r) => { const x = await supabase.from("bom_pm_link").delete().eq("bom_pm_id", r.p.id); if (x.error) toast(x.error.message, "err"); else { await links.reload(); toast("Link removed"); } };
  const confirmExact = () => save(exact.map((r) => ({ bom_pm_id: r.p.id, purchase_key: r.sug[0].m.purchase_key, status: "linked" })), `${exact.length} exact name matches linked`);
  const loading = links.loading || tpoPackingMaterials.loading;
  return (
    <div>
      <div className="small-muted" style={{ marginBottom: 8 }}>Each packing item in the BOM formulas is linked once to the matching item in the <b>Purchase app</b>, so its <b>stock</b> can be read from there. The BOM name is only used to suggest. Nothing is linked until you confirm it.</div>
      <div className="nx-stats" style={{ marginBottom: 8 }}>
        <div className="nx-stat"><div><small>Linked</small><b>{rows.filter((r) => r.link?.status === "linked").length}</b><em>of {rows.length} BOM packing items</em></div></div>
        <div className="nx-stat"><div><small>Still to link</small><b>{todo.length}</b><em>{todoNeeded.length} needed by open orders</em></div></div>
        <div className="nx-stat"><div><small>Not stocked</small><b>{rows.filter((r) => r.link?.status === "not_stocked").length}</b><em>marked: not kept in stock</em></div></div>
      </div>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search BOM packing item" /></div>
        <select className="inp inp-filter" value={show} onChange={(e) => setShow(e.target.value)}><option value="todo">To link ({todo.length})</option><option value="needed">To link, needed by open orders ({todoNeeded.length})</option><option value="linked">Linked</option><option value="not_stocked">Not stocked</option><option value="all">All</option></select>
        {exact.length > 0 && <button className="btn-primary" disabled={busy} onClick={confirmExact} title="The name is the same as the Purchase app item once spaces and punctuation are ignored">✔ Confirm the {exact.length} exact name matches</button>}
      </div>
      {loading ? <div className="loading">Loading…</div> : shown.length === 0 ? <div className="rg-note green">Nothing here.</div> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>BOM packing item</th><th>Purchase app item (stock)</th><th /></tr></thead>
          <tbody>{shown.slice(0, 150).map((r) => { const cur = r.link?.purchase_key ? byKey[r.link.purchase_key] : null; return (
            <tr key={r.p.id}>
              <td><b>{r.p.name}</b><div className="small-muted" style={{ fontSize: 12 }}>{r.p.id}{r.p.category ? ` · ${r.p.category}` : ""}{r.needed ? " · needed by open orders" : ""}</div></td>
              <td>{r.link ? (r.link.status === "not_stocked" ? <span className="small-muted">Not kept in stock</span> : <span>{cur ? cur.material_name : r.link.purchase_key} {cur && <small className="small-muted">· stock {qty(cur.stock_qty)} {cur.unit || ""}</small>}</span>)
                : <div>
                  {r.sug.map((s) => <button key={s.m.purchase_key} type="button" className={`btn-ghost sm${s.exact ? " on" : ""}`} style={{ margin: "0 4px 4px 0", textAlign: "left" }} title={`${Math.round(s.score * 100)}% like the BOM name`} onClick={() => setPick((x) => ({ ...x, [r.p.id]: s.m.material_name }))}>{s.m.material_name} <small className="small-muted">· stock {qty(s.m.stock_qty)}</small>{s.exact ? " ✔" : ""}</button>)}
                  <input className="form-inp" list="pk-all" placeholder="…or type to search the Purchase app list" value={pick[r.p.id] || ""} onChange={(e) => setPick((x) => ({ ...x, [r.p.id]: e.target.value }))} />
                </div>}</td>
              <td style={{ whiteSpace: "nowrap" }}>{r.link ? <button className="btn-ghost sm" onClick={() => unlink(r)}>Change</button> : <>
                <button className="btn-primary sm" disabled={busy || !(pick[r.p.id] || "").trim()} onClick={() => link(r, pick[r.p.id])}>Link</button>{" "}
                <button className="btn-ghost sm" disabled={busy} title="This item is not kept in stock (made to order, or not bought separately)" onClick={() => save([{ bom_pm_id: r.p.id, purchase_key: null, status: "not_stocked" }], "Marked not stocked")}>Not stocked</button></>}</td>
            </tr>); })}</tbody></table>
          {shown.length > 150 && <div className="small-muted" style={{ padding: 8 }}>Showing the first 150 of {shown.length}. Search to narrow the list.</div>}</div>)}
      <datalist id="pk-all">{mats.map((m) => <option key={m.purchase_key} value={m.material_name} />)}</datalist>
    </div>);
}
