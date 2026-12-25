import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  companyUsage,
  companyUsageName,
  usageMonth,
  usageResetsAt,
  type AdmitInput,
  type UsageLimits,
} from "../src/company-usage";
import { TENANT_A, TENANT_OTHER_ORG } from "./helpers";

const LIMITS: UsageLimits = { toolCalls: 10, semanticSearches: 5, jobs: 2 };

function freshCompany() {
  return { ...TENANT_A, orgId: `org-usage-${crypto.randomUUID()}` };
}

function usageObject(tenant: { orgId: string; userId: string }) {
  return companyUsage(env as unknown as Cloudflare.Env, tenant as any);
}

function admitInput(month: string, overrides: Partial<AdmitInput> = {}): AdmitInput {
  return { month, limits: LIMITS, increments: { toolCalls: 1 }, ...overrides };
}

describe("company-usage: object name and month helpers", () => {
  it("names the object from the company ID alone: org:<orgId>", () => {
    expect(companyUsageName(TENANT_A)).toBe("org:org-1");
    expect(companyUsageName(TENANT_OTHER_ORG)).toBe("org:org-2");
  });

  it("refuses to name an object without a verified company", () => {
    expect(() => companyUsageName({ orgId: "" })).toThrow(/verified company/);
  });

  it("gives two companies different objects", () => {
    const objects = (env as unknown as Cloudflare.Env).COMPANY_USAGE;
    expect(objects.idFromName(companyUsageName(TENANT_A)).toString()).not.toBe(
      objects.idFromName(companyUsageName(TENANT_OTHER_ORG)).toString(),
    );
  });

  it("uses the UTC month and resets at the first moment of the next UTC month", () => {
    expect(usageMonth(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe("2026-12");
    expect(usageMonth(Date.UTC(2027, 0, 1, 0, 0, 0))).toBe("2027-01");
    expect(usageResetsAt("2026-12")).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("company-usage: monthly limits are counted atomically", () => {
  it("allows calls up to the limit and refuses the next one without counting it", async () => {
    const object = usageObject(freshCompany());
    const month = "2026-12";

    for (let call = 0; call < LIMITS.toolCalls; call++) {
      const decision = await object.admit(admitInput(month));
      expect(decision.allowed).toBe(true);
    }

    const blocked = await object.admit(admitInput(month));
    expect(blocked.allowed).toBe(false);
    expect(blocked.deniedMetric).toBe("toolCalls");
    expect(blocked.limit).toBe(LIMITS.toolCalls);
    expect(blocked.used).toBe(LIMITS.toolCalls);
    expect(blocked.resetsAt).toBe("2027-01-01T00:00:00.000Z");
    expect((await object.getUsage(month)).toolCalls).toBe(LIMITS.toolCalls);
  });

  it("lets exactly 10 of 20 simultaneous calls through when the limit is 10", async () => {
    const object = usageObject(freshCompany());
    const month = "2026-12";

    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => object.admit(admitInput(month))),
    );
    const allowed = decisions.filter((decision) => decision.allowed);
    const blocked = decisions.filter((decision) => !decision.allowed);

    expect(allowed).toHaveLength(LIMITS.toolCalls);
    expect(blocked).toHaveLength(20 - LIMITS.toolCalls);
    expect((await object.getUsage(month)).toolCalls).toBe(LIMITS.toolCalls);
    for (const decision of blocked) {
      expect(decision.deniedMetric).toBe("toolCalls");
      expect(decision.limit).toBe(LIMITS.toolCalls);
    }
  });

  it("counts a semantic search against both counters or against neither", async () => {
    const object = usageObject(freshCompany());
    const month = "2026-12";
    const limits: UsageLimits = { toolCalls: 10, semanticSearches: 1, jobs: 2 };

    const first = await object.admit({
      month,
      limits,
      increments: { toolCalls: 1, semanticSearches: 1 },
    });
    expect(first.allowed).toBe(true);

    const second = await object.admit({
      month,
      limits,
      increments: { toolCalls: 1, semanticSearches: 1 },
    });
    expect(second.allowed).toBe(false);
    expect(second.deniedMetric).toBe("semanticSearches");
    // The refused call did not count as a tool call either.
    const usage = await object.getUsage(month);
    expect(usage.toolCalls).toBe(1);
    expect(usage.semanticSearches).toBe(1);
  });

  it("checks a job limit without counting a refused call", async () => {
    const object = usageObject(freshCompany());
    const month = "2026-12";
    const limits: UsageLimits = { toolCalls: 10, semanticSearches: 5, jobs: 1 };

    await object.admit({ month, limits, increments: { jobs: 1 } });
    const refused = await object.admit({
      month,
      limits,
      increments: { toolCalls: 1 },
      checkOnly: ["jobs"],
    });
    expect(refused.allowed).toBe(false);
    expect(refused.deniedMetric).toBe("jobs");
    const usage = await object.getUsage(month);
    expect(usage.jobs).toBe(1);
    expect(usage.toolCalls).toBe(0);
  });

  it("starts each UTC month at zero and keeps companies apart", async () => {
    const one = usageObject(freshCompany());
    const two = usageObject(freshCompany());
    const month = "2026-12";

    for (let call = 0; call < LIMITS.toolCalls; call++) await one.admit(admitInput(month));
    expect((await one.admit(admitInput(month))).allowed).toBe(false);
    expect((await two.admit(admitInput(month))).allowed).toBe(true);

    // A new month has fresh counters for the same company.
    expect(await one.getUsage("2027-01")).toEqual({ toolCalls: 0, semanticSearches: 0, jobs: 0 });
    expect((await one.admit(admitInput("2027-01"))).allowed).toBe(true);
    expect((await one.getUsage("2027-01")).toolCalls).toBe(1);
  });
});
