import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, EmptyState, T } from "../_shared";
import type { ToolResult, WidgetProps } from "../_shared/types";

export function App({ result, app, theme }: WidgetProps) {
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [submitted, setSubmitted] = useState<string | null>(null);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (result) {
      // no-op: keep form usable
    }
  }, [result]);
  return (
    <WidgetShell>
      <Heading>Reorder form</Heading>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
        <label style={{ color: T.text }}>
          Product ID
          <input value={productId} onChange={(e) => setProductId(e.target.value)} style={{ width: "100%", padding: 6, marginTop: 4, background: T.bgSecondary, color: T.text, border: `1px solid ${T.border}`, borderRadius: 4 }} />
        </label>
        <label style={{ color: T.text }}>
          Quantity
          <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} style={{ width: "100%", padding: 6, marginTop: 4, background: T.bgSecondary, color: T.text, border: `1px solid ${T.border}`, borderRadius: 4 }} />
        </label>
        <button
          type="button"
          onClick={() => setSubmitted(`${productId} x ${quantity}`)}
          style={{ padding: "8px 12px", background: T.accent, color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", fontWeight: 600 }}
        >
          Prepare reorder
        </button>
        {submitted && <div style={{ color: T.textSecondary }}>Prepared: {submitted}. Ask the assistant to create the purchase order.</div>}
      </div>
    </WidgetShell>
  );
}
