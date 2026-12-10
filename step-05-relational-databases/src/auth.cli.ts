/**
 * CLI-only Better Auth config for schema generation.
 *
 * `npx auth generate` loads this file with jiti (Node), not inside the Worker,
 * so it has no real D1 binding. We give the adapter a dummy DB object: schema
 * generation only inspects the options/plugins and the adapter type, it does not
 * execute queries. Runtime code uses the factory in src/auth.ts instead.
 *
 * Run:
 *   npx auth generate --adapter drizzle --dialect sqlite --config src/auth.cli.ts --output src/auth-schema.ts -y
 */
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { drizzle } from "drizzle-orm/d1";
import { createCimdFetcher } from "./cimd";
import * as schema from "./auth-schema";

const DUMMY_DB = {} as D1Database;
const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:8787";
const resource = `${baseURL}/mcp`;
const db = drizzle(DUMMY_DB);

export const auth = betterAuth({
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET || "dev-secret-dev-secret-dev-secret-32chars",
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  disabledPaths: ["/token"],
  advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
  emailAndPassword: { enabled: true },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    organization({ creatorRole: "admin" }),
    mcp({
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource,
      customAccessTokenClaims: async () => ({}),
    }),
    cimd({
      fetchClientMetadataResource: createCimdFetcher(baseURL),
      metadataProfile: "mcp-2026-07-28",
    }),
  ],
});
