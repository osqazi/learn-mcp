import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, DataTable, EmptyState } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type OrderRow = Record<string, unknown>;
type Page = { orders?: OrderRow[]; nextCursor?: string | null };

const COLUMNS = [
  { key: "order_id", label: "Order" },
  { key: "order_date", label: "Date" },
  { key: "customer", label: "Customer" },
  { key: "line_count", label: "Lines" },
  { key: "order_total", label: "Total" },
];

export function App({ result, app, theme }: WidgetProps) {
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [truncated, setTruncated] = useState<number | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (!app || rows.length === 0) return;
    try {
      app.updateModelContext({ content: [{ type: "text", text: `Orders table now shows ${rows.length} order(s).` }] });
    } catch {
      // Hosts without model-context support ignore this.
    }
  }, [app, rows.length]);

  useEffect(() => {
    const text = textOf(result);
    const parsed = parseJson<Page>(text);
    if (!parsed || !Array.isArray(parsed.orders)) {
      setRows([]);
      setNextCursor(null);
      setTruncated(null);
      setMessage(text || "No matching orders were found for this company.");
      return;
    }
    const MAX_ROWS = 50;
    const all = parsed.orders;
    if (all.length > MAX_ROWS) {
      setRows(all.slice(0, MAX_ROWS));
      setTruncated(all.length - MAX_ROWS);
    } else {
      setRows(all);
      setTruncated(null);
    }
    setNextCursor(parsed.nextCursor ?? null);
    setMessage(all.length ? "" : "No matching orders were found for this company.");
  }, [result]);

  return (
    <WidgetShell>
      <Heading sub={`${rows.length} row${rows.length === 1 ? "" : "s"}${truncated ? ` (truncated ${truncated})` : ""}`}>Orders</Heading>
      {message && <EmptyState message={message} />}
      <DataTable columns={COLUMNS} rows={rows} emptyMessage="No matching orders were found for this company." />
      {nextCursor && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          More results available (nextCursor: {nextCursor}).
        </div>
      )}
    </WidgetShell>
  );
}