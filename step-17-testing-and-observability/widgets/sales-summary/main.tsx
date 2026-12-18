import React from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyles, useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import { App } from "./App";

function Root() {
  const { app, isConnected, error } = useApp({
    appInfo: { name: "sales-summary", version: "0.1.0" },
    capabilities: {},
  });
  useHostStyles(app);
  const theme = useDocumentTheme();
  if (error) return <div style={{ padding: 16 }}>Error: {error.message}</div>;
  if (!isConnected) return <div style={{ padding: 16 }}>Connecting…</div>;
  return <App app={app} theme={theme} />;
}

createRoot(document.getElementById("root")!).render(<Root />);