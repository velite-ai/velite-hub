// Every textarea grows to show ALL of its text (no tiny box with an inner scrollbar). Runs once for the whole app.
const MAX = () => Math.round(window.innerHeight * 0.7);
function grow(t) {
  if (!(t instanceof HTMLTextAreaElement) || t.offsetParent === null) return;
  t.style.height = "auto";
  const h = t.scrollHeight + (t.offsetHeight - t.clientHeight);
  const cap = MAX();
  t.style.height = Math.min(h, cap) + "px";
  t.style.overflowY = h > cap ? "auto" : "hidden";
}
export function initAutoGrow() {
  if (typeof document === "undefined" || window.__autogrow) return; window.__autogrow = true;
  const all = (root) => root.querySelectorAll?.("textarea").forEach(grow);
  document.addEventListener("input", (e) => grow(e.target), true);
  document.addEventListener("focusin", (e) => grow(e.target), true);
  window.addEventListener("resize", () => all(document));
  new MutationObserver((muts) => {
    for (const m of muts) m.addedNodes.forEach((n) => { if (n.nodeType !== 1) return; if (n.tagName === "TEXTAREA") requestAnimationFrame(() => grow(n)); else requestAnimationFrame(() => all(n)); });
  }).observe(document.body, { childList: true, subtree: true });
  // a value set by the program (e.g. a filled-in form) does not fire "input": catch it a moment after a click or key press
  const later = () => setTimeout(() => all(document), 120);
  document.addEventListener("click", later, true); document.addEventListener("keyup", later, true);
}
