import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { isMine } from "../pages/Tasks";
import { isPlanning } from "../lib/tpOrders";
import { orderGaps, taskGaps, todayIST } from "../lib/skipChecks";

// My Day: the things this person may have forgotten, each with a button that opens the place to fix it.
export default function TodoToday({ go }) {
  const { me, tasks, canTpo, tpoOrders, tpoPacking } = useData();
  const [wrote, setWrote] = useState(null); // null = still checking
  useEffect(() => { supabase.from("hub_daily_reports").select("report_date").eq("user_id", me.id).eq("report_date", todayIST()).limit(1).then(({ data }) => setWrote(!!data?.length)); }, [me.id]);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()));
  const items = [];
  if (wrote === false) items.push({ k: "daily", late: hour >= 16, en: "Today's daily report is not written yet", hi: "आज की डेली रिपोर्ट अभी नहीं लिखी", btn: "Write it · लिखें", to: "daily" });
  const noDue = tasks.rows.filter((t) => !t.deleted_at && t.status !== "Done" && isMine(t, me) && taskGaps(t).length).length;
  if (noDue) items.push({ k: "due", en: `${noDue} of your tasks have no due date`, hi: `आपके ${noDue} कामों में अंतिम तारीख नहीं है`, btn: "Open tasks · काम खोलें", to: "tasks" });
  if (canTpo) {
    const lines = new Map(); tpoPacking.rows.forEach((p) => lines.set(p.order_id, (lines.get(p.order_id) || 0) + 1));
    const open = tpoOrders.rows.filter((o) => !o.deleted_at && isPlanning(o));
    const count = (key) => open.filter((o) => orderGaps(o, Array(lines.get(o.id) || 0).fill(0), false).some((g) => g.k === key)).length;
    const a = count("approval"), q = count("qty"), p = count("packing");
    if (a) items.push({ k: "ap", en: `${a} open order${a === 1 ? "" : "s"} without an approval number`, hi: `${a} खुले ऑर्डर में अप्रूवल नंबर नहीं है`, btn: "Open orders · ऑर्डर खोलें", to: "tpo" });
    if (q) items.push({ k: "q", en: `${q} open order${q === 1 ? "" : "s"} without a quantity`, hi: `${q} खुले ऑर्डर में मात्रा नहीं है`, btn: "Open orders · ऑर्डर खोलें", to: "tpo" });
    if (p) items.push({ k: "p", en: `${p} open order${p === 1 ? "" : "s"} with no packing material added`, hi: `${p} खुले ऑर्डर में पैकिंग माल नहीं जोड़ा`, btn: "Open orders · ऑर्डर खोलें", to: "tpo" });
  }
  if (wrote === null) return null;
  return (
    <div className="section todo-today">
      <div className="section-head"><div className="section-title">📌 Things you may have missed · जो छूट सकता है</div></div>
      {items.length === 0 ? <div className="todo-ok">✅ You are all caught up · सब पूरा है</div>
        : items.map((i) => <div key={i.k} className={`todo-row${i.late ? " late" : ""}`}><span><b>{i.en}</b><small>{i.hi}</small></span><button className="btn-ghost sm" onClick={() => go(i.to)}>{i.btn}</button></div>)}
    </div>
  );
}
