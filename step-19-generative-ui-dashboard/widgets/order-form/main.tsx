import React from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyles, useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import { App } from "./App";

function Root() {
  const { app, isConnected, error } = useApp({
    appInfo: { name: "order-form", version: "0.1.0" },
    capabilities: {},
    // The form does not read the tool result, but the host sends it once right
    // after the handshake. Register the handler before connect() so the
    // notification is handled and not dropped.
    onAppCreated: (created) => {
      created.ontoolresult = () => {};
    },
  });
  useHostStyles(app);
  const theme = useDocumentTheme();
  if (error) return <div style={{ padding: 16 }}>Error: {error.message}</div>;
  if (!isConnected) return <div style={{ padding: 16 }}>Connecting…</div>;
  return <App result={null} app={app} theme={theme} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
