import React, { useEffect, useState } from "react";
import { applyTheme, WidgetShell, Heading, EmptyState, T } from "../_shared";
import { textOf, parseJson } from "../_shared/parse";
import type { ToolResult, WidgetProps } from "../_shared/types";

type PlanSummary = {
  plan?: string;
  planName?: string;
  priceCents?: number;
  limits?: { toolCalls?: number; semanticSearches?: number; jobs?: number; seats?: number };
  usage?: { month?: string; toolCalls?: number; semanticSearches?: number; jobs?: number };
  resetsAt?: string;
  upgrade?: { plan?: string; priceCents?: number; checkoutUrl?: string | null } | null;
  showUpgrade?: boolean;
};

function usageRow(label: string, used: number, limit: number) {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const color = percent >= 90 ? T.danger : T.accent;
  return (
    <div key={label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: T.text }}>
        <span>{label}</span>
        <span style={{ color: T.textSecondary }}>
          {used.toLocaleString()} of {limit.toLocaleString()} ({percent}%)
        </span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: T.bgSecondary, overflow: "hidden" }}>
        <div style={{ width: `${percent}%`, height: "100%", background: color }} />
      </div>
    </div>
  );
}

export function App({ result, app, theme }: WidgetProps) {
  const [summary, setSummary] = useState<PlanSummary | null>(null);
  const [message, setMessage] = useState<string>("Waiting for tool result…");

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (!result) return;
    const structured = (result as unknown as { structuredContent?: unknown }).structuredContent;
    const parsed =
      structured && typeof structured === "object"
        ? (structured as PlanSummary)
        : parseJson<PlanSummary>(textOf(result));
    if (!parsed || !parsed.plan) {
      setSummary(null);
      setMessage(textOf(result) || "No plan information was returned.");
      return;
    }
    setSummary(parsed);
    setMessage("");
  }, [result]);

  useEffect(() => {
    if (!app || !summary?.plan) return;
    try {
      app.updateModelContext({
        content: [{
          type: "text",
          text: `Company plan: ${summary.planName ?? summary.plan}. This month: ${summary.usage?.toolCalls ?? 0} of ${summary.limits?.toolCalls ?? 0} tool calls, ${summary.usage?.semanticSearches ?? 0} of ${summary.limits?.semanticSearches ?? 0} semantic searches, ${summary.usage?.jobs ?? 0} of ${summary.limits?.jobs ?? 0} background jobs.`,
        }],
      });
    } catch {
      // Hosts without model-context support ignore this.
    }
  }, [app, summary]);

  const usage = summary?.usage;
  const limits = summary?.limits;
  const upgrade = summary?.upgrade;

  return (
    <WidgetShell>
      <Heading sub={summary?.showUpgrade && summary?.priceCents ? `$${(summary.priceCents / 100).toFixed(2)} / month` : undefined}>
        {summary?.planName ? `${summary.planName} plan` : "Plan and usage"}
      </Heading>
      {message && <EmptyState message={message} />}
      {summary && usage && limits && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {usageRow("Tool calls", Number(usage.toolCalls ?? 0), Number(limits.toolCalls ?? 0))}
          {usageRow("Semantic searches", Number(usage.semanticSearches ?? 0), Number(limits.semanticSearches ?? 0))}
          {usageRow("Background jobs", Number(usage.jobs ?? 0), Number(limits.jobs ?? 0))}
          {summary.resetsAt && (
            <span style={{ fontSize: 12, color: T.textSecondary }}>
              Limits reset at {summary.resetsAt}.
            </span>
          )}
          {summary?.showUpgrade && upgrade?.checkoutUrl ? (
            <button
              type="button"
              onClick={() => {
                if (app?.openLink) {
                  void app.openLink({ url: upgrade.checkoutUrl as string });
                } else if (typeof window !== "undefined") {
                  window.open(upgrade.checkoutUrl as string, "_blank", "noopener,noreferrer");
                }
              }}
              style={{ fontSize: 13, color: T.accent, fontWeight: 600, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left" }}
            >
              Upgrade to the {upgrade.plan} plan (opens Stripe outside the chat)
            </button>
          ) : summary?.showUpgrade && summary.plan !== "team" && upgrade ? (
            <span style={{ fontSize: 12, color: T.textSecondary }}>
              To upgrade to the {upgrade.plan} plan, ask a company owner or admin in the chat.
            </span>
          ) : summary?.showUpgrade ? (
            <span style={{ fontSize: 12, color: T.textSecondary }}>You are on the highest plan.</span>
          ) : null}
        </div>
      )}
    </WidgetShell>
  );
}
