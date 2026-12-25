/**
 * Per-company monthly usage counters (step 20), in a Cloudflare Durable Object.
 *
 * One object holds one company's usage for the current UTC month: tool calls,
 * semantic searches and background jobs. The object name is built ONLY from
 * the verified company ID, through the tenant helper (tenantObjectName), never
 * from a tool argument, so one company's usage never counts against another's.
 *
 * The object admits a call atomically: it reads the counter, checks every
 * limit that applies to the call, and writes the new counts without an await
 * between the check and the write. Twenty calls that arrive together are
 * handled one at a time, so they cannot pass a limit of ten.
 */
import { DurableObject } from "cloudflare:workers";
import type { Tenant } from "./tenant";
import { tenantObjectName } from "./tenant";

/** Cloudflare rejects object names longer than 1,024 bytes. */
const MAX_OBJECT_NAME_BYTES = 1024;

/** The three monthly counters a plan limits. */
export type UsageMetric = "toolCalls" | "semanticSearches" | "jobs";

/** Fixed order so checks and responses are deterministic. */
export const USAGE_METRICS: readonly UsageMetric[] = ["toolCalls", "semanticSearches", "jobs"];

export type UsageCounters = Record<UsageMetric, number>;
export type UsageLimits = Record<UsageMetric, number>;

export type AdmitInput = {
  /** The UTC month as YYYY-MM (see usageMonth). */
  month: string;
  /** The company's plan limits for this metric set. */
  limits: UsageLimits;
  /** Counters to add when the call is allowed. Missing counters add 0. */
  increments?: Partial<UsageCounters>;
  /** Counters to check against the limit without adding to them. */
  checkOnly?: UsageMetric[];
};

export type AdmitDecision = {
  allowed: boolean;
  /** Which counter is full when allowed is false; null when allowed. */
  deniedMetric: UsageMetric | null;
  /** The limit of deniedMetric when denied; 0 when allowed. */
  limit: number;
  /** The used count of deniedMetric when denied; 0 when allowed. */
  used: number;
  /** The counters after the increment (allowed) or unchanged (denied). */
  usage: UsageCounters;
  month: string;
  /** When the monthly limit resets (ISO 8601, first moment of next UTC month). */
  resetsAt: string;
};

/** The current UTC month as YYYY-MM. */
export function usageMonth(nowMs = Date.now()): string {
  const now = new Date(nowMs);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** When a month's counters reset: the first moment of the next UTC month. */
export function usageResetsAt(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(monthNumber)) {
    throw new Error("Invalid usage month; expected YYYY-MM.");
  }
  return new Date(Date.UTC(year, monthNumber, 1)).toISOString();
}

/** The name of one company's usage object, built by tenantObjectName from the company ID. */
export function companyUsageName(tenant: Pick<Tenant, "orgId">): string {
  const { orgId } = tenant;
  if (typeof orgId !== "string" || orgId === "") {
    // A missing company means the request never reached a verified tenant.
    // Refuse rather than guess a name that might be shared.
    throw new Error("Refusing to name a CompanyUsage object without a verified company.");
  }
  // tenantObjectName reads only orgId, so this narrow view of a Tenant is enough.
  const name = tenantObjectName({ orgId } as Tenant);
  if (new TextEncoder().encode(name).length > MAX_OBJECT_NAME_BYTES) {
    throw new Error("The Durable Object name is longer than Cloudflare's 1,024-byte limit.");
  }
  return name;
}

/** The Durable Object namespace bound to the Worker. */
export type CompanyUsageBinding = DurableObjectNamespace<CompanyUsage>;

/** The part of the Worker's env this module needs. */
export type CompanyUsageEnv = { COMPANY_USAGE: CompanyUsageBinding };

/** Get the signed-in company's usage object. */
export function companyUsage(env: CompanyUsageEnv, tenant: Tenant): ReturnType<CompanyUsageBinding["getByName"]> {
  return env.COMPANY_USAGE.getByName(companyUsageName(tenant));
}

function emptyCounters(): UsageCounters {
  return { toolCalls: 0, semanticSearches: 0, jobs: 0 };
}

/** Storage key of one month's counters inside the company's object. */
function monthKey(month: string): string {
  return `usage:${month}`;
}

/**
 * One instance per company, holding that company's monthly usage counters.
 *
 * Declared in cloudflare.config.ts as `CompanyUsage` with SQLite storage.
 * Nothing is kept in memory between requests: every call reads the counters
 * from storage, so a wake-up always sees the truth.
 */
export class CompanyUsage extends DurableObject {
  private async readMonth(month: string): Promise<{ counters: UsageCounters; existed: boolean }> {
    const stored = await this.ctx.storage.get<UsageCounters>(monthKey(month));
    return {
      counters: { ...emptyCounters(), ...(stored ?? {}) },
      existed: stored !== undefined,
    };
  }

  /** Read the counters for one month without changing them. */
  async getUsage(month: string): Promise<UsageCounters> {
    return (await this.readMonth(month)).counters;
  }

  /**
   * Check a call against the plan limits and, when allowed, count it.
   *
   * Read, check and write run with no other await between them, so two calls
   * for this one object cannot both take the last free slot. A blocked call
   * adds nothing, so waiting never pushes the count up.
   */
  async admit(input: AdmitInput): Promise<AdmitDecision> {
    const { counters, existed } = await this.readMonth(input.month);
    const resetsAt = usageResetsAt(input.month);
    const increments = input.increments ?? {};
    const checkOnly = input.checkOnly ?? [];

    const toCheck = new Set<UsageMetric>([
      ...USAGE_METRICS.filter((metric) => (increments[metric] ?? 0) > 0),
      ...checkOnly,
    ]);

    for (const metric of USAGE_METRICS) {
      if (!toCheck.has(metric)) continue;
      const add = increments[metric] ?? 0;
      const limit = input.limits[metric];
      // A check-only metric needs one free slot, like a call that adds 1.
      const needed = Math.max(add, 1);
      if (counters[metric] + needed > limit) {
        return {
          allowed: false,
          deniedMetric: metric,
          limit,
          used: counters[metric],
          usage: counters,
          month: input.month,
          resetsAt,
        };
      }
    }

    for (const metric of USAGE_METRICS) {
      const add = increments[metric] ?? 0;
      if (add > 0) counters[metric] += add;
    }
    await this.ctx.storage.put(monthKey(input.month), counters);

    // On the first use of a new month, drop the finished month's counters so
    // the object does not grow forever.
    if (!existed) {
      const keys = await this.ctx.storage.list<UsageCounters>({ prefix: "usage:" });
      for (const key of keys.keys()) {
        if (key !== monthKey(input.month)) await this.ctx.storage.delete(key);
      }
    }

    return {
      allowed: true,
      deniedMetric: null,
      limit: 0,
      used: 0,
      usage: counters,
      month: input.month,
      resetsAt,
    };
  }
}
