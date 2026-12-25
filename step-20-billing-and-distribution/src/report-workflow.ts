import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { planStillCovers, readCompanyPlan, type PlanId } from "./billing";
import { createDatabaseClient, forTenant } from "./database";
import type { TenantContext } from "./database";

// Tenant envelope carried by every Workflow run. It is sealed at start time and
// re-checked against the database before any consequential action.
export interface ReportParams {
  orgId: string;
  userId: string;
  role: string;
  /** Plan when the report started. Optional for runs queued before this field existed. */
  plan?: PlanId;
}

interface ReportSummary {
  totalOrders: number;
  totalRevenue: string;
  byMonth: Array<{ month: string; orders: number; revenue: string }>;
  byProduct: Array<{ productId: string; units: number; revenue: string }>;
  byCustomer: Array<{ customerId: string; orders: number; revenue: string }>;
}

export class GenerateSalesReport extends WorkflowEntrypoint<Cloudflare.Env, ReportParams> {
  async run(event: Readonly<WorkflowEvent<ReportParams>>, step: WorkflowStep) {
    const params = event.payload;
    const tenant: TenantContext = { orgId: params.orgId };
    const runId = event.instanceId ?? crypto.randomUUID();
    const reportId = `report-${runId}`;
    const startedPlan: PlanId = params.plan ?? "free";

    const refuseReport = async (stepName: string, reason: string): Promise<void> => {
      const conn = this.env.HYPERDRIVE.connectionString;
      await forTenant(conn, tenant, async (client) => {
        await client.query(
          "INSERT INTO reports (org_id, report_id, run_id, user_id, status, current_step, error) " +
            "VALUES ($1, $2, $3, $4, 'refused', $5, $6) " +
            "ON CONFLICT (org_id, report_id) DO UPDATE SET status = 'refused', current_step = EXCLUDED.current_step, error = EXCLUDED.error, updated_at = now()",
          [params.orgId, reportId, runId, params.userId, stepName, reason],
        );
      });
    };

    // Run-time check: return a reason when the plan that started this report is
    // gone. Throws when the plan cannot be read, so the step retries.
    const planLostReason = async (): Promise<string | null> => {
      const current = await readCompanyPlan(this.env, { orgId: params.orgId });
      if (planStillCovers(startedPlan, current.plan)) return null;
      return (
        `The company's plan changed from ${startedPlan} to ${current.plan} while this report was queued, ` +
        "so the report stopped instead of finishing on a plan the company no longer has."
      );
    };

    function monthSpan(minDate: string | null, maxDate: string | null): number {
      if (!minDate || !maxDate) return 0;
      const [y1, m1] = minDate.split("-").map(Number);
      const [y2, m2] = maxDate.split("-").map(Number);
      if (!Number.isFinite(y1) || !Number.isFinite(m1) || !Number.isFinite(y2) || !Number.isFinite(m2)) return 0;
      return (y2 - y1) * 12 + (m2 - m1);
    }

    // Step 1: read orders and count them, plus the date span so we know whether
    // the report covers more than a year and needs the user's confirmation.
    const readResult = await step.do("read-orders", async () => {
      const conn = this.env.HYPERDRIVE.connectionString;
      const lostReason = await planLostReason();
      if (lostReason) {
        await refuseReport("read-orders", lostReason);
        return { refused: true, total: 0, minDate: null, maxDate: null };
      }
      let total = 0;
      let minDate: string | null = null;
      let maxDate: string | null = null;
      const client = createDatabaseClient(conn);
      await client.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [params.orgId]);
        const res = await client.query("SELECT count(*)::int AS n, min(order_date)::text AS mn, max(order_date)::text AS mx FROM orders WHERE org_id = $1", [params.orgId]);
        total = Number(res.rows[0]?.n ?? 0);
        minDate = (res.rows[0]?.mn as string | null) ?? null;
        maxDate = (res.rows[0]?.mx as string | null) ?? null;
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        await client.end().catch(() => undefined);
      }
      // Record progress so tasks/get can show the current step.
      await forTenant(conn, tenant, async (c) => {
        await c.query(
          "INSERT INTO reports (org_id, report_id, run_id, user_id, status, current_step) " +
            "VALUES ($1, $2, $3, $4, 'running', 'read-orders') " +
            "ON CONFLICT (org_id, report_id) DO UPDATE SET status = 'running', current_step = 'read-orders', updated_at = now()",
          [params.orgId, reportId, runId, params.userId],
        );
      }).catch(() => undefined);
      return { refused: false, total, minDate, maxDate };
    });

    // A cancellation or downgrade before the first read stops the report here.
    if (readResult.refused) return { reportId, runId };

    const needsApproval = monthSpan(readResult.minDate, readResult.maxDate) > 12;

    // Step 2: compute summaries from the normalized tables.
    const summary = await step.do("compute-summary", async (): Promise<ReportSummary> => {
      const conn = this.env.HYPERDRIVE.connectionString;
      const s = await forTenant(conn, tenant, async (client) => {
        const monthRes = await client.query(
          "SELECT to_char(o.order_date, 'YYYY-MM') AS month, count(distinct o.order_id)::int AS orders, coalesce(sum(oi.quantity * oi.unit_price), 0)::text AS revenue " +
            "FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id " +
            "WHERE o.org_id = $1 GROUP BY 1 ORDER BY 1",
          [params.orgId],
        );
        const productRes = await client.query(
          "SELECT oi.product_id AS product_id, coalesce(sum(oi.quantity), 0)::int AS units, coalesce(sum(oi.quantity * oi.unit_price), 0)::text AS revenue " +
            "FROM order_items oi WHERE oi.org_id = $1 GROUP BY oi.product_id ORDER BY 3 DESC LIMIT 20",
          [params.orgId],
        );
        const customerRes = await client.query(
          "SELECT o.customer_id AS customer_id, count(distinct o.order_id)::int AS orders, coalesce(sum(oi.quantity * oi.unit_price), 0)::text AS revenue " +
            "FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id " +
            "WHERE o.org_id = $1 GROUP BY o.customer_id ORDER BY 3 DESC LIMIT 20",
          [params.orgId],
        );
        return {
          totalOrders: readResult.total,
          totalRevenue: monthRes.rows.reduce((acc: number, r: any) => acc + Number(r.revenue || 0), 0).toFixed(2),
          byMonth: monthRes.rows.map((r: any) => ({ month: r.month, orders: r.orders, revenue: r.revenue })),
          byProduct: productRes.rows.map((r: any) => ({ productId: r.product_id, units: r.units, revenue: r.revenue })),
          byCustomer: customerRes.rows.map((r: any) => ({ customerId: r.customer_id, orders: r.orders, revenue: r.revenue })),
        };
      });
      await forTenant(conn, tenant, async (client) => {
        await client.query("UPDATE reports SET current_step = 'compute-summary', updated_at = now() WHERE org_id = $1 AND report_id = $2", [params.orgId, reportId]);
      }).catch(() => undefined);
      return s;
    });

    if (!needsApproval) {
      // Small report: publish without waiting for confirmation.
      await step.do("save-report", async () => {
        const conn = this.env.HYPERDRIVE.connectionString;
        const lostReason = await planLostReason();
        if (lostReason) {
          await refuseReport("save-report", lostReason);
          return "refused:plan";
        }
        // Authority at run time: the starter may have been removed while the
        // workflow was running, so re-check D1 right before saving.
        const stillMember = await this.env.DB.prepare(
          "SELECT 1 AS ok FROM member WHERE organization_id = ?1 AND user_id = ?2",
        ).bind(params.orgId, params.userId).first<{ ok: number }>();
        if (!stillMember) {
          await forTenant(conn, tenant, async (client) => {
            await client.query(
              "UPDATE reports SET status = 'refused', current_step = 'save-report', error = $3, updated_at = now() WHERE org_id = $1 AND report_id = $2",
              [params.orgId, reportId, "starter is no longer a member of this company"],
            );
          });
          return "refused:authority";
        }
        await forTenant(conn, tenant, async (client) => {
          await client.query(
            "INSERT INTO reports (org_id, report_id, run_id, user_id, status, current_step, summary) " +
              "VALUES ($1, $2, $3, $4, 'completed', 'completed', $5::jsonb) " +
              "ON CONFLICT (org_id, report_id) DO UPDATE SET status = 'completed', current_step = 'completed', summary = EXCLUDED.summary, updated_at = now()",
            [params.orgId, reportId, runId, params.userId, JSON.stringify(summary)],
          );
        });
        return reportId;
      });
      return { reportId, runId };
    }

    // Step 3: save the report (needs approval).
    await step.do("save-report", async () => {
      const conn = this.env.HYPERDRIVE.connectionString;
      const lostReason = await planLostReason();
      if (lostReason) {
        await refuseReport("save-report", lostReason);
        return "refused:plan";
      }
      // Authority at run time: re-check the starter's membership before saving.
      const stillMember = await this.env.DB.prepare(
        "SELECT 1 AS ok FROM member WHERE organization_id = ?1 AND user_id = ?2",
      ).bind(params.orgId, params.userId).first<{ ok: number }>();
      if (!stillMember) {
        await forTenant(conn, tenant, async (client) => {
          await client.query(
            "UPDATE reports SET status = 'refused', current_step = 'save-report', error = $3, updated_at = now() WHERE org_id = $1 AND report_id = $2",
            [params.orgId, reportId, "starter is no longer a member of this company"],
          );
        });
        return "refused:authority";
      }
      await forTenant(conn, tenant, async (client) => {
        await client.query(
          "INSERT INTO reports (org_id, report_id, run_id, user_id, status, current_step, summary) " +
            "VALUES ($1, $2, $3, $4, 'awaiting_approval', 'awaiting_approval', $5::jsonb) " +
            "ON CONFLICT (org_id, report_id) DO UPDATE SET status = 'awaiting_approval', current_step = 'awaiting_approval', summary = EXCLUDED.summary, updated_at = now()",
          [params.orgId, reportId, runId, params.userId, JSON.stringify(summary)],
        );
      });
      return reportId;
    });

    // Step 4: wait for approval.
    let approvedBy: string | null = null;
    let approved = false;
    try {
      const ev = await step.waitForEvent("wait-for-approval", {
        type: "report-approved",
        timeout: "7 days",
      });
      approvedBy = (ev?.payload as { approvedBy?: string } | undefined)?.approvedBy ?? null;
      approved = true;
    } catch {
      approved = false;
    }

    // Brief window so a demotion between approval and publish can be observed.
    // Authority is re-checked against D1 right after this wait.
    await step.sleep("authority-window", "8 seconds");

    // Step 5: publish or refuse, re-checking authority at run time.
    await step.do("publish", async () => {
      const conn = this.env.HYPERDRIVE.connectionString;
      if (!approved) {
        await forTenant(conn, tenant, async (client) => {
          await client.query(
            "UPDATE reports SET status = 'refused', current_step = 'publish', error = $2, updated_at = now() WHERE org_id = $1 AND report_id = $3",
            [params.orgId, "approval timed out", reportId],
          );
        });
        return "refused:timeout";
      }

      // Billing at run time: a cancellation or downgrade while the report waited
      // stops it before it publishes on a plan the company no longer has.
      const lostReason = await planLostReason();
      if (lostReason) {
        await refuseReport("publish", lostReason);
        return "refused:plan";
      }

      // Re-check the approver is still an admin and the starter is still a member.
      // Membership lives in D1 (auth), not Neon, so query it there.
      const approverRow = await this.env.DB.prepare(
        "SELECT 1 AS ok FROM member WHERE organization_id = ?1 AND user_id = ?2 AND role = 'admin'",
      ).bind(params.orgId, approvedBy).first<{ ok: number }>();
      const starterRow = await this.env.DB.prepare(
        "SELECT 1 AS ok FROM member WHERE organization_id = ?1 AND user_id = ?2",
      ).bind(params.orgId, params.userId).first<{ ok: number }>();
      const ok = !!approverRow && !!starterRow;

      if (!ok) {
        await forTenant(conn, tenant, async (client) => {
          await client.query(
            "UPDATE reports SET status = 'refused', current_step = 'publish', error = $2, updated_at = now() WHERE org_id = $1 AND report_id = $3",
            [params.orgId, "approver or starter lost the required role", reportId],
          );
        });
        return "refused:authority";
      }

      await forTenant(conn, tenant, async (client) => {
        await client.query(
          "UPDATE reports SET status = 'completed', current_step = 'publish', approved_by = $2, approved_at = now(), updated_at = now() WHERE org_id = $1 AND report_id = $3",
          [params.orgId, approvedBy, reportId],
        );
      });
      return "completed";
    });

    return { reportId, runId };
  }
}