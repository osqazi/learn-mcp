import React, { useEffect, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

/** The one-shot tool result the host sends to the widget. */
export type ToolResult = Parameters<NonNullable<McpApp["ontoolresult"]>>[0];

type OrderRow = {
  order_id?: unknown;
  order_date?: unknown;
  customer_id?: unknown;
  customer?: unknown;
  line_count?: unknown;
  order_total?: unknown;
};

type Page = {
  orders?: OrderRow[];
  nextCursor?: string | null;
  truncated?: number;
};

const COLUMNS: Array<{ key: keyof OrderRow; label: string }> = [
  { key: "order_id", label: "Order" },
  { key: "order_date", label: "Date" },
  { key: "customer", label: "Customer" },
  { key: "line_count", label: "Lines" },
  { key: "order_total", label: "Total" },
];

export function App({ result, theme }: { result: ToolResult | null; theme: string }) {
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [truncated, setTruncated] = useState<number | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    if (!result) return;
    const text = (result.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : ""))
      .join("\n")
      .trim();
    let parsed: Page | null = null;
    try {
      parsed = JSON.parse(text) as Page;
    } catch {
      parsed = null;
    }
    if (!parsed || !Array.isArray(parsed.orders)) {
      setRows([]);
      setNextCursor(null);
      setTruncated(null);
      setMessage(text || "No matching orders were found for this company.");
      return;
    }
    // Payload-size guard: keep the rendered set bounded even if a host
    // delivers more than expected. Follows the 130KB guidance.
    const MAX_ROWS = 50;
    const all = parsed.orders;
    if (all.length > MAX_ROWS) {
      setRows(all.slice(0, MAX_ROWS));
      setTruncated(all.length - MAX_ROWS);
    } else {
      setRows(all);
      setTruncated(parsed.truncated ?? null);
    }
    setNextCursor(parsed.nextCursor ?? null);
    setMessage(all.length ? "" : "No matching orders were found for this company.");
  }, [result]);

  const cell = (row: OrderRow, key: keyof OrderRow) => {
    const v = row[key];
    if (v === null || v === undefined) return "—";
    return String(v);
  };

  return (
    <div
      style={{
        padding: 12,
        fontFamily: "var(--font-sans, system-ui, sans-serif)",
        color: "var(--color-text-primary, #0f1111)",
        background: "transparent",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 8 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Orders</h2>
        <span style={{ fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          {rows.length} row{rows.length === 1 ? "" : "s"}
          {truncated ? ` (truncated ${truncated})` : ""}
        </span>
      </div>
      {message && (
        <div style={{ padding: 8, color: "var(--color-text-secondary, #5a6270)" }}>{message}</div>
      )}
      {rows.length > 0 && (
        <div style={{ overflowX: "auto", border: "1px solid var(--color-border-default, #e3e6ea)", borderRadius: 6 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "var(--color-bg-secondary, #f5f6f7)" }}>
                {COLUMNS.map((c) => (
                  <th
                    key={String(c.key)}
                    style={{
                      textAlign: "left",
                      padding: "8px 10px",
                      borderBottom: "1px solid var(--color-border-default, #e3e6ea)",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} style={{ borderBottom: "1px solid var(--color-border-default, #e3e6ea)" }}>
                  {COLUMNS.map((c) => (
                    <td key={String(c.key)} style={{ padding: "6px 10px", whiteSpace: "nowrap" }}>
                      {cell(row, c.key)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {nextCursor && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          More results available (nextCursor: {nextCursor}).
        </div>
      )}
    </div>
  );
}