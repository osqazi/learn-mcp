import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, EmptyState, T } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type Summary = { productCount?: number; lowStockCount?: number; totalUnits?: number };

export function App({ result, app, theme }: WidgetProps) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [message, setMessage] = useState("Waiting for tool result…");
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (!result) return;
    const structured = (result as any).structuredContent;
    const parsed = structured?.summary ?? parseJson<any>(textOf(result))?.summary ?? parseJson<any>(textOf(result));
    if (parsed && (parsed.productCount !== undefined || parsed.totalUnits !== undefined)) {
      setSummary(parsed);
      setMessage("");
    } else {
      setSummary(null);
      setMessage(textOf(result) || "No summary available.");
    }
  }, [result]);
  const card = (label: string, value: number | undefined, color: string) => (
    <div style={{ flex: 1, padding: 12, borderRadius: 8, background: T.bgSecondary, textAlign: "center" }}>
      <div style={{ fontSize: 24, fontWeight: 700, color }}>{(value ?? 0).toLocaleString()}</div>
      <div style={{ fontSize: 12, color: T.textSecondary, marginTop: 4 }}>{label}</div>
    </div>
  );
  return (
    <WidgetShell>
      <Heading>KPI dashboard</Heading>
      {message && <EmptyState message={message} />}
      {summary && (
        <div style={{ display: "flex", gap: 8 }}>
          {card("Products", summary.productCount, T.text)}
          {card("Low stock", summary.lowStockCount, T.danger)}
          {card("Total units", summary.totalUnits, T.accent)}
        </div>
      )}
    </WidgetShell>
  );
}
