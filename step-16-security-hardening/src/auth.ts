import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { jwt, organization } from "better-auth/plugins";
import { sso } from "@better-auth/sso";
import { mcp } from "@better-auth/mcp";
import { drizzle } from "drizzle-orm/d1";
// The generated Drizzle schema (users, sessions, oauth clients, orgs, ...).
// It is created by `npx auth generate ...` and then imported here so the
// adapter knows the real table objects, not just names.
import * as schema from "./auth-schema";

export type AuthEnv = {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
};

// A stable, URL-safe slug for a user's personal company. The first 8 chars of
// the user id are enough to keep it unique per user and readable in demos.
function personalSlug(userId: string) {
  return `personal-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toLowerCase()}`;
}

function newId() {
  return crypto.randomUUID().replace(/-/g, "");
}

export function createAuth(env: AuthEnv) {
  // A Drizzle handle over the D1 binding. D1 speaks over HTTP (no long-lived
  // socket), which is the right shape for Workers (see the Cloudflare guide).
  const db = drizzle(env.DB);

  // The canonical protected-resource identifier for this MCP server. MCP clients
  // request tokens for this exact resource and the token's audience must match.
  // It must be the /mcp URL with no query, fragment or credentials.
  const resource = `${env.BETTER_AUTH_URL}/mcp`;

  // We capture the constructed instance so hooks below can call its internal
  // APIs. Declared with `let` because the hooks close over it but run later.
  let auth!: ReturnType<typeof build>;

  const build = () =>
    betterAuth({
      // Public origin of this Worker (e.g. https://learn-mcp-step-11.<sub>.workers.dev).
      // Better Auth uses it as the issuer and to build discovery/redirect URLs.
      baseURL: env.BETTER_AUTH_URL,

      // Signs sessions and tokens. Required. Keep it out of source control.
      secret: env.BETTER_AUTH_SECRET,

      // D1 (SQLite) through Drizzle. `schema` gives the adapter the real table
      // objects so queries work and the CLI can reason about the shape.
      database: drizzleAdapter(db, { provider: "sqlite", schema }),

      // The MCP plugin provides the OAuth /token endpoint; disable the generic
      // Better Auth token route so there is only one token issuer.
      disabledPaths: ["/token"],

      // Cloudflare puts the real client IP in CF-Connecting-IP. Using it keeps
      // per-client rate limiting correct (otherwise every request shares one IP).
      advanced: {
        ipAddress: {
          ipAddressHeaders: ["cf-connecting-ip"],
        },
      },

      // Simple email+password sign-in for local testing. (A production client
      // would likely add SSO via @better-auth/sso; this step keeps sign-in easy.)
      emailAndPassword: {
        enabled: true,
      },

      plugins: [
        // JWT plugin: signs tokens and serves /jwks. disableSettingJwtHeader
        // prevents a session JWT from being set on normal responses (see above).
        jwt({
          disableSettingJwtHeader: true,
          // This step's sign-in database is shared with steps 13-15, whose
          // signing key uses EdDSA. Use our own key type (ES256) so step-16
          // creates a separate key encrypted with its own secret instead of
          // trying to decrypt the older key.
          jwks: {
            keyPairConfig: { alg: "ES256" },
            keyPairConfigs: [{ alg: "EdDSA", crv: "Ed25519" }],
          },
        }),

        // Organization plugin: companies (tenants) + roles.
        // creatorRole "admin" means whoever creates a company becomes its admin.
        // A newly added member defaults to the "member" role (the plugin default).
        organization({
          creatorRole: "admin",
        }),

        // SSO plugin: lets a company link its own OIDC/SAML identity provider to
        // its organization. Staff who sign in through that provider are added to
        // that organization with the member role (organizationProvisioning).
        sso({
          organizationProvisioning: {
            defaultRole: "member",
          },
        }),

        // MCP plugin = OAuth authorization server + protected-resource metadata.
        mcp({
          // Where the browser goes to sign in, and where it goes to approve a
          // client. These are our own pages (served by this Worker) so the
          // consent screen can show the real client name and requested scopes.
          loginPage: "/sign-in",
          consentPage: "/consent",

          // The protected resource identifier (RFC 8707). Access tokens are
          // audience-bound to this value; /mcp will reject tokens minted for
          // any other resource. Must match the resource /mcp checks for.
          resource,

          // Enable dynamic client registration (DCR) as a fallback for clients
          // that do not support Client ID Metadata Documents (CIMD). CIMD is
          // still advertised and preferred; DCR lets those clients connect.
          allowDynamicClientRegistration: true,
          allowUnauthenticatedClientRegistration: true,
          clientRegistrationDefaultApplicationType: "infer",

          // Mint the company into the access token. The token already carries
          // the user (sub); adding org_id lets /mcp resolve the tenant without
          // trusting anything the model sends. We pick the user's active org at
          // consent time (set in the session hook below), falling back to their
          // first membership so a fresh sign-in still works.
          customAccessTokenClaims: async ({ user, referenceId }) => {
            if (!user?.id) return {};
            // referenceId is the org selected during consent when present.
            let orgId: string | null = referenceId ?? null;
            if (!orgId) {
              // Fall back: the most recently created membership for this user.
              // Column names are snake_case in D1 (see auth-schema.ts).
              const rows = (await db.$client
                .prepare("select organization_id as organizationId from member where user_id = ? order by rowid desc limit 1")
                .bind(user.id)
                .all()) as { results?: { organizationId?: string }[] };
              orgId = rows.results?.[0]?.organizationId ?? null;
            }
            return orgId ? { org_id: orgId } : {};
          },
        }),

        // CIMD is disabled for now: some clients send a metadata document URL
        // that this server cannot fetch (404). DCR is enabled above as the
        // fallback so those clients can still connect.
      ],

      // Database hooks: keep "every user belongs to a company" true from the
      // very first sign-in, and make sure a session has an active organization
      // so the consent flow can bind the token to a company.
      databaseHooks: {
        user: {
          create: {
            after: async (user) => {
              // Create a personal company for the brand-new user and make them
              // its admin. We insert directly (snake_case D1 columns) so this
              // does not depend on auth.api request context.
              try {
                // Avoid duplicates if a retry replays user creation.
                const existing = (await db.$client
                  .prepare("select id from member where user_id = ? limit 1")
                  .bind(user.id)
                  .all()) as { results?: { id?: string }[] };
                if ((existing.results?.length ?? 0) > 0) return;

                const orgId = newId();
                const now = Date.now();
                const name = `${user.name || "Personal"}'s Workspace`;
                const slug = personalSlug(user.id);
                await db.$client
                  .prepare("insert into organization (id, name, slug, logo, created_at, metadata) values (?, ?, ?, null, ?, null)")
                  .bind(orgId, name, slug, now)
                  .run();
                await db.$client
                  .prepare("insert into member (id, organization_id, user_id, role, created_at) values (?, ?, ?, ?, ?)")
                  .bind(newId(), orgId, user.id, "admin", now)
                  .run();
              } catch (err) {
                // Never block sign-up on org bootstrap; the next request can
                // recover (and we log for debugging).
                console.error("personal org bootstrap failed");
              }
            },
          },
        },
        session: {
          create: {
            before: async (session) => {
              // Ensure the session carries an active organization. The MCP
              // consent flow reads the active org to bind the token to a tenant.
              try {
                if ((session as any).activeOrganizationId) return { data: session };
                const rows = (await db.$client
                  .prepare("select organization_id as organizationId from member where user_id = ? order by rowid desc limit 1")
                  .bind(session.userId)
                  .all()) as { results?: { organizationId?: string }[] };
                const orgId = rows.results?.[0]?.organizationId;
                if (orgId) {
                  return { data: { ...session, activeOrganizationId: orgId } };
                }
              } catch (err) {
                console.error("active org resolution failed");
              }
              return { data: session };
            },
          },
        },
      },
    });

  auth = build();
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;

