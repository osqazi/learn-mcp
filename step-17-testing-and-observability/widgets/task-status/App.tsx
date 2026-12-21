import React, { useEffect, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

/** The one-shot tool result the host sends to the widget. */
export type ToolResult = Parameters<NonNullable<McpApp["ontoolresult"]>>[0];

interface TaskInfo {
  taskId?: string;
  status?: string;
  statusMessage?: string;
  result?: unknown;
}

export function App({ result, theme }: { result: ToolResult | null; theme: string }) {
  const [info, setInfo] = useState<TaskInfo>({});
  const [report, setReport] = useState<string>("");

  useEffect(() => {
    if (!result) return;
    const joined = (result.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : ""))
      .join("\n");
    // Try to parse structured task fields from the result.
    const r = result as { taskId?: string; status?: string; statusMessage?: string };
    setInfo((prev) => ({
      ...prev,
      taskId: r.taskId ?? prev.taskId,
      status: r.status ?? prev.status,
      statusMessage: r.statusMessage ?? prev.statusMessage,
    }));
    if (joined) setReport((prev) => (prev ? prev : joined));
  }, [result]);

  const status = info.status ?? "working";
  const pct =
    status === "completed" ? 100 :
    status === "failed" || status === "cancelled" ? 100 :
    status === "input_required" ? 50 : 25;

  return (
    <div style={{ padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <h2>Task status</h2>
      <p>Theme: {theme}</p>
      {info.taskId && <p>Task: {info.taskId}</p>}
      <p>Status: {status}{info.statusMessage ? ` — ${info.statusMessage}` : ""}</p>
      <div style={{ background: "#eee", height: 8, borderRadius: 4, overflow: "hidden", margin: "8px 0" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: status === "failed" ? "#c00" : status === "completed" ? "#0a0" : "#06c" }} />
      </div>
      {report && <pre style={{ whiteSpace: "pre-wrap" }}>{report}</pre>}
    </div>
  );
}
