import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, ReportView, EmptyState } from "../_shared";
import { textOf } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

interface TaskInfo {
  taskId?: string;
  status?: string;
  statusMessage?: string;
}

export function App({ result, app, theme }: WidgetProps) {
  const [info, setInfo] = useState<TaskInfo>({});
  const [report, setReport] = useState<string>("");

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (!result) return;
    const joined = textOf(result);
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
  const barColor = status === "failed" ? "var(--color-bg-accent, #c00)" : status === "completed" ? "#15803d" : "var(--color-bg-accent, #2563eb)";

  const lines = report ? report.split("\n") : [];

  return (
    <WidgetShell>
      <Heading sub={info.taskId ? `Task ${info.taskId}` : undefined}>Task status</Heading>
      <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--color-text-secondary, #5a6270)" }}>
        Status: {status}{info.statusMessage ? ` — ${info.statusMessage}` : ""}
      </p>
      <div style={{ background: "var(--color-bg-secondary, #eee)", height: 8, borderRadius: 4, overflow: "hidden", margin: "8px 0" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: barColor }} />
      </div>
      {report ? <ReportView title="Report" lines={lines} /> : <EmptyState message="Waiting for report…" />}
    </WidgetShell>
  );
}