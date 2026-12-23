import { useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { SHEET_COMPANIES } from "../lib/npdSheet";

// Which company's name is printed on the project's NPD sheets. Editors: remembered for the project. Viewers: only for their own print.
export function useSheetCompany(project, canEdit) {
  const { npdProjects } = useData(); const [mine, setMine] = useState(null);
  const company = mine || project.sheet_company || SHEET_COMPANIES[0];
  const choose = async (v) => { setMine(v); if (!canEdit) return; const { error } = await supabase.from("npd_projects").update({ sheet_company: v }).eq("id", project.id); if (error) toast(error.message, "err"); else { toast(`Sheets of this project now carry ${v}`); npdProjects.reload(); } };
  return [company, <label key="co" className="fx-lbl" title="The company name printed on the sheet">Sheet of <select className="inp inp-filter" value={company} onChange={(e) => choose(e.target.value)}>{SHEET_COMPANIES.map((c) => <option key={c}>{c}</option>)}</select></label>];
}
