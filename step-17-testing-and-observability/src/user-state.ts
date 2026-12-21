/**
 * Per-user state for the MCP server, in a Cloudflare Durable Object.
 *
 * A Durable Object is one named instance with its own storage. Every request
 * for the same name reaches the same object, so reads and writes are strongly
 * consistent: two parallel writes cannot both read a stale count.
 *
 * The object name is built ONLY from the verified tenant (the company and user
 * the access token proves), never from a tool argument. If the model could
 * choose the name, it could choose another user's draft.
 */
import { DurableObject } from "cloudflare:workers";
import type { Tenant } from "./tenant";
import { tenantUserObjectName } from "./tenant";

/** Cloudflare rejects object names longer than 1,024 bytes. */
const MAX_OBJECT_NAME_BYTES = 1024;

/** One line of a draft order, before it becomes a real order. */
export type DraftLine = { productId: string; quantity: number };

/** A draft order that a signed-in user builds over several tool calls. */
export type Draft = {
  /** Fixed when the draft starts, so a retried submit cannot make a second order. */
  orderId: string;
  /** Null until the user says which customer the order is for. */
  customerId: string | null;
  /** Null until the user gives an order date (YYYY-MM-DD). */
  orderDate: string | null;
  items: DraftLine[];
  /** Epoch milliseconds of the last change; the alarm uses it to expire drafts. */
  updatedAt: number;
};

/** Storage key of the draft inside one user's object. */
const DRAFT_KEY = "draft";

/** A draft left untouched for this long is deleted by the object's alarm. */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/** Write tools: at most this many calls per user in one minute. */
export const RATE_LIMIT_MAX = 20;

/** The length of the rate-limit window: one minute. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** Storage key of the recent write-call times inside one user's object. */
const RATE_LIMIT_KEY = "writeRateLimit";

/** The answer to one write-tool call: allowed now, or when to try again. */
export type RateLimitDecision = {
  allowed: boolean;
  limit: number;
  /** Calls the user has left in the current minute. */
  remaining: number;
  /** Epoch milliseconds when the next call will pass; 0 when allowed. */
  retryAt: number;
  /** Whole seconds until the next call will pass; 0 when allowed. */
  retryInSeconds: number;
};

/**
 * The name of one user's object: org:<orgId>:user:<userId> (built by tenantUserObjectName).
 *
 * The company comes first, so the same user ID in two companies is two
 * different objects and two different drafts.
 */
export function userStateName(tenant: Pick<Tenant, "orgId" | "userId">): string {
  const { orgId, userId } = tenant;
  if (typeof orgId !== "string" || orgId === "" || typeof userId !== "string" || userId === "") {
    // A missing company or user means the request never reached a verified
    // tenant. Refuse rather than guess a name that might be shared.
    throw new Error("Refusing to name a UserState object without a verified company and user.");
  }
  // tenantUserObjectName reads only orgId and userId, so this narrow view of a
  // Tenant is enough for it.
  const name = tenantUserObjectName({ orgId, userId } as Tenant);
  if (new TextEncoder().encode(name).length > MAX_OBJECT_NAME_BYTES) {
    throw new Error("The Durable Object name is longer than Cloudflare's 1,024-byte limit.");
  }
  return name;
}

/** The Durable Object namespace bound to the Worker. */
export type UserStateBinding = DurableObjectNamespace<UserState>;

/** The part of the Worker's env this module needs. */
export type UserStateEnv = { USER_STATE: UserStateBinding };

/**
 * Get the signed-in user's object.
 *
 * Tools call this and get the same object on every call, whichever copy of the
 * Worker answers the request.
 */
export function userState(env: UserStateEnv, tenant: Tenant): ReturnType<UserStateBinding["getByName"]> {
  return env.USER_STATE.getByName(userStateName(tenant));
}

/**
 * One instance per signed-in user, holding that user's draft order and
 * write-call count.
 *
 * The class is defined in the same Worker that serves `/mcp`, and it is
 * declared in `cloudflare.config.ts` as `UserState` with SQLite storage.
 *
 * When no request reaches an object, Cloudflare may unload it from memory after
 * a short idle time (about 10 seconds). Its stored data and its alarm stay. A
 * later request loads it again with the same data, and at the alarm time
 * Cloudflare wakes it on its own to run `alarm()`. Nothing is kept in memory
 * between requests, so a wake-up always reads the truth from storage.
 */
export class UserState extends DurableObject {
  /** Read this user's draft, or undefined when the user has no draft. */
  async getDraft(): Promise<Draft | undefined> {
    return this.ctx.storage.get<Draft>(DRAFT_KEY);
  }

  /**
   * Save the draft. Called by the draft tools, one small write per change.
   *
   * Every save also moves the alarm to 24 hours after this change, so a user who
   * keeps working on a draft keeps it, and a draft left alone expires.
   */
  async saveDraft(draft: Draft): Promise<void> {
    await this.ctx.storage.put(DRAFT_KEY, draft);
    await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
  }

  /**
   * Forget the draft, after it was submitted or when the user clears it.
   * The alarm goes too, because nothing is left for it to clean.
   */
  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete(DRAFT_KEY);
    await this.ctx.storage.deleteAlarm();
  }

  /**
   * Alarm handler: Cloudflare calls this at the set time, even when no requests
   * arrive. It deletes a draft that has been untouched for 24 hours.
   *
   * Alarms are "at least once": one can be a little late, or early when a save
   * moved it. So the handler checks the draft's own time and re-arms when the
   * draft is still fresh, instead of trusting the alarm time.
   */
  async alarm(): Promise<void> {
    const draft = await this.getDraft();
    if (!draft) return;
    if (Date.now() - draft.updatedAt < DRAFT_TTL_MS) {
      await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
      return;
    }
    await this.ctx.storage.delete(DRAFT_KEY);
  }

  /**
   * Count one write-tool call against this user's limit.
   *
   * The window is the last minute, kept as the times of the calls that count.
   * A blocked call is not stored, so waiting never pushes the time further out.
   * The read, the count and the write have no other `await` between them, so two
   * requests to this one object cannot both take the last free slot.
   */
  async noteWrite(): Promise<RateLimitDecision> {
    const now = Date.now();
    const stored = (await this.ctx.storage.get<number[]>(RATE_LIMIT_KEY)) ?? [];
    // Keep the calls inside the window only, oldest first.
    const recent = stored.filter((at) => now - at < RATE_LIMIT_WINDOW_MS).sort((a, b) => a - b);

    if (recent.length >= RATE_LIMIT_MAX) {
      // The oldest counted call frees a slot when its minute is over.
      const retryAt = recent[0] + RATE_LIMIT_WINDOW_MS;
      return {
        allowed: false,
        limit: RATE_LIMIT_MAX,
        remaining: 0,
        retryAt,
        retryInSeconds: Math.max(1, Math.ceil((retryAt - now) / 1000)),
      };
    }

    recent.push(now);
    await this.ctx.storage.put(RATE_LIMIT_KEY, recent);
    return {
      allowed: true,
      limit: RATE_LIMIT_MAX,
      remaining: RATE_LIMIT_MAX - recent.length,
      retryAt: 0,
      retryInSeconds: 0,
    };
  }
}
