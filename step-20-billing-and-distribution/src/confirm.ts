// Sealed confirmation state for destructive tools (step 17).
//
// A stateless server cannot keep a pending action in memory between the
// confirmation prompt and the retry. It seals the confirmation context
// (company, user, tool and arguments) and a short expiry into an opaque token
// using the MCP SDK v2 `createRequestStateCodec` (HMAC-SHA256 with a
// constant-time check). The client echoes the token back on the retry and the
// server refuses it if it is missing, changed, expired or belongs to another
// user or company.
//
// Two flows use the same token:
// - Clients that support elicitation get an `input_required` result with a
//   form-mode elicitation. The token travels in `requestState` and the SDK
//   verifies it with the `ServerOptions.requestState.verify` hook before the
//   tool runs again.
// - Clients without elicitation get the two-call fallback: the first call
//   returns a summary and the token in `confirmationToken`; the second call
//   must send it back in the tool arguments.
//
// The key comes from the CONFIRMATION_STATE_KEY Worker secret. In tests (or any
// environment where the secret is absent) a documented dev fallback is used so
// the flow still works; production MUST set the secret.

import { acceptedContent, createRequestStateCodec, inputRequired } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

const DEV_FALLBACK_KEY = "dev-only-confirmation-key-change-in-production";

/** How long a confirmation token stays valid. */
export const CONFIRMATION_TTL_SECONDS = 300;

function secret(): string {
  return (env as { CONFIRMATION_STATE_KEY?: string; BETTER_AUTH_SECRET?: string }).CONFIRMATION_STATE_KEY
    || (env as { BETTER_AUTH_SECRET?: string }).BETTER_AUTH_SECRET
    || DEV_FALLBACK_KEY;
}

/** The verified company and user from the request context, never tool input. */
function tenantBinding(ctx: unknown): string {
  const tenant = (ctx as { http?: { authInfo?: { tenant?: { orgId?: string; userId?: string } } } } | undefined)?.http?.authInfo?.tenant;
  if (!tenant?.orgId || !tenant?.userId) {
    throw new Error("missing verified tenant for confirmation state");
  }
  return `${tenant.orgId}:${tenant.userId}`;
}

function codec(ttlSeconds = CONFIRMATION_TTL_SECONDS) {
  return createRequestStateCodec({
    key: secret(),
    ttlSeconds,
    bind: (ctx) => tenantBinding(ctx),
  });
}

/** Deterministic JSON so the same arguments always give the same digest. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type ConfirmationPayload = { tool: string; argsDigest: string };

async function argsDigest(tool: string, args: unknown): Promise<string> {
  return sha256Hex(stableStringify({ tool, args }));
}

export type SealConfirmationInput = {
  tool: string;
  args: unknown;
  ctx: unknown;
  ttlSeconds?: number;
};

/** Mint a sealed confirmation token bound to company, user, tool and arguments. */
export async function sealConfirmation(input: SealConfirmationInput): Promise<string> {
  const payload: ConfirmationPayload = {
    tool: input.tool,
    argsDigest: await argsDigest(input.tool, input.args),
  };
  return codec(input.ttlSeconds).mint(payload, input.ctx as never);
}

export type VerifyConfirmationResult =
  | { ok: true; payload: ConfirmationPayload }
  | { ok: false; reason: "malformed" | "tampered" | "expired" | "other_user_or_company" | "other_tool" | "changed_arguments" };

async function verifyToken(
  token: string,
  tool: string,
  args: unknown,
  ctx: unknown,
): Promise<VerifyConfirmationResult> {
  let payload: ConfirmationPayload;
  try {
    payload = (await codec().verify(token, ctx as never)) as ConfirmationPayload;
  } catch (error) {
    const message = error instanceof Error ? error.message : "malformed";
    if (message === "expired") return { ok: false, reason: "expired" };
    if (message === "bind") return { ok: false, reason: "other_user_or_company" };
    if (message === "mac") return { ok: false, reason: "tampered" };
    return { ok: false, reason: "malformed" };
  }
  if (!payload || typeof payload.tool !== "string" || typeof payload.argsDigest !== "string") {
    return { ok: false, reason: "malformed" };
  }
  if (payload.tool !== tool) return { ok: false, reason: "other_tool" };
  if (payload.argsDigest !== (await argsDigest(tool, args))) return { ok: false, reason: "changed_arguments" };
  return { ok: true, payload };
}

/**
 * Check that a sealed payload (already verified by the SDK) belongs to this
 * tool and these exact arguments. Used by URL-mode flows that read requestState
 * from the retried request.
 */
export async function requestStateMatches(
  payload: ConfirmationPayload | undefined | null,
  input: { tool: string; args: unknown },
): Promise<"ok" | "other_tool" | "changed_arguments" | "malformed"> {
  if (!payload || typeof payload.tool !== "string" || typeof payload.argsDigest !== "string") return "malformed";
  if (payload.tool !== input.tool) return "other_tool";
  if (payload.argsDigest !== (await argsDigest(input.tool, input.args))) return "changed_arguments";
  return "ok";
}

