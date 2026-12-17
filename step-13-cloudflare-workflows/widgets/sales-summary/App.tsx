import React, { useEffect, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

export function App({ app, theme }: { app: McpApp | null; theme: string }) {
  const [text, setText] = useState<string>("");

  useEffect(() => {
    if (!app) return;
    app.ontoolresult = (result) => {
      const joined = (result?.content ?? [])
        .map((c: { type?: string; text?: string }) => (c.type === "text" ? c.text ?? "" : ""))
        .join("\n");
      setText(joined);
    };
  }, [app]);

  return (
    <div style={{ padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <h2>Sales summary</h2>
      <p>Theme: {theme}</p>
      <pre style={{ whiteSpace: "pre-wrap" }}>{text || "Waiting for tool result…"}</pre>
    </div>
  );
}