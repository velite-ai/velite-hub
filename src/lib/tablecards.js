// On a phone, list tables (class "qc-tbl") are shown as one card per row. The card needs each cell to know
// its column heading: this adds a data-label attribute to every cell (only attributes, the page's own
// elements are never moved or removed). Wide tables are not turned into cards and simply scroll sideways.
const SKIP = ".bd-tbl,.tp-orders-tbl,.npd-ftable";
let queued = false;
function label(table) {
  const heads = []; const hr = table.querySelector("thead tr"); if (!hr) return;
  let col = 0; for (const th of hr.children) { const span = th.colSpan || 1; for (let i = 0; i < span; i++) heads[col + i] = (th.textContent || "").trim(); col += span; }
  if (!heads.some(Boolean)) return;
  table.setAttribute("data-rt", "1");
  for (const tr of table.querySelectorAll("tbody tr")) {
    let c = 0;
    for (const td of tr.children) {
      const span = td.colSpan || 1; const l = span > 1 ? "" : heads[c] || "";
      if (td.getAttribute("data-label") !== l) { if (l) td.setAttribute("data-label", l); else td.removeAttribute("data-label"); }
      c += span;
    }
  }
}
function run() {
  queued = false;
  if (!window.matchMedia("(max-width:700px)").matches) return;
  document.querySelectorAll("table.qc-tbl").forEach((t) => { if (!t.matches(SKIP)) label(t); });
}
export function initTableCards() {
  const q = () => { if (queued) return; queued = true; requestAnimationFrame(run); };
  new MutationObserver(q).observe(document.getElementById("root"), { childList: true, subtree: true, characterData: true });
  window.addEventListener("resize", q); q();
}
