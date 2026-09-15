// main.tsx — the entry point. Vite loads this file first (see index.html).
// All it does is mount the <App /> component into the <div id="root">.

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  // StrictMode only runs in development; it warns about common React mistakes.
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
