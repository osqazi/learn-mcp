import React from "react";
import { T, shellStyle } from "./theme";

export function WidgetShell({ children }: { children: React.ReactNode }) {
  return <div style={shellStyle}>{children}</div>;
}

export function Heading({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 8 }}>
      <h2 style={{ margin: 0, fontSize: 16, color: T.text }}>{children}</h2>
      {sub && <span style={{ fontSize: 12, color: T.textSecondary }}>{sub}</span>}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return <div style={{ padding: 8, color: T.textSecondary }}>{message}</div>;
}

export function KpiCard({ label, value, sub, trend }: { label: string; value: string | number; sub?: string; trend?: { value: number; label?: string } }) {
  const trendColor = trend && trend.value >= 0 ? T.success : T.danger;
  return (
    <div
      style={{
        padding: 12,
        border: `1px solid ${T.border}`,
        borderRadius: 8,
        background: T.bgSecondary,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <span style={{ fontSize: 12, color: T.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</span>
      <span style={{ fontSize: 24, fontWeight: 700, color: T.text }}>{value}</span>
      {sub && <span style={{ fontSize: 12, color: T.textSecondary }}>{sub}</span>}
      {trend && (
        <span style={{ fontSize: 12, color: trendColor, fontWeight: 600 }}>
          {trend.value >= 0 ? "▲" : "▼"} {Math.abs(trend.value)}{trend.label ? ` ${trend.label}` : ""}
        </span>
      )}
    </div>
  );
}

export function DataTable({ columns, rows, emptyMessage }: {
  columns: { key: string; label: string }[];
  rows: Record<string, unknown>[];
  emptyMessage: string;
}) {
  if (!rows.length) return <EmptyState message={emptyMessage} />;
  return (
    <div style={{ overflowX: "auto", border: `1px solid ${T.border}`, borderRadius: 6 }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ background: T.bgSecondary }}>
            {columns.map((c) => (
              <th
                key={c.key}
                style={{
                  textAlign: "left",
                  padding: "8px 10px",
                  borderBottom: `1px solid ${T.border}`,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  color: T.text,
                }}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} style={{ borderBottom: `1px solid ${T.border}` }}>
              {columns.map((c) => (
                <td key={c.key} style={{ padding: "6px 10px", whiteSpace: "nowrap", color: T.text }}>
                  {row[c.key] === null || row[c.key] === undefined ? "—" : String(row[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BarChart({ rows, groupBy }: { rows: { label: string; value: number }[]; groupBy?: string }) {
  if (!rows.length) return null;
  const maxVal = rows.reduce((m, r) => Math.max(m, r.value), 0) || 1;
  const chartWidth = 480;
  const chartHeight = 220;
  const padding = { top: 12, right: 12, bottom: 40, left: 40 };
  const innerW = chartWidth - padding.left - padding.right;
  const innerH = chartHeight - padding.top - padding.bottom;
  const barGap = 6;
  const barWidth = rows.length ? Math.max(4, (innerW - barGap * (rows.length - 1)) / rows.length) : 0;
  return (
    <svg
      viewBox={`0 0 ${chartWidth} ${chartHeight}`}
      style={{ width: "100%", height: "auto", display: "block" }}
      role="img"
      aria-label={`Chart${groupBy ? ` by ${groupBy}` : ""}`}
    >
      <line
        x1={padding.left}
        y1={padding.top + innerH}
        x2={padding.left + innerW}
        y2={padding.top + innerH}
        stroke={T.border}
      />
      {rows.map((row, i) => {
        const h = (row.value / maxVal) * innerH;
        const x = padding.left + i * (barWidth + barGap);
        const y = padding.top + innerH - h;
        return (
          <g key={i}>
            <rect x={x} y={y} width={barWidth} height={h} rx={3} fill={T.accent} opacity={0.85} />
            <text x={x + barWidth / 2} y={chartHeight - padding.bottom + 14} textAnchor="middle" fontSize={10} fill={T.textSecondary}>
              {row.label.length > 10 ? row.label.slice(0, 9) + "…" : row.label}
            </text>
            <text x={x + barWidth / 2} y={y - 4} textAnchor="middle" fontSize={9} fill={T.text}>
              {row.value.toLocaleString()}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ReportView({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div style={{ padding: 12 }}>
      <Heading>{title}</Heading>
      <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, color: T.text, background: T.bgSecondary, padding: 8, borderRadius: 6, border: `1px solid ${T.border}` }}>
        {lines.join("\n")}
      </pre>
    </div>
  );
}