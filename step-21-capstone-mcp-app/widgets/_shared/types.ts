import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

/** The one-shot tool result the host sends to the widget. */
export type ToolResult = Parameters<NonNullable<McpApp["ontoolresult"]>>[0];

/** Common props every widget accepts, so the model-facing reopen tools and the
 *  host wiring stay consistent across the library. */
export interface WidgetProps {
  result: ToolResult | null;
  app: McpApp | null;
  theme: string;
}

export interface KpiProps {
  label: string;
  value: string | number;
  sub?: string;
  trend?: { value: number; label?: string };
}

export interface TableColumn {
  key: string;
  label: string;
}

export interface ChartRow {
  label: string;
  value: number;
}