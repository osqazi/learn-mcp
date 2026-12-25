import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyles, useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import { App, type ToolResult } from "./App";

function Root() {
  const [toolResult, setToolResult] = useState<ToolResult | null>(null);
  const { app, isConnected, error } = useApp({
    appInfo: { name: "sales-summary", version: "0.1.0" },
    capabilities: {},
    // The host sends the tool result once, right after the handshake. Set the
    // handler before connect() so the widget never misses that notification.
    onAppCreated: (created) => {
      created.ontoolresult = (result) => setToolResult(result);
    },
  });
  useHostStyles(app);
  const theme = useDocumentTheme();
  if (error) return <div style={{ padding: 16 }}>Error: {error.message}</div>;
  if (!isConnected) return <div style={{ padding: 16 }}>Connecting…</div>;
  return <App result={toolResult} app={app} theme={theme} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
