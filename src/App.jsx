import { AccessLine } from "./components/WhoHasAccess";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { DataProvider, Toasts, useData, toast } from "./lib/data";
import Login, { PendingScreen } from "./pages/Login";
import LoginCode from "./pages/LoginCode";
import MyDay, { myAlerts, cmpAlerts } from "./pages/MyDay";
const Materials = lazy(() => import("./pages/Materials"));
const QcRelease = lazy(() => import("./pages/QcRelease"));
const BatchDetail = lazy(() => import("./pages/BatchDetail"));
const DailyReport = lazy(() => import("./pages/DailyReport"));
const Regulatory = lazy(() => import("./pages/Regulatory"));
const Export = lazy(() => import("./pages/Export"));
const ThirdParty = lazy(() => import("./pages/ThirdParty"));
const TpoViewer = lazy(() => import("./pages/ThirdParty").then((m) => ({ default: m.TpoViewer })));
const Quotes = lazy(() => import("./pages/Quotes"));
const Npd = lazy(() => import("./pages/Npd"));
const Dispatch = lazy(() => import("./pages/Dispatch"));
const Courier = lazy(() => import("./pages/Courier"));
const Master = lazy(() => import("./pages/Master"));
const Production = lazy(() => import("./pages/Production"));
const Masters = lazy(() => import("./pages/Masters"));
import PartyForm from "./pages/PartyForm";
import OrderFormParty from "./pages/OrderFormParty";
const Tasks = lazy(() => import("./pages/Tasks"));
const Compass = lazy(() => import("./pages/Compass"));
const Trademarks = lazy(() => import("./pages/Trademarks"));
const Compliance = lazy(() => import("./pages/Compliance"));
const Admin = lazy(() => import("./pages/Admin"));
const AccountModal = lazy(() => import("./pages/Admin").then((m) => ({ default: m.AccountModal })));
import { timeAgo } from "./lib/dates";
import HelpCenter from "./components/HelpCenter";
import Avatar, { Who } from "./components/Avatar";
import logo from "./assets/velite-logo.png";

