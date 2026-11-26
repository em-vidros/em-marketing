import { enableHistorySync, NuqsAdapter } from "nuqs/adapters/react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

enableHistorySync();

createRoot(document.getElementById("raiz")!).render(
  <NuqsAdapter>
    <App />
  </NuqsAdapter>,
);
