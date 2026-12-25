import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, T, inputStyle, buttonStyle } from "../_shared";
import type { WidgetProps } from "../_shared/types";

type Item = { productId: string; quantity: number };
type Pending = { token: string; message: string };

function textOfRes(res: { content?: ReadonlyArray<{ type?: string; text?: string }> }): string {
  return (res.content ?? []).map((c) => (c.type === "text" ? c.text ?? "" : "")).filter(Boolean).join("\n");
}

export function App({ app, theme }: WidgetProps) {
  const [orderId, setOrderId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [items, setItems] = useState<Item[]>([{ productId: "", quantity: 1 }]);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [pending, setPending] = useState<Pending | null>(null);

  function clearPending() {
    if (pending) setPending(null);
  }

  function resetForm() {
    setOrderId("");
    setCustomerId("");
    setOrderDate("");
    setItems([{ productId: "", quantity: 1 }]);
  }

  function formArgs(confirmationToken?: string) {
    return {
      orderId: orderId.trim(),
      customerId: customerId.trim(),
      orderDate: orderDate.trim(),
      items: items.filter((it) => it.productId.trim()).map((it) => ({ productId: it.productId.trim(), quantity: Number(it.quantity) })),
      ...(confirmationToken ? { confirmationToken } : {}),
    };
  }

  useEffect(() => applyTheme(theme), [theme]);

  function updateItem(index: number, patch: Partial<Item>) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  }

  function addItem() {
    setItems((prev) => [...prev, { productId: "", quantity: 1 }]);
  }

  function removeItem(index: number) {
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  }

  async function createOrder(confirmationToken?: string) {
    if (!app) {
      setError("Widget is not connected to the host.");
      return;
    }
    setError("");
    setResult("");
    setSubmitting(true);
    try {
      const res = await app.callServerTool({ name: "create_order", arguments: formArgs(confirmationToken) });
      const text = textOfRes(res);
      const structured = res.structuredContent as { pendingConfirmation?: boolean; confirmationToken?: string } | undefined;
      if (res.isError) {
        setPending(null);
        setError(text || "Order not created.");
      } else if (structured?.pendingConfirmation && structured.confirmationToken) {
        setPending({ token: structured.confirmationToken, message: text || "Confirm this order to create it." });
      } else {
        setPending(null);
        setResult(text || "Order created.");
        resetForm();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tool call failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await createOrder();
  }

  async function handleConfirm() {
    if (!pending) return;
    await createOrder(pending.token);
  }

  return (
    <WidgetShell>
      <Heading>Create order</Heading>
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <label style={{ fontSize: 12, color: T.textSecondary }}>
          Order ID
          <input style={inputStyle} value={orderId} onChange={(e) => { clearPending(); setOrderId(e.target.value); }} required />
        </label>
        <label style={{ fontSize: 12, color: T.textSecondary }}>
          Customer ID
          <input style={inputStyle} value={customerId} onChange={(e) => { clearPending(); setCustomerId(e.target.value); }} required />
        </label>
        <label style={{ fontSize: 12, color: T.textSecondary }}>
          Order date (YYYY-MM-DD)
          <input style={inputStyle} value={orderDate} onChange={(e) => { clearPending(); setOrderDate(e.target.value); }} required />
        </label>
        <div>
          <div style={{ fontSize: 12, color: T.textSecondary, marginBottom: 4 }}>Items</div>
          {items.map((it, i) => (
            <div key={i} style={{ display: "flex", gap: 6, marginBottom: 4 }}>
              <input
                style={{ ...inputStyle, flex: 2 }}
                placeholder="Product ID"
                value={it.productId}
                onChange={(e) => { clearPending(); updateItem(i, { productId: e.target.value }); }}
                required
              />
              <input
                style={{ ...inputStyle, flex: 1 }}
                type="number"
                min={1}
                value={it.quantity}
                onChange={(e) => { clearPending(); updateItem(i, { quantity: Number(e.target.value) }); }}
                required
              />
              <button
                type="button"
                onClick={() => { clearPending(); removeItem(i); }}
                style={{ padding: "6px 8px", fontSize: 12, border: `1px solid ${T.border}`, borderRadius: 4, background: "transparent", color: T.textSecondary, cursor: "pointer" }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => { clearPending(); addItem(); }}
            style={{ padding: "4px 8px", fontSize: 12, border: `1px dashed ${T.border}`, borderRadius: 4, background: "transparent", color: T.textSecondary, cursor: "pointer" }}
          >
            + Add item
          </button>
        </div>
        <button type="submit" disabled={submitting} style={{ ...buttonStyle, opacity: submitting ? 0.7 : 1, cursor: submitting ? "wait" : "pointer" }}>
          {submitting ? "Creating…" : "Create order"}
        </button>
      </form>
      {pending && (
        <div style={{ marginTop: 8, padding: 8, border: `1px solid ${T.border}`, borderRadius: 4, fontSize: 13 }}>
          <div style={{ marginBottom: 8, whiteSpace: "pre-wrap", color: T.text }}>{pending.message}</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={handleConfirm} disabled={submitting} style={{ ...buttonStyle, opacity: submitting ? 0.7 : 1, cursor: submitting ? "wait" : "pointer" }}>
              {submitting ? "Confirming…" : "Confirm order"}
            </button>
            <button type="button" onClick={() => setPending(null)} disabled={submitting} style={{ padding: "8px 12px", fontSize: 13, border: `1px solid ${T.border}`, borderRadius: 4, background: "transparent", color: T.textSecondary, cursor: "pointer" }}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <div style={{ marginTop: 8, padding: 8, color: T.danger, background: "rgba(185,28,28,0.08)", borderRadius: 4, fontSize: 13 }}>{error}</div>}
      {result && <div style={{ marginTop: 8, padding: 8, color: T.text, background: T.bgSecondary, borderRadius: 4, fontSize: 13, whiteSpace: "pre-wrap" }}>{result}</div>}
    </WidgetShell>
  );
}