// the party's private form link has no login: it is shown before anything else
export default function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => { const f = () => setHash(window.location.hash); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  const m = hash.match(/^#\/?party-form\/([A-Za-z0-9_-]{20,80})$/);
  const q = hash.match(/^#\/?order-form\/([A-Za-z0-9_-]{20,80})$/);
  return q ? <OrderFormParty key={q[1]} code={q[1]} /> : m ? <PartyForm code={m[1]} /> : <Main />;
}

function Main() {
  const [session, setSession] = useState(undefined); // undefined = still checking
  const [profile, setProfile] = useState(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const uid = session?.user?.id;
  // second step at every new sign-in: the code emailed to the owner. undefined = checking, true = passed or not needed, false = code needed, "err" = could not check
  const [codeOk, setCodeOk] = useState(undefined);
  const sid = (() => { try { return JSON.parse(atob(session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id || null; } catch { return null; } })();
  const checkCode = useCallback(async () => {
    if (!uid) { setCodeOk(undefined); return; }
    setCodeOk(undefined);
    const { data, error } = await supabase.functions.invoke("hub-login-code", { body: { action: "status" } });
    setCodeOk(error ? "err" : data?.verified ? true : false);
  }, [uid, sid]); // eslint-disable-line
  useEffect(() => { checkCode(); }, [checkCode]);
  // an owner can end every sign-in: an open Hub notices within a minute (and when the tab is opened again) and signs itself out
  useEffect(() => {
    if (!uid) return;
    const check = async () => { const { data, error } = await supabase.rpc("hub_session_alive"); if (!error && data === false) supabase.auth.signOut({ scope: "local" }); };
    const iv = setInterval(check, 60000), onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", onVis); };
  }, [uid, sid]);
  const loadProfile = useCallback(async () => {
    if (!uid) { setProfile(undefined); return; }
    const { data, error } = await supabase.from("hub_profiles").select("*").eq("id", uid).maybeSingle();
    if (error) toast(error.message, "err");
    setProfile(data || null);
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    loadProfile();
    // auto-open the app the moment an owner approves this user
    const ch = supabase.channel(`me-${uid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "hub_profiles", filter: `id=eq.${uid}` }, loadProfile)
      .subscribe();
    const iv = setInterval(loadProfile, 60000);
    return () => { supabase.removeChannel(ch); clearInterval(iv); };
  }, [uid, loadProfile]);

  // Log out only this device (default "global" would end the session on every phone and computer too).
  const signOut = () => { if (window.confirm("Log out of Velite Hub on this device?")) supabase.auth.signOut({ scope: "local" }); };

  let body;
  if (session && codeOk === false) body = <LoginCode email={session.user.email} onDone={() => setCodeOk(true)} onSignOut={() => supabase.auth.signOut({ scope: "local" })} />;
  else if (session && codeOk === "err") body = <div className="loading"><img className="load-logo" src={logo} alt="" />The sign-in check could not be reached.<div style={{ marginTop: 12 }}><button className="login-btn" onClick={checkCode}>Try again</button> <button className="link-btn" onClick={() => supabase.auth.signOut({ scope: "local" })}>Sign out</button></div></div>;
  else if (session === undefined || (session && (profile === undefined || codeOk === undefined))) body = <div className="loading"><img className="load-logo" src={logo} alt="" />Loading Velite Hub…</div>;
  else if (!session) body = <Login />;
  else if (!profile || profile.status !== "approved") {
    body = <PendingScreen profile={profile} onSignOut={signOut}
      onRequest={async (name) => {
        const { error } = await supabase.rpc("hub_request_access", { p_full_name: name, p_mobile: "" });
        if (error) toast(error.message, "err"); else loadProfile();
      }} />;
  } else {
    body = <DataProvider me={profile}><Shell onSignOut={signOut} reloadMe={loadProfile} /></DataProvider>;
  }
  return <>{body}<Toasts /></>;
}

function Bell({ alerts, go }) {
  const { notifs } = useData();
  const [open, setOpen] = useState(false);
  const unread = notifs.rows.filter((n) => !n.read_at);
  const markAll = async () => { await supabase.from("hub_notifications").update({ read_at: new Date().toISOString() }).is("read_at", null); notifs.reload(); };
  const click = async (n) => {
    setOpen(false);
    if (!n.read_at) { await supabase.from("hub_notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id); notifs.reload(); }
    if (n.entity_type === "task" && n.entity_id) window.location.hash = `tasks/${n.entity_id}`;
    if (n.entity_type === "material") window.location.hash = "materials";
    if (n.entity_type === "goal") window.location.hash = "compass";
    if (n.entity_type === "qc") window.location.hash = "qc";
    if (n.entity_type === "report") window.location.hash = "daily";
    if (n.entity_type === "holiday") window.location.hash = "myday";
    if (n.entity_type === "quote") window.location.hash = "quotes";
    if (n.entity_type === "tpo") window.location.hash = n.kind === "party_answer" && n.entity_id ? `tpo/${n.entity_id}` : "tpo";
    if (n.entity_type === "production") window.location.hash = "production";
  };
  const icon = { party_answer: "📨", holiday: "🎉", assigned: "📌", helper: "🤝", moved: "↪️", status: "🔄", done: "✅", comment: "💬", due: "⏰", overdue: "🔴", escalated: "⬆️", material: "📦", goal: "🧭", qc: "🧪", report_due: "📝", quote_followup: "📑", production_assigned: "🏭", production_dispense: "⚖️", production_done: "✅", report_missed: "⏰", report_thanks: "🌟", thanks: "👏" };
  const n = unread.length + alerts;
  return (
    <div className="bell-wrap">
      <button className="bell" title="Notifications" onClick={() => setOpen((o) => !o)}>🔔{n > 0 && <span className="bell-n">{n}</span>}</button>
      {open && <>
        <div className="bell-shade" onClick={() => setOpen(false)} />
        <div className="bell-panel">
          <div className="bell-head"><b>Notifications</b>{unread.length > 0 && <button className="link-btn" onClick={markAll}>Mark all as read</button>}</div>
          {alerts > 0 && <button className="bell-alert" onClick={() => { setOpen(false); go("myday"); }}>⚠️ {alerts} task{alerts === 1 ? "" : "s"} / compliance item{alerts === 1 ? "" : "s"} due today or late — open My Day →</button>}
          <div className="bell-list">
            {notifs.rows.length === 0 && <div className="bell-empty">Nothing yet. You will see here when a task is given to you, changes or gets a comment.</div>}
            {notifs.rows.slice(0, 40).map((x) => (
              <button key={x.id} className={`bell-item ${x.read_at ? "" : "unread"}`} onClick={() => click(x)}>
                <span className="bell-ic">{icon[x.kind] || "🔔"}</span>
                <span className="bell-txt"><span className="bell-t">{x.title}</span>{x.body && <span className="bell-b">{x.body}</span>}
                  <span className="bell-m">{x.actor_name ? <><Who name={x.actor_name} size={16} bold={false} /> · </> : ""}{timeAgo(x.created_at)}</span></span>
              </button>
            ))}
          </div>
        </div>
      </>}
    </div>
  );
}

const TABS = [
  { k: "myday", label: "🏠 My Day" },
  { k: "materials", label: "📦 Materials", mat: true },
  { k: "batches", label: "🏭 Batch Detail", batchTab: true },
  { k: "qc", label: "🧪 QC Release", qcTab: true },
  { k: "tasks", label: "✅ Tasks" },
  { k: "daily", label: "📝 Daily Report" },
  { k: "regulatory", label: "📋 Regulatory", regTab: true },
  { k: "export", label: "🚢 Export", expTab: true },
  { k: "tpo", label: "🤝 Third-Party Orders", tpoTab: true },
  { k: "dispatch", label: "🚚 Dispatch · Beta", tpoTab: true },
  { k: "courier", label: "📮 Courier", courierTab: true },
  { k: "master", label: "🗂 Party master · Beta", partyTab: true },
  { k: "production", label: "🏭 Production", prodTab: true },
  { k: "masters", label: "📚 Masters", mastersTab: true },
  { k: "quotes", label: "📑 Quotes", quotesTab: true },
  { k: "tpoview", label: "📋 Material planning", tpoViewTab: true },
  { k: "npd", label: "🧪 NPD", npdTab: true },
  { k: "compliance", label: "🛡️ Compliance", staff: true },
  { k: "ipr", label: "⚖️ Trademarks", iprTab: true },
  { k: "compass", label: "🧭 Business Compass", owner: true },
  { k: "admin", label: "⚙️ Admin", owner: true },
];

function useHashTab(allowed) {
  // The list of allowed apps is kept in a ref and the listener is added once. Re-adding it on every render lost the browser's Back button:
  // another listener redrew the page first, and this one was taken off before its turn came.
  const ok = useRef(allowed); ok.current = allowed;
  const read = () => { const h = window.location.hash.replace("#", "").split("/")[0]; return ok.current.includes(h) ? h : "myday"; };
  const [tab, setTab] = useState(read);
  useEffect(() => { const f = () => setTab(read()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  // an app that was not allowed yet when the page opened (access still loading) is opened once it is
  const key = allowed.join(); useEffect(() => { setTab(read()); }, [key]); // eslint-disable-line
  const go = (k, sub) => { window.location.hash = typeof sub === "string" ? `${k}/${sub}` : k; setTab(k); window.scrollTo(0, 0); };
  return [tab, go];
}

function Shell({ onSignOut, reloadMe }) {
  const { me, isOwner, isStaff, matLists, canQc, canBatch, canReg, canIpr, canExport, canQuotes, canGst, canTpo, canParty, canProd, canTpoView, canNpd, canCourier, tasks, profiles, cmpItems } = useData();
  const hasMyCmp = cmpItems.rows.some((i) => !i.deleted_at && (i.owner_id === me.id || i.checker_id === me.id)); // employees see Compliance only when items are assigned to them
  const tabs = TABS.filter((t) => (!t.owner || isOwner) && (!t.staff || isStaff || hasMyCmp) && (!t.iprTab || canIpr) && (!t.mat || matLists.length > 0) && (!t.qcTab || canQc) && (!t.batchTab || canBatch) && (!t.regTab || canReg) && (!t.expTab || canExport) && (!t.tpoTab || canTpo) && (!t.partyTab || canParty) && (!t.prodTab || canProd) && (!t.mastersTab || isOwner || canParty || matLists.length > 0) && (!t.quotesTab || canQuotes || canGst) && (!t.tpoViewTab || canTpoView) && (!t.npdTab || canNpd) && (!t.courierTab || canCourier));
  const [tab, go] = useHashTab(tabs.map((t) => t.k));
  const [acct, setAcct] = useState(false);
  const tabsRef = useRef(null);
  // on a phone or tablet the menu is one sideways strip: keep the open tab in view
  useEffect(() => { const el = tabsRef.current?.querySelector(".tab.active"); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "center" }); }, [tab]);
  const alerts = myAlerts(tasks, me) + cmpAlerts(cmpItems, me);
  const pendingUsers = isOwner ? profiles.rows.filter((p) => p.status === "pending").length : 0;

  return (
    <>
      <div className="header">
        <div className="header-top">
          <div className="brand-row">
            <span className="brand-logo"><img src={logo} alt="Velite" /></span>
            <div><div className="brand"><span className="brand-hub">HUB</span></div><span className="brand-loc">Ludhiana</span></div>
          </div>
          <div className="user-info">
            <Bell alerts={alerts} go={go} />
            <button className="user-badge" onClick={() => setAcct(true)} title="You are working in this login. Click to change your photo or password."><Avatar p={me} size={26} /><span className="ub-t"><b>{me.full_name}</b><small>{me.role}</small></span></button>
            <button className="logout-btn" onClick={onSignOut}>Logout</button>
          </div>
        </div>
        <div className="tabs" ref={tabsRef}>
          {tabs.map((t) => (
            <button key={t.k} className={`tab ${tab === t.k ? "active" : ""}`} onClick={() => go(t.k)}>
              {t.label}{t.k === "admin" && pendingUsers > 0 && <span className="tab-n">{pendingUsers}</span>}
            </button>
          ))}
        </div>
      </div>
      <Suspense fallback={<div className="loading">Loading…</div>}>
      <div className={`page${(tab === "npd" || tab === "tpo" || tab === "quotes" || tab === "dispatch" || tab === "courier" || tab === "master" || tab === "production" || tab === "masters") ? " page-wide" : ""}`}>
        {isOwner && <AccessLine key={tab} tab={tab} go={go} />}
        {tab === "myday" && <MyDay go={go} />}
        {tab === "materials" && matLists.length > 0 && <Materials />}
        {tab === "qc" && canQc && <QcRelease go={go} />}
        {tab === "batches" && canBatch && <BatchDetail go={go} />}
        {tab === "daily" && <DailyReport />}
        {tab === "regulatory" && canReg && <Regulatory />}
        {tab === "export" && canExport && <Export />}
        {tab === "tpo" && canTpo && <ThirdParty />}
        {tab === "dispatch" && canTpo && <Dispatch />}
        {tab === "courier" && canCourier && <Courier />}
        {tab === "master" && canParty && <Master />}
        {tab === "production" && canProd && <Production />}
        {tab === "masters" && (isOwner || canParty || matLists.length > 0) && <Masters />}
        {tab === "quotes" && (canQuotes || canGst) && <Quotes />}
        {tab === "tpoview" && canTpoView && <TpoViewer />}
        {tab === "npd" && canNpd && <Npd />}
        {tab === "tasks" && <Tasks />}
        {tab === "compliance" && (isStaff || hasMyCmp) && <Compliance />}
        {tab === "ipr" && canIpr && <Trademarks />}
        {tab === "compass" && isOwner && <Compass />}
        {tab === "admin" && isOwner && <Admin />}
      </div>
      </Suspense>
      <HelpCenter tab={tab} tabs={tabs} go={go} />
      {acct && <Suspense fallback={null}><AccountModal me={me} onClose={() => setAcct(false)} onSaved={() => { reloadMe(); profiles.reload(); }} /></Suspense>}
    </>
  );
}
