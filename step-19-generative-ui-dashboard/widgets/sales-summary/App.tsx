import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, KpiCard, EmptyState } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type Summary = { groupBy?: string; count?: number; rows?: Record<string, unknown>[] };
type Kpis = { totalRevenue?: number; totalOrders?: number; averageOrderValue?: number; latestMonth?: string | null; latestMonthRevenue?: number; priorMonthRevenue?: number; changePercent?: number | null };

function totalRevenue(rows: Record<string, unknown>[]): number {
  return rows.reduce((sum, r) => sum + Number(r.revenue ?? r.value ?? r.total ?? 0), 0);
}

export function App({ result, app, theme }: WidgetProps) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    const text = textOf(result);
    const parsed = parseJson<Summary & Kpis>(text);
    if (!parsed) {
      setSummary(null);
      setKpis(null);
      setMessage(text || "No sales were found for this company.");
      return;
    }
    if (typeof parsed.totalRevenue === "number" && !Array.isArray(parsed.rows)) {
      setKpis(parsed);
      setSummary(null);
      setMessage("");
      return;
    }
    if (!Array.isArray(parsed.rows)) {
      setSummary(null);
      setKpis(null);
      setMessage(text || "No sales were found for this company.");
      return;
    }
    setSummary(parsed);
    setKpis(null);
    setMessage(parsed.rows.length ? "" : "No sales were found for this company.");
  }, [result]);

  useEffect(() => {
    if (!app) return;
    try {
      if (kpis) {
        app.updateModelContext({ content: [{ type: "text", text: `Sales KPIs: revenue ${kpis.totalRevenue}, orders ${kpis.totalOrders}, AOV ${kpis.averageOrderValue}.` }] });
      } else if (summary?.rows?.length) {
        app.updateModelContext({ content: [{ type: "text", text: `Sales summary shows ${summary.rows.length} group(s)${summary.groupBy ? ` by ${summary.groupBy}` : ""}.` }] });
      }
    } catch {
      // Hosts without model-context support ignore this.
    }
  }, [app, kpis, summary]);

  const rows = summary?.rows ?? [];

  return (
    <WidgetShell>
      <Heading sub={summary?.groupBy ? `by ${summary.groupBy}` : kpis?.latestMonth ? `latest ${kpis.latestMonth}` : undefined}>Sales summary</Heading>
      {message && <EmptyState message={message} />}
      {kpis && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
          <KpiCard label="Total revenue" value={kpis.totalRevenue?.toLocaleString() ?? "0"} />
          <KpiCard label="Total orders" value={kpis.totalOrders ?? 0} />
          <KpiCard label="Avg order value" value={(kpis.averageOrderValue ?? 0).toFixed(2)} />
          {kpis.changePercent !== null && kpis.changePercent !== undefined && (
            <KpiCard label="MoM change" value={`${kpis.changePercent >= 0 ? "+" : ""}${kpis.changePercent.toFixed(1)}%`} trend={{ value: kpis.changePercent }} />
          )}
        </div>
      )}
      {!kpis && rows.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
          <KpiCard label="Groups" value={summary?.count ?? rows.length} sub={summary?.groupBy ? `by ${summary.groupBy}` : undefined} />
          <KpiCard label="Total revenue" value={totalRevenue(rows).toLocaleString()} />
          <KpiCard label="Top group" value={rows[0] ? String(rows[0].product ?? rows[0].customer ?? rows[0].month ?? "—") : "—"} />
        </div>
      )}
    </WidgetShell>
  );
}