import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";

// Loads a whole table (our tables are small) and keeps it live:
// any change by anyone triggers a quiet reload.
export function useTable(table, { enabled = true, order = "created_at", ascending = false, columns = "*" } = {}) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    const all = [];
    const page = 1000;
    for (let from = 0; ; from += page) {
      const { data, error } = await supabase.from(table).select(columns)
        .order(order, { ascending }).range(from, from + page - 1);
      if (error) { setError(error.message); setLoading(false); return; }
      all.push(...data);
      if (data.length < page) break;
    }
    setRows(all); setError(null); setLoading(false);
  }, [table, enabled, order, ascending, columns]);

  useEffect(() => {
    if (!enabled) { setRows([]); setLoading(false); return; }
    load();
    const reloadSoon = () => { clearTimeout(timer.current); timer.current = setTimeout(load, 250); };
    const ch = supabase.channel(`live-${table}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, reloadSoon)
      .subscribe();
    const onFocus = () => reloadSoon();
    window.addEventListener("focus", onFocus);
    const iv = setInterval(reloadSoon, 120000); // safety net every 2 min
    return () => { supabase.removeChannel(ch); window.removeEventListener("focus", onFocus); clearInterval(iv); clearTimeout(timer.current); };
  }, [table, enabled, load]);

  return { rows, loading, error, reload: load };
}

// big file columns are left out of list loads and fetched only when downloading
const TP_COLS = "id,client,brand,products,category,status,app_no,class_no,contact,undertaking_date,undertaking_name,responsibility,created_by,created_by_name,created_at,updated_at,deleted_at,deleted_by_name";
const DOC_COLS = "id,kind,name,mark,doc_type,review,product,channel,doc_date,file_name,created_by,created_by_name,created_at,updated_at,deleted_at,deleted_by_name";

const DataCtx = createContext(null);
export const useData = () => useContext(DataCtx);

export function DataProvider({ me, children }) {
  const isOwner = me.role === "owner";
  const isStaff = isOwner || me.role === "manager"; // owners and managers see Compliance and Trademarks; members only their own compliance items
  const profiles = useTable("hub_profiles", { order: "full_name", ascending: true });
  const matLists = isStaff ? ["rm", "pm"] : (me.material_lists || []); // which material lists this person may see and add to
  const materials = useTable("hub_materials", { enabled: matLists.length > 0 });
  const canQc = isStaff || !!me.qc_access; // QC Release: owners / managers, and members ticked in Admin
  const qc = useTable("hub_qc_releases", { enabled: canQc, order: "entry_date", ascending: false });
  const qcLog = useTable("hub_qc_step_log", { enabled: canQc, order: "at", ascending: true });   // who did each QC step, and when (stamped by the database)
  const canBatchEdit = isStaff || !!me.batch_access;  // Batch Detail (production): owners / managers and members ticked in Admin
  const canBatch = canBatchEdit || canQc;               // QC staff can look at it (read only)
  const batches = useTable("hub_batches", { enabled: canBatch, order: "entered_on", ascending: false });
  const products = useTable("hub_products", { enabled: canBatch, order: "name", ascending: true });
  const canIpr = isStaff || !!me.ipr_access;                // Trademarks: owners, managers and members an owner ticked in Admin
  const canReg = isStaff || !!me.reg_access;                // Regulatory: owners, managers and people ticked in Admin
  const regIngredients = useTable("reg_ingredients", { enabled: canReg, order: "name", ascending: true });
  const regProducts = useTable("reg_products", { enabled: canReg, order: "name", ascending: true });
  const canNpd = isOwner || !!me.npd_access || !!me.npd_edit;     // NPD: owners and people ticked in Admin (view); editing: owners and people with the edit tick
  const canNpdEdit = isOwner || !!me.npd_edit;
  const npdProjects = useTable("npd_projects", { enabled: canNpd, order: "updated_at", ascending: false });
  const npdBriefs = useTable("npd_briefs", { enabled: canNpd, order: "updated_at", ascending: false });
  const npdFormulas = useTable("npd_formulas", { enabled: canNpd, order: "version_number", ascending: true });
  const npdItems = useTable("npd_formula_items", { enabled: canNpd, order: "position", ascending: true });
  const npdTrials = useTable("npd_trials", { enabled: canNpd, order: "trial_date", ascending: false });
  const npdEvals = useTable("npd_trial_evals", { enabled: canNpd, order: "created_at", ascending: true });
  const npdNotes = useTable("npd_notes", { enabled: canNpd, order: "created_at", ascending: false });
  const npdIngredients = useTable("npd_ingredients", { enabled: canNpd, order: "inci_name", ascending: true });
  const npdReference = useTable("npd_reference", { enabled: canNpd, order: "created_at", ascending: true });
  const npdGates = useTable("npd_gates", { enabled: canNpd, order: "created_at", ascending: true });
  const npdStability = useTable("npd_stability_plans", { enabled: canNpd, order: "created_at", ascending: true });
  const canTpo = isOwner || !!me.tpo_access;               // Third-party orders: owners and people ticked in Admin
  const tpoViews = me.tpo_views || [];                      // read-only views of the Third-Party module for named people (Admin): "needs" = Raw material needed, "packing" = Packing Materials
  const canTpoView = !canTpo && tpoViews.length > 0;
  const canParty = canTpo || !!me.party_master_access;      // Party master: Third-Party Orders people, and people ticked "Party master" in Admin
  const tpoParties = useTable("tpo_parties", { enabled: canParty, order: "name", ascending: true });
  const tpoProducts = useTable("tpo_products", { enabled: canTpo, order: "brand_name", ascending: true });
  const tpoCommercials = useTable("tpo_commercials", { enabled: canTpo, order: "created_at" });
  const tpoApprovals = useTable("tpo_approvals", { enabled: canTpo, order: "approval_number", ascending: true });
  const tpoEqProducts = useTable("tpo_eq_products", { enabled: canTpo, order: "product_name", ascending: true });
  const tpoVeliteProducts = useTable("tpo_velite_products", { enabled: canTpo, order: "product_name", ascending: true });
  const tpoDealingHands = useTable("tpo_dealing_hands", { enabled: canTpo, order: "name", ascending: true });
  const tpoPackingMaterials = useTable("tpo_packing_materials", { enabled: canTpo || (canTpoView && tpoViews.includes("packing")), order: "material_name", ascending: true });
  const dispatchEntries = useTable("dispatch_entries", { enabled: canTpo, order: "created_at", ascending: false });
  const frOrders = useTable("fr_orders", { enabled: canTpo, order: "placed_on", ascending: false });
  const dispatchTransporters = useTable("dispatch_transporters", { enabled: canTpo, order: "name", ascending: true });
  const frPartners = useTable(canTpo ? "fr_partners" : "fr_partners_lite", { enabled: canParty, order: "name", ascending: true });
  const appParties = useTable("app_parties", { enabled: canParty, order: "name", ascending: true });
  const partyProfiles = useTable("party_profiles", { enabled: canParty, order: "created_at", ascending: true });
  const dispatchEntryOrders = useTable("dispatch_entry_orders", { enabled: canTpo, order: "created_at", ascending: true });
  const partyAddresses = useTable("party_addresses", { enabled: canParty, order: "created_at", ascending: true });
  const tpoOrders = useTable(canTpo ? "tpo_orders" : "tpo_orders_lite", { enabled: canTpo || canTpoView, order: "actual_order_date", ascending: false });
  const tpoPacking = useTable(canTpo ? "tpo_packing" : "tpo_packing_lite", { enabled: canTpo || canTpoView, order: canTpo ? "created_at" : "id", ascending: true });
  const canQuotes = isOwner || !!me.quotes_access || !!me.quotes_admin;           // Quotes: owners and people ticked in Admin
  const canExport = isOwner || !!me.export_access;          // Export: owners and people ticked in Admin
  const expFirms = useTable("exp_firms", { enabled: canExport, order: "id", ascending: true });
  const expParties = useTable("exp_parties", { enabled: canExport, order: "name", ascending: true });
  const expAgents = useTable("exp_agents", { enabled: canExport, order: "name", ascending: true });
  const expProducts = useTable("exp_products", { enabled: canExport, order: "name", ascending: true });
  const expPrices = useTable("exp_prices", { enabled: canExport, order: "created_at" });
  const expCountries = useTable("exp_countries", { enabled: canExport, order: "country", ascending: true });
  const expShipments = useTable("exp_shipments", { enabled: canExport, order: "invoice_date", ascending: false });
  const expLines = useTable("exp_shipment_lines", { enabled: canExport, order: "position", ascending: true });
  const expReceipts = useTable("exp_receipts", { enabled: canExport, order: "received_on", ascending: true });
  const tasks = useTable("hub_tasks");
  const comments = useTable("hub_comments", { ascending: true });
  const goals = useTable("hub_goals", { enabled: isOwner });
  const goalItems = useTable("hub_goal_items", { enabled: isOwner, ascending: true });
  const trademarks = useTable("hub_trademarks", { enabled: canIpr, order: "mark", ascending: true });
  const iprNotices = useTable("hub_ipr_notifications", { enabled: canIpr, order: "notice_date" });
  const iprThird = useTable("hub_ipr_third_party", { enabled: canIpr, order: "client", ascending: true, columns: TP_COLS });
  const iprDocs = useTable("hub_ipr_documents", { enabled: canIpr, columns: DOC_COLS });
  const iprMatters = useTable("hub_ipr_matters", { enabled: canIpr, order: "due", ascending: true });
  const iprOptions = useTable("hub_ipr_options", { enabled: canIpr, order: "key", ascending: true });
  const cmpItems = useTable("hub_cmp_items", { order: "due_date", ascending: true });
  const cmpLib = useTable("hub_cmp_library", { order: "sort", ascending: true });
  const cmpFirms = useTable("hub_cmp_firms", { order: "sort", ascending: true });
  const cmpAssign = useTable("hub_cmp_assign", { enabled: isStaff, order: "code", ascending: true });
  const cmpLic = useTable("hub_cmp_licences", { enabled: isStaff, order: "next_due", ascending: true });
  const chkPoints = useTable("hub_chk_points", { enabled: isStaff, order: "sort", ascending: true });
  const chkAnswers = useTable("hub_chk_answers", { enabled: isStaff, order: "code", ascending: true });
  const notifs = useTable("hub_notifications", { order: "created_at", ascending: false });
  const cmpDocs = useTable("hub_cmp_docs", { enabled: isStaff, order: "created_at", ascending: true });
  const chkHeads = useTable("hub_chk_heads", { enabled: isStaff, order: "dept", ascending: true });

  const value = { qcLog, canQuotes, canNpd, canNpdEdit, npdProjects, npdBriefs, npdFormulas, npdItems, npdTrials, npdEvals, npdNotes, npdIngredients, npdGates, npdStability, npdReference, canTpo, canParty, canTpoView, tpoViews, tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoOrders, dispatchEntries, frOrders, dispatchTransporters, frPartners, partyProfiles, partyAddresses, dispatchEntryOrders, appParties, tpoPacking, tpoDealingHands, tpoEqProducts, tpoVeliteProducts, tpoPackingMaterials, me, isOwner, isStaff, matLists, canQc, qc, canBatch, canBatchEdit, batches, products, canReg, canIpr, regIngredients, regProducts, canExport, expFirms, expParties, expAgents, expProducts, expPrices, expCountries, expShipments, expLines, expReceipts, profiles, materials, tasks, comments, goals, goalItems, trademarks,
    iprNotices, iprThird, iprDocs, iprMatters, iprOptions,
    cmpItems, cmpLib, cmpFirms, cmpAssign, cmpLic, chkPoints, chkAnswers, chkHeads, cmpDocs, notifs };
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

// Small global toast for errors / confirmations
let pushToast = () => {};
export function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    pushToast = (msg, kind = "ok") => {
      const id = Math.random();
      setList((l) => [...l, { id, msg, kind }]);
      setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === "err" ? 7000 : 3000);
    };
  }, []);
  return (
    <div className="toasts">
      {list.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
    </div>
  );
}
export const toast = (msg, kind) => pushToast(msg, kind);

// Run a Supabase call; show a friendly error if it fails.
export async function run(promise, okMsg) {
  const { data, error } = await promise;
  if (error) { toast(error.message || "Something went wrong", "err"); return { ok: false, error }; }
  if (okMsg) toast(okMsg);
  return { ok: true, data };
}
