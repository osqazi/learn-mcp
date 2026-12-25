import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { forTenantEnv } from "./database";
import type { Tenant } from "./tenant";

export interface PoApprovalParams {
  orgId: string;
  userId: string;
  role: string;
  poId: string;
}

export class PoApprovalWorkflow extends WorkflowEntrypoint<any, PoApprovalParams> {
  async run(event: Readonly<WorkflowEvent<PoApprovalParams>>, step: WorkflowStep) {
    const params = event.payload;
    const tenant: Tenant = { orgId: params.orgId, userId: params.userId, role: params.role as any, tier: "shared", email: "" };

    await step.do("approve", async () => {
      const env = this.env as any;
      const order = await forTenantEnv(env, tenant, (c: any) =>
        c.query(
          "UPDATE purchase_orders SET status='approved', approved_by=$1, approved_at=now(), updated_at=now() WHERE org_id=$2 AND po_id=$3 AND status='draft' RETURNING po_id",
          [params.userId, params.orgId, params.poId],
        ),
      );
      return { approved: ((order as any).rows?.length ?? 0) > 0 };
    });

    await step.sleep("wait-for-delivery", "1 minute");

    await step.do("remind", async () => {
      console.log(JSON.stringify({ event: "po_approval_reminder", orgId: params.orgId, poId: params.poId }));
      return { reminded: true };
    });

    return { poId: params.poId, done: true };
  }
}
