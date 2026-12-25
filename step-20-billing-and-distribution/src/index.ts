import type { ServerNotifier } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createServer } from "./server";
import { createAuth } from "./auth";
import { resolveTenant, forbidden } from "./tenant";
import { handleQueueBatch } from "./import-consumer";
import { handleEventQueueBatch } from "./event-consumer";
import type { OrderImportMessage } from "./imports";
import type { UserState } from "./user-state";
import type { CompanyUsage } from "./company-usage";
import { GenerateSalesReport } from "./report-workflow";
import { handleStripeWebhook } from "./billing";

// The Durable Object class must be exported from the entry module so that the
// Worker's `UserState` export in cloudflare.config.ts can bind to it.
export { UserState } from "./user-state";
// The company usage Durable Object (step 20), bound as `CompanyUsage`.
export { CompanyUsage } from "./company-usage";
// The Workflow class must be exported so the `GenerateSalesReport` export in
// cloudflare.config.ts can bind to it.
export { GenerateSalesReport } from "./report-workflow";

// Bindings for this step:
// - DB: D1 for auth data only (users, sessions, OAuth clients, orgs) (step 4).
// - HYPERDRIVE: Neon Postgres for business data, reached only through this
//   binding so the Worker holds no connection string and connections are pooled.
// - USER_STATE: the UserState Durable Object (step 11), one object per signed-in
//   user, holding that user's draft order.
// - ORDER_IMPORTS: producer binding for the bulk order import queue (step 13).
//   The same queue (and its dead-letter queue) arrives through the Worker's
//   queue() consumer handler.
// - BETTER_AUTH_URL / BETTER_AUTH_SECRET: OAuth issuer/origin and signing secret.
//   BETTER_AUTH_URL is a text binding in cloudflare.config.ts; BETTER_AUTH_SECRET is a
//   secret set with `cf workers secrets update` (and in .dev.vars for local dev).
declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      KV: KVNamespace;
      AI: Ai;
      USER_STATE: DurableObjectNamespace<UserState>;
      COMPANY_USAGE: DurableObjectNamespace<CompanyUsage>;
      ORDER_IMPORTS: Queue;
      EVENTS_QUEUE: Queue;
      REPORT_WORKFLOW: Workflow;
      HYPERDRIVE: Hyperdrive;
      HYPERDRIVE_ENTERPRISE?: Hyperdrive;
      BETTER_AUTH_URL: string;
      BETTER_AUTH_SECRET: string;
      CONFIRMATION_STATE_KEY: string;
      STRIPE_SECRET_KEY: string;
      STRIPE_WEBHOOK_SECRET: string;
      LISTING_MODE?: string;
    }
  }
}

export type Env = Cloudflare.Env;

// Notifications travel on the handler's event bus, and only open
// subscriptions/listen streams on this handler hear them. Keep the handler's
// notifier here so every per-request server publishes to that one bus.
let notify: ServerNotifier | undefined;

// The MCP handler is created once when the Worker starts. The factory runs per
// request and receives the verified authInfo (access-token claims) that
// requireMcpAuth validated, so we can build a server scoped to that identity.
export const handler = createMcpHandler((ctx) => createServer(notify, ctx.authInfo), { route: "/mcp" });
notify = handler.notify;

