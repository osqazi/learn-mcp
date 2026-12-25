import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, EmptyState, T } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type Line = { productId?: string; quantity?: number; unitCost?: number };
type PO = { poId?: string; status?: string; supplierId?: string; lines?: Line[] };

export function App({ result, app, theme }: WidgetProps) {
  const [po, setPo] = useState<PO | null>(null);
  const [message, setMessage] = useState("Waiting for tool result…");
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (!result) return;
    const structured = (result as any).structuredContent;
    const parsed = structured?.order ?? parseJson<any>(textOf(result))?.order ?? parseJson<any>(textOf(result));
    if (parsed && (parsed.poId || parsed.status)) {
      setPo(parsed);
      setMessage("");
    } else {
      setPo(null);
      setMessage(textOf(result) || "No purchase order found.");
    }
  }, [result]);
  return (
    <WidgetShell>
      <Heading>{po?.poId ? `Purchase order ${po.poId}` : "Purchase order"}</Heading>
      {message && <EmptyState message={message} />}
      {po && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
          <div style={{ color: T.textSecondary }}>Status: <span style={{ color: T.text, fontWeight: 600 }}>{po.status}</span></div>
          <div style={{ color: T.textSecondary }}>Supplier: {po.supplierId}</div>
          {po.lines && po.lines.length > 0 && (
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 6 }}>
              <thead>
                <tr style={{ textAlign: "left", color: T.textSecondary }}>
                  <th style={{ padding: "4px" }}>Product</th>
                  <th style={{ padding: "4px", textAlign: "right" }}>Qty</th>
                  <th style={{ padding: "4px", textAlign: "right" }}>Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {po.lines.map((l, i) => (
                  <tr key={i} style={{ borderTop: `1px solid ${T.border}` }}>
                    <td style={{ padding: "4px", color: T.text }}>{l.productId}</td>
                    <td style={{ padding: "4px", textAlign: "right", color: T.text }}>{l.quantity}</td>
                    <td style={{ padding: "4px", textAlign: "right", color: T.textSecondary }}>{l.unitCost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </WidgetShell>
  );
}
