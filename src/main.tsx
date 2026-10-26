import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { getSession } from "./services/auth";
import { applyTheme, followSystemTheme } from "./lib/theme";

// Coming back from the email confirmation link, the token is in the URL hash and
// supabase-js reads it while its client initialises. The router's first redirect
// drops the hash, so mounting has to wait until the client is done. Without a
// cloud this settles at once, and a failure must never keep local mode from starting.
await getSession().catch(() => null);

// The theme index.html set, now with the page's colors loaded, and whatever
// the device switches to while the app is open.
applyTheme();
followSystemTheme();

const rootElement = document.getElementById("root");
if (!rootElement) {
    throw new Error("Falta el elemento #root en index.html");
}

createRoot(rootElement).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
