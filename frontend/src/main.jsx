import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/fraunces";
import "@fontsource/noto-sans-kannada/400.css";
import "@fontsource/noto-sans-kannada/600.css";
import "@fontsource/noto-sans-kannada/700.css";
import "./styles.css";
import App from "./App.jsx";
import { LangProvider } from "./i18n.jsx";

// After an update, an open page may ask for code files that no longer exist. If the server answers, reload once to
// get the new version; if it does not, the page's own error message (with a Reload button) stays on screen.
window.addEventListener("vite:preloadError", () => {
  const last = Number(sessionStorage.getItem("lakshya.reloaded") || 0);
  if (Date.now() - last < 30000) return;
  fetch("/api/health", { cache: "no-store" }).then((r) => {
    if (!r.ok) return;
    sessionStorage.setItem("lakshya.reloaded", String(Date.now()));
    window.location.reload();
  }).catch(() => {});
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <LangProvider>
      <App />
    </LangProvider>
  </React.StrictMode>,
);
