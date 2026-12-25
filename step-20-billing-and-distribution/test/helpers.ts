import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { handler } from "../src";
import type { Tenant } from "../src/tenant";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

// Verified tenants as the /mcp route would resolve them (role re-checked per
// request in production; tests pass the resolved tenant explicitly).
export const TENANT_A = { userId: "user-a", orgId: "org-1", role: "admin", tier: "shared" as const, email: "a@example.com" };
export const TENANT_B = { userId: "user-b", orgId: "org-1", role: "member", tier: "shared" as const, email: "b@example.com" };
export const TENANT_OTHER_ORG = { userId: "user-c", orgId: "org-2", role: "admin", tier: "enterprise" as const, email: "c@example.com" };

export function authInfo(tenant: Tenant, listingMode: "full" | "chatgpt" = "full") {
  // Shape matches what src/index.ts passes: verified claims + resolved tenant.
  return { sub: tenant.userId, org_id: tenant.orgId, email: tenant.email, tenant, listingMode } as any;
}

// Call the MCP handler directly with a verified tenant (bypasses HTTP OAuth,
// which is covered by auth.test.ts). This keeps tool tests focused on behaviour.
export async function mcpFetch(request: Request, tenant: Tenant = TENANT_A, listingMode: "full" | "chatgpt" = "full"): Promise<Response> {
  return handler.fetch(request, { authInfo: authInfo(tenant, listingMode) } as any);
}

export { createExecutionContext, waitOnExecutionContext, IncomingRequest };
