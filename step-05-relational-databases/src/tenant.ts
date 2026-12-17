/**
 * Tenant resolution.
 *
 * The tenant (company + user + role) is derived ONLY from the verified access
 * token and the membership record in D1. Nothing the model sends is trusted.
 *
 * - company (orgId) comes from the verified token claim `org_id` (minted at
 *   consent time by the auth server). We never take a company/user id from a
 *   tool argument.
 * - role is re-checked against the member table on EVERY request, so a removal
 *   or demotion takes effect on the very next call (we do not trust the role
 *   that was true when the token was minted).
 */
export type Tenant = {
  userId: string;
  orgId: string;
  role: "member" | "admin" | string;
  email?: string;
};

export type TenantResult =
  | { ok: true; tenant: Tenant }
  | { ok: false; status: number; message: string };

/**
 * Resolve and authorize the tenant for this request.
 *
 * @param db     D1 binding (auth DB) used to confirm membership + current role.
 * @param claims Verified JWT access-token claims (from requireMcpAuth).
 */
export async function resolveTenant(
  db: D1Database,
  claims: Record<string, unknown>,
): Promise<TenantResult> {
  const userId = typeof claims.sub === "string" ? claims.sub : null;
  // org_id is the custom claim we mint in customAccessTokenClaims.
  const orgId = typeof claims.org_id === "string" ? (claims.org_id as string) : null;

  if (!userId) {
    return { ok: false, status: 401, message: "Access token is missing the subject (sub) claim." };
  }
  if (!orgId) {
    return {
      ok: false,
      status: 403,
      message:
        "Access token is not bound to a company (missing org_id). Reconnect and approve access to a company.",
    };
  }

  // Re-check membership + role on EVERY request (never trust a cached/stale role).
  // Column names are snake_case in D1 (see auth-schema.ts).
  const row = await db
    .prepare("select role from member where user_id = ?1 and organization_id = ?2 limit 1")
    .bind(userId, orgId)
    .first<{ role: string }>();

  if (!row) {
    // Either not a member, or removed since the token was issued.
    return {
      ok: false,
      status: 403,
      message:
        "You are not a member of this company (or your access was removed). Ask an admin to re-invite you, then reconnect.",
    };
  }

  const email = typeof claims.email === "string" ? (claims.email as string) : undefined;
  return { ok: true, tenant: { userId, orgId, role: row.role, email } };
}

// Small JSON error body for denied /mcp requests (used before the MCP handler
// runs, i.e. when auth/tenant resolution fails after the token check).
export function forbidden(message: string, status = 403): Response {
  return new Response(JSON.stringify({ error: "forbidden", message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