/** Verify a token sent through the two-call fallback (`confirmationToken`). */
export async function verifyConfirmation(
  token: string,
  input: { tool: string; args: unknown; ctx: unknown },
): Promise<VerifyConfirmationResult> {
  return verifyToken(token, input.tool, input.args, input.ctx);
}

/**
 * `ServerOptions.requestState.verify` hook. The SDK calls this before every
 * handler run that carries an echoed `requestState`. A throw makes the SDK
 * answer `-32602 Invalid or expired requestState`.
 */
export async function verifyRequestState(state: string, ctx: unknown): Promise<ConfirmationPayload> {
  return (await codec().verify(state, ctx as never)) as ConfirmationPayload;
}

const confirmationFormSchema = z.object({ confirm: z.string().max(200) });

function elicitationCapability(ctx: unknown): { form?: unknown; url?: unknown } | undefined {
  const envelope = (ctx as { mcpReq?: { envelope?: Record<string, unknown> } } | undefined)?.mcpReq?.envelope;
  if (!envelope) return undefined;
  const capabilities = envelope["io.modelcontextprotocol/clientCapabilities"] as
    | { elicitation?: { form?: unknown; url?: unknown } }
    | undefined;
  const elicitation = capabilities?.elicitation;
  return elicitation && typeof elicitation === "object" ? elicitation : undefined;
}

function supportsElicitation(ctx: unknown): boolean {
  return Boolean(elicitationCapability(ctx));
}

/**
 * True only when the client declared URL-mode elicitation support. A client
 * with form-only elicitation (`elicitation: {}` or `{ form: {} }`) gets the
 * plain upgrade link instead, so no form ever asks for card details.
 */
export function supportsUrlElicitation(ctx: unknown): boolean {
  const capability = elicitationCapability(ctx);
  return Boolean(capability && typeof capability.url === "object" && capability.url !== null);
}

export type ConfirmActionResult =
  | { kind: "proceed" }
  | { kind: "input_required"; result: ReturnType<typeof inputRequired> }
  | { kind: "fallback"; token: string }
  | { kind: "refused"; reason: string };

/**
 * Ask the user to confirm a destructive action before it runs.
 *
 * The caller passes the exact action arguments (without any confirmation
 * token), the context and the text the user must type in the form (for
 * example the order ID). The token is bound to the tool and those arguments.
 */
export async function confirmAction(input: {
  tool: string;
  args: unknown;
  ctx: unknown;
  confirmationToken?: string;
  expectedText: string;
  message: string;
}): Promise<ConfirmActionResult> {
  const { tool, args, ctx, confirmationToken, expectedText, message } = input;

  // Two-call fallback: the retry sends the sealed token in the tool arguments.
  if (confirmationToken) {
    const verified = await verifyConfirmation(confirmationToken, { tool, args, ctx });
    if (!verified.ok) return { kind: "refused", reason: verified.reason };
    return { kind: "proceed" };
  }

  // Elicitation retry: the SDK verified requestState with our hook and lifted
  // the form answers into ctx.mcpReq.inputResponses.
  const req = (ctx as { mcpReq?: { requestState?: <T>() => T | undefined; inputResponses?: Record<string, unknown> } } | undefined)?.mcpReq;
  const requestState = req?.requestState?.<ConfirmationPayload>();
  if (requestState) {
    if (requestState.tool !== tool) return { kind: "refused", reason: "other_tool" };
    if (requestState.argsDigest !== (await argsDigest(tool, args))) {
      return { kind: "refused", reason: "changed_arguments" };
    }
    const content = acceptedContent(req?.inputResponses, "confirm", confirmationFormSchema);
    if (!content) return { kind: "refused", reason: "the user declined or cancelled the confirmation" };
    if (content.confirm.trim() !== expectedText) {
      return { kind: "refused", reason: "the typed confirmation text did not match" };
    }
    return { kind: "proceed" };
  }

  const token = await sealConfirmation({ tool, args, ctx });
  if (supportsElicitation(ctx)) {
    return {
      kind: "input_required",
      result: inputRequired({
        inputRequests: {
          confirm: inputRequired.elicit({
            message: `${message} To confirm, type ${expectedText} in the form. Do not enter passwords, tokens or payment details.`,
            requestedSchema: z.object({
              confirm: z.string().max(200).describe(`Type ${expectedText} to confirm. Leave blank to cancel.`),
            }),
          }),
        },
        requestState: token,
      }),
    };
  }
  return { kind: "fallback", token };
}

/** Optional input field every confirmed tool accepts for the two-call fallback. */
export const confirmationTokenField = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .optional()
  .describe("Sealed confirmation token returned by the first call of this tool. Omit it on the first call.");
