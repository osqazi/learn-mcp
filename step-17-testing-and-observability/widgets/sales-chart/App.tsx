import React, { useEffect, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

/** The one-shot tool result the host sends to the widget. */
export type ToolResult = Parameters<NonNullable<McpApp["ontoolresult"]>>[0];

type SummaryRow = Record<string, unknown>;

type Summary = {
  groupBy?: string;
  count?: number;
  rows?: SummaryRow[];
};

function labelFor(groupBy: string | undefined, row: SummaryRow): string {
  if (groupBy === "month") return String(row.month ?? "");
  if (groupBy === "product") return String(row.product ?? row.product_id ?? "");
  if (groupBy === "customer") return String(row.customer ?? row.customer_id ?? "");
  // Fallback: first string-ish field.
  const key = Object.keys(row).find((k) => typeof row[k] === "string") ?? Object.keys(row)[0];
  return String(row[key] ?? "");
}

function valueFor(row: SummaryRow): number {
  const raw = row.revenue ?? row.value ?? row.total;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

const MAX_ROWS = 50;

export function App({ result, theme }: { result: ToolResult | null; theme: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");
  const [truncated, setTruncated] = useState<number | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    if (!result) return;
    const text = (result.content ?? [])
      .map((c) => (c.type === "text" ? c.text ?? "" : ""))
      .join("\n")
      .trim();
    let parsed: Summary | null = null;
    try {
      parsed = JSON.parse(text) as Summary;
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
  const maxVal = rows.reduce((m, r) => Math.max(m, valueFor(r)), 0) || 1;

  const chartWidth = 480;
  const chartHeight = 220;
  const padding = { top: 12, right: 12, bottom: 40, left: 40 };
  const innerW = chartWidth - padding.left - padding.right;
  const innerH = chartHeight - padding.top - padding.bottom;
  const barGap = 6;
  const barWidth = rows.length ? Math.max(4, (innerW - barGap * (rows.length - 1)) / rows.length) : 0;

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
        <h2 style={{ margin: 0, fontSize: 16 }}>Sales summary</h2>
        <span style={{ fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          {groupBy ? `by ${groupBy}` : ""}
          {rows.length ? ` · ${rows.length} group${rows.length === 1 ? "" : "s"}` : ""}
          {truncated ? ` (truncated ${truncated})` : ""}
        </span>
      </div>
      {message && (
        <div style={{ padding: 8, color: "var(--color-text-secondary, #5a6270)" }}>{message}</div>
      )}
      {rows.length > 0 && (
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          style={{ width: "100%", height: "auto", display: "block" }}
          role="img"
          aria-label={`Sales summary chart by ${groupBy ?? "group"}`}
        >
          {/* y-axis baseline */}
          <line
            x1={padding.left}
            y1={padding.top + innerH}
            x2={padding.left + innerW}
            y2={padding.top + innerH}
            stroke="var(--color-border-default, #e3e6ea)"
          />
          {rows.map((row, i) => {
            const val = valueFor(row);
            const h = (val / maxVal) * innerH;
            const x = padding.left + i * (barWidth + barGap);
            const y = padding.top + innerH - h;
            const label = labelFor(groupBy, row);
            return (
              <g key={i}>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={h}
                  rx={3}
                  fill="var(--color-bg-accent, #2563eb)"
                  opacity={0.85}
                />
                <text
                  x={x + barWidth / 2}
                  y={chartHeight - padding.bottom + 14}
                  textAnchor="middle"
                  fontSize={10}
                  fill="var(--color-text-secondary, #5a6270)"
                >
                  {label.length > 10 ? label.slice(0, 9) + "…" : label}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={y - 4}
                  textAnchor="middle"
                  fontSize={9}
                  fill="var(--color-text-primary, #0f1111)"
                >
                  {val.toLocaleString()}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {rows.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--color-text-secondary, #5a6270)" }}>
          {groupBy === "product" && "Revenue by product. "}
          {groupBy === "customer" && "Revenue by customer. "}
          {groupBy === "month" && "Revenue by month. "}
        </div>
      )}
    </div>
  );
}