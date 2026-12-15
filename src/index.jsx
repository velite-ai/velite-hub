import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { initAutoGrow } from "./lib/autogrow";
import { initTableCards } from "./lib/tablecards";
initAutoGrow();

// the mouse wheel must not change the figure in a number box that has the cursor in it
document.addEventListener("wheel", () => { const a = document.activeElement; if (a && a.tagName === "INPUT" && a.type === "number") a.blur(); }, { passive: true });

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
initTableCards();
