import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, BarChart, EmptyState } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type SummaryRow = Record<string, unknown>;
type Summary = { groupBy?: string; count?: number; rows?: SummaryRow[] };

function labelFor(groupBy: string | undefined, row: SummaryRow): string {
  if (groupBy === "month") return String(row.month ?? "");
  if (groupBy === "product") return String(row.product ?? row.product_id ?? "");
  if (groupBy === "customer") return String(row.customer ?? row.customer_id ?? "");
  const key = Object.keys(row).find((k) => typeof row[k] === "string") ?? Object.keys(row)[0];
  return String(row[key] ?? "");
}

function valueFor(row: SummaryRow): number {
  const raw = row.revenue ?? row.value ?? row.total;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function App({ result, app, theme }: WidgetProps) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");
  const [truncated, setTruncated] = useState<number | null>(null);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    const text = textOf(result);
    let parsed: Summary | null = null;
    try {
      parsed = parseJson<Summary>(text);
    } catch {
      parsed = null;
    }
    if (!parsed || !Array.isArray(parsed.rows)) {
      setSummary(null);
      setTruncated(null);
      setMessage(text || "No sales were found for this company.");
      return;
    }
    const all = parsed.rows;
    const MAX_ROWS = 50;
    if (all.length > MAX_ROWS) {
      setSummary({ ...parsed, rows: all.slice(0, MAX_ROWS) });
      setTruncated(all.length - MAX_ROWS);
    } else {
      setSummary(parsed);
      setTruncated(parsed.truncated ? Number(parsed.truncated) : null);
    }
    setMessage(all.length ? "" : "No sales were found for this company.");
  }, [result]);

  const rows = summary?.rows ?? [];
  const groupBy = summary?.groupBy;
  const chartRows = rows.map((r) => ({ label: labelFor(groupBy, r), value: valueFor(r) }));

  useEffect(() => {
    if (!app || rows.length === 0) return;
    try {
      app.updateModelContext({ content: [{ type: "text", text: `Sales chart now shows ${rows.length} group(s)${groupBy ? ` by ${groupBy}` : ""}.` }] });
    } catch {
      // Hosts without model-context support ignore this.
    }
  }, [app, rows.length, groupBy]);

  return (
    <WidgetShell>
      <Heading sub={`${groupBy ? `by ${groupBy}` : ""}${rows.length ? ` · ${rows.length} group${rows.length === 1 ? "" : "s"}` : ""}${truncated ? ` (truncated ${truncated})` : ""}`}>Sales summary</Heading>
      {message && <EmptyState message={message} />}
      {rows.length > 0 && <BarChart rows={chartRows} groupBy={groupBy} />}
      {rows.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          {groupBy === "product" && "Revenue by product. "}
          {groupBy === "customer" && "Revenue by customer. "}
          {groupBy === "month" && "Revenue by month. "}
        </div>
      )}
    </WidgetShell>
  );
}