import React, { useEffect, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

/** The one-shot tool result the host sends to the widget. */
export type ToolResult = Parameters<NonNullable<McpApp["ontoolresult"]>>[0];

export function App({ result, theme }: { result: ToolResult | null; theme: string }) {
  const [text, setText] = useState<string>("");

  useEffect(() => {
    if (!result) return;
    const joined = (result.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : ""))
      .join("\n");
    setText(joined);
  }, [result]);

  return (
    <div style={{ padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <h2>Sales summary</h2>
      <p>Theme: {theme}</p>
      <pre style={{ whiteSpace: "pre-wrap" }}>{text || "Waiting for tool result…"}</pre>
    </div>
  );
}