function html(body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>learn-mcp-step-20</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;line-height:1.4}label{display:block;margin:.75rem 0 .25rem}input{width:100%;padding:.5rem;font:inherit}button{margin-top:1rem;padding:.6rem 1rem;font:inherit}code{background:#f4f4f4;padding:.1rem .3rem}</style>
</head><body>${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
}
function escapeAttr(s: string): string {
  return escapeHtml(s);
}

// Embed JSON safely inside a <script> tag (prevents </script> / HTML injection).
function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

// Only allow same-origin relative callback paths to avoid open redirects.
function safeCallbackUrl(value: string | null): string {
  if (!value) return "/";
  // Allow only simple same-origin paths like "/foo?bar=baz".
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  try {
    const u = new URL(value);
    // Permit absolute URLs only when they point back to this same origin.
    if (u.origin === "null") return "/";
    // The caller compares against the current request origin at render time;
    // fall back to "/" here and let same-origin callers pass a relative path.
    return "/";
  } catch {
    return "/";
  }
}

// Minimal sign-in / create-account page. It posts to Better Auth's built-in
// email+password endpoints (mounted under /api/auth by default). This keeps the
// step self-contained (no email provider). A real client would add SSO.
function signInPage(url: URL): Response {
  const rawNext = url.searchParams.get("callbackURL") || url.searchParams.get("redirectTo");
  // Prefer same-origin relative paths; also allow absolute same-origin URLs.
  let next = safeCallbackUrl(rawNext);
  if (next === "/" && rawNext) {
    try {
      const u = new URL(rawNext);
      if (u.origin === url.origin) next = `${u.pathname}${u.search}${u.hash}` || "/";
    } catch {
      // keep default
    }
  }
  const msg = url.searchParams.get("error");
  return html(`
<h1>Sign in</h1>
<p>Sign in to the Step 4 notes server. A personal company is created for you on first sign-in.</p>
${msg ? `<p><strong>Sign-in error:</strong> ${escapeHtml(msg)}</p>` : ""}
<form method="post" action="/api/auth/sign-in/email">
  <input type="hidden" name="callbackURL" value="${escapeAttr(next)}"/>
  <label>Email<input name="email" type="email" required autocomplete="username"/></label>
  <label>Password<input name="password" type="password" required autocomplete="current-password"/></label>
  <button type="submit">Sign in</button>
</form>
<h2>Create an account</h2>
<form method="post" action="/api/auth/sign-up/email">
  <input type="hidden" name="callbackURL" value="${escapeAttr(next)}"/>
  <label>Name<input name="name" type="text" required autocomplete="name"/></label>
  <label>Email<input name="email" type="email" required autocomplete="username"/></label>
  <label>Password (min 8 chars)<input name="password" type="password" required minlength="8" autocomplete="new-password"/></label>
  <button type="submit">Create account</button>
</form>`);
}

function acceptInvitationPage(url: URL): Response {
  const id = url.searchParams.get("id") || "";
  const payload = safeJsonForScript({ id });
  return html(`
<h1>Accept invitation</h1>
<p>Sign in first, then accept the invitation you were given.</p>
<label>Invitation id<input id="inv" value="${escapeAttr(id)}"/></label>
<button id="accept" type="button">Accept</button>
<p id="out"></p>
<script>
  const d = ${payload};
  document.getElementById('accept').addEventListener('click', async () => {
    const out = document.getElementById('out');
    const invitationId = document.getElementById('inv').value;
    try {
      const r = await fetch('/api/auth/organization/accept-invitation', {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ invitationId })
      });
      const j = await r.json().catch(() => null);
      out.textContent = r.ok ? 'Accepted.' : (j && (j.message || j.error)) || ('Failed (' + r.status + ')');
    } catch (e) { out.textContent = String(e && e.message || e); }
  });
</script>`);
}

// Minimal consent page. The MCP OAuth flow redirects here with the signed
// authorization request in the query (oauth_query / client_id / scope ...).
// We show what is being approved and post the decision to Better Auth's consent
// endpoint. Better Auth verifies the signed request.
//
// Important: the consent endpoint only accepts application/json (better-call
// rejects form-encoded with 415). A plain HTML form would submit urlencoded, so
// we post JSON via fetch and then follow the redirect URL the endpoint returns.
function consentPage(url: URL): Response {
  const clientId = url.searchParams.get("client_id") || "unknown client";
  const scope = url.searchParams.get("scope") || "";
  // Preserve the full query so the consent POST can reference the request.
  const oauthQuery = url.searchParams.get("oauth_query") || url.search;
  const payload = safeJsonForScript({ scope, oauthQuery });
  return html(`
<h1>Approve access</h1>
<p><strong>${escapeHtml(clientId)}</strong> wants to access your Step 4 notes server.</p>
<p>Requested scopes: <code>${escapeHtml(scope || "(none)")}</code></p>
<p>Approving lets this client act as you (within these scopes) for this server. Only approve clients you trust.</p>
<p id="err" style="color:#b00"></p>
<div style="display:flex;gap:.5rem;flex-wrap:wrap">
  <button id="approve" type="button">Approve</button>
  <button id="deny" type="button">Deny</button>
</div>
<script>
  const data = ${payload};
  async function submitConsent(accept) {
    const err = document.getElementById('err');
    err.textContent = '';
    try {
      const body = { accept, oauth_query: data.oauthQuery };
      if (accept && data.scope) body.scope = data.scope;
      const r = await fetch('/api/auth/oauth2/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      const out = await r.json().catch(() => null);
      if (r.ok && out && out.redirect && out.url) { window.location.href = out.url; return; }
      err.textContent = (out && (out.message || out.error_description || out.error)) || ('Request failed (' + r.status + ')');
    } catch (e) {
      err.textContent = String(e && e.message || e);
    }
  }
  document.getElementById('approve').addEventListener('click', () => submitConsent(true));
  document.getElementById('deny').addEventListener('click', () => submitConsent(false));
</script>`);
}

function mcpCorsHeaders(): HeadersInit {
  // Public MCP endpoint uses Bearer tokens (not cookies), so wildcard origin is safe.
  // This also allows browser-based MCP clients to preflight.
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-allow-headers":
      "Authorization, Content-Type, mcp-session-id, mcp-protocol-version, Last-Event-ID",
    "access-control-expose-headers": "WWW-Authenticate, mcp-session-id, mcp-protocol-version",
    "access-control-max-age": "86400",
  };
}

