import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, EmptyState, T } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type Product = { productId?: string; sku?: string; name?: string; unit?: string; reorderLevel?: number };
type StockRow = Product & { quantity?: number };

export function App({ result, app, theme }: WidgetProps) {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [message, setMessage] = useState("Waiting for tool result…");
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (!result) return;
    const structured = (result as any).structuredContent;
    const parsed = structured?.products ?? parseJson<any>(textOf(result))?.products;
    if (Array.isArray(parsed)) {
      setRows(parsed.map((p: any) => ({ ...p, quantity: p.quantity ?? 0 })));
      setMessage(parsed.length ? "" : "No products found.");
    } else {
      setRows([]);
      setMessage(textOf(result) || "No products found.");
    }
  }, [result]);
  return (
    <WidgetShell>
      <Heading>Stock table</Heading>
      {message && <EmptyState message={message} />}
      {rows.length > 0 && (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: "left", color: T.textSecondary }}>
              <th style={{ padding: "6px 4px" }}>SKU</th>
              <th style={{ padding: "6px 4px" }}>Name</th>
              <th style={{ padding: "6px 4px" }}>Unit</th>
              <th style={{ padding: "6px 4px", textAlign: "right" }}>Stock</th>
              <th style={{ padding: "6px 4px", textAlign: "right" }}>Reorder at</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const low = (r.quantity ?? 0) <= (r.reorderLevel ?? 0);
              return (
                <tr key={i} style={{ borderTop: `1px solid ${T.border}` }}>
                  <td style={{ padding: "6px 4px", color: T.textSecondary }}>{r.sku}</td>
                  <td style={{ padding: "6px 4px", color: T.text }}>{r.name}</td>
                  <td style={{ padding: "6px 4px", color: T.textSecondary }}>{r.unit}</td>
                  <td style={{ padding: "6px 4px", textAlign: "right", color: low ? T.danger : T.text, fontWeight: low ? 600 : 400 }}>{r.quantity}</td>
                  <td style={{ padding: "6px 4px", textAlign: "right", color: T.textSecondary }}>{r.reorderLevel}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </WidgetShell>
  );
}