function withCors(response: Response, headers: HeadersInit): Response {
  const out = new Response(response.body, response);
  const h = new Headers(headers);
  for (const [k, v] of h.entries()) out.headers.set(k, v);
  return out;
}

export default {
  // Queue consumer (step 13): Cloudflare calls this for each batch of messages
  // on the order-imports queue and on its dead-letter queue.
  async queue(batch: MessageBatch<any>, env: Env, _ctx: ExecutionContext): Promise<void> {
    // Queue names carry the environment prefix, so route by their suffix.
    if (batch.queue.endsWith("-events") || batch.queue.endsWith("-events-dlq")) {
      await handleEventQueueBatch(batch as any, env);
      return;
    }
    await handleQueueBatch(batch as any, env);
  },

  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Stripe webhook (step 20) - there is no signed-in user on this route.
    // The handler checks the raw-body signature, finds the company through one
    // narrow lookup, and sets the tenant before changing the plan in Neon.
    if (url.pathname === "/stripe/webhook") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
      return handleStripeWebhook(request, env);
    }

    // The MCP endpoint (tools/resources/prompts) - protected by OAuth.
    // 1) requireMcpAuth verifies the Bearer access token (signature, issuer,
    //    audience = this server's /mcp resource, expiry, DPoP when used) and,
    //    on failure, returns 401 + WWW-Authenticate pointing at the protected
    //    resource metadata so the client knows how to sign in.
    // 2) We then resolve the tenant from the VERIFIED claims: user = sub,
    //    company = org_id claim (minted at consent, never from tool args), role
    //    = re-read from the member table on EVERY request. A removed/demoted
    //    user is denied on the next call.
    // 3) Only then do we hand the request to the MCP handler, carrying the
    //    verified claims as authInfo so the per-request server is scoped to
    //    this identity.
    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      // CORS preflight must not require auth.
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: mcpCorsHeaders() });
      }

      const auth = createAuth(env);
      const resource = `${env.BETTER_AUTH_URL}/mcp`;

      const authed = requireMcpAuth(auth as any, async (req, claims) => {
        const resolved = await resolveTenant(env.DB, claims as Record<string, unknown>);
        if (!resolved.ok) {
          return forbidden(resolved.message, resolved.status);
        }
        // Pass the verified claims + our resolved tenant to the handler. The
        // factory reads ctx.authInfo (claims) and we also stash the resolved
        // tenant so tool handlers can trust the role without re-querying.
        const authInfo = {
          ...(claims as Record<string, unknown>),
          tenant: resolved.tenant,
          listingMode: env.LISTING_MODE === "chatgpt" ? "chatgpt" : "full",
        };
        return handler.fetch(req, { authInfo: authInfo as any });
      }, { resource });

      const response = await authed(request);
      return withCors(response, mcpCorsHeaders());
    }

    // Browser pages for the OAuth sign-in/consent flow (declared in mcp()).
    if (url.pathname === "/sign-in") return signInPage(url);
    if (url.pathname === "/consent") return consentPage(url);
    if (url.pathname === "/accept-invitation") return acceptInvitationPage(url);

    // Everything else goes to Better Auth: /api/auth/* (sign-in, oauth2,
    // jwks, token, etc.) and /.well-known/* (protected-resource and
    // authorization-server discovery metadata that MCP clients fetch first).
    // Better Auth returns 404 for unknown routes.
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/.well-known/")) {
      if (request.method === "OPTIONS" && url.pathname.startsWith("/.well-known/")) {
        return new Response(null, { status: 204, headers: mcpCorsHeaders() });
      }
      const auth = createAuth(env);
      const response = await auth.handler(request);
      // Discovery metadata may be fetched by browser-based clients.
      if (url.pathname.startsWith("/.well-known/")) {
        return withCors(response, mcpCorsHeaders());
      }
      return response;
    }

    return new Response("Not found", { status: 404 });
  },
};

