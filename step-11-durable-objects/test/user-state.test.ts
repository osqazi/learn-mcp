import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { DRAFT_TTL_MS, RATE_LIMIT_MAX, userState, userStateName, type Draft } from "../src/user-state";
import { TENANT_A, TENANT_OTHER_ORG } from "./helpers";

// The same user ID, seen in two different companies.
const SAME_USER_ID = "user-shared";

// One user's object with a name no other test uses.
function freshObject() {
  return userState(env as unknown as Cloudflare.Env, {
    ...TENANT_A,
    userId: `user-test-${crypto.randomUUID()}`,
  });
}

function draft(orderId: string): Draft {
  return {
    orderId,
    customerId: "cust-1",
    orderDate: "2026-12-12",
    items: [{ productId: "prod-1", quantity: 2 }],
    updatedAt: Date.now(),
  };
}

describe("user-state: the object name comes from the verified tenant", () => {
  it("names one user's object org:<orgId>:user:<userId>", () => {
    expect(userStateName(TENANT_A)).toBe("org:org-1:user:user-a");
  });

  it("refuses to name an object without a company or a user", () => {
    expect(() => userStateName({ orgId: "", userId: "user-a" })).toThrow(/verified company and user/);
    expect(() => userStateName({ orgId: "org-1", userId: "" })).toThrow(/verified company and user/);
  });

  it("gives two users in the same company different objects", () => {
    expect(userStateName(TENANT_A)).not.toBe(userStateName({ ...TENANT_A, userId: "user-b" }));
  });

  it("never gives two users with the same user ID in different companies the same object", async () => {
    const inCompanyOne = { ...TENANT_A, userId: SAME_USER_ID };
    const inCompanyTwo = { ...TENANT_OTHER_ORG, userId: SAME_USER_ID };

    const nameOne = userStateName(inCompanyOne);
    const nameTwo = userStateName(inCompanyTwo);
    expect(nameOne).toBe("org:org-1:user:user-shared");
    expect(nameTwo).toBe("org:org-2:user:user-shared");
    expect(nameOne).not.toBe(nameTwo);

    // The namespace turns the two names into two different object IDs.
    const objects = (env as unknown as Cloudflare.Env).USER_STATE;
    expect(objects.idFromName(nameOne).toString()).not.toBe(objects.idFromName(nameTwo).toString());

    // And the state really is apart: a draft saved for one is not readable
    // through the other.
    const one = userState(env as unknown as Cloudflare.Env, inCompanyOne);
    const two = userState(env as unknown as Cloudflare.Env, inCompanyTwo);

    await one.saveDraft(draft("draft-one"));
    expect(await one.getDraft()).toMatchObject({ orderId: "draft-one" });
    expect(await two.getDraft()).toBeUndefined();

    await two.saveDraft(draft("draft-two"));
    expect(await one.getDraft()).toMatchObject({ orderId: "draft-one" });
    expect(await two.getDraft()).toMatchObject({ orderId: "draft-two" });
  });
});

describe("user-state: the write-tool rate limit", () => {
  it("allows 20 write calls a minute, then says when to try again", async () => {
    const object = freshObject();

    for (let call = 0; call < RATE_LIMIT_MAX; call++) {
      const decision = await object.noteWrite();
      expect(decision.allowed).toBe(true);
      expect(decision.remaining).toBe(RATE_LIMIT_MAX - call - 1);
    }

    const blocked = await object.noteWrite();
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.limit).toBe(RATE_LIMIT_MAX);
    expect(blocked.retryAt).toBeGreaterThan(Date.now() - 1);
    expect(blocked.retryInSeconds).toBeGreaterThan(0);
    expect(blocked.retryInSeconds).toBeLessThanOrEqual(60);

    // A blocked call is not counted, so the wait does not grow.
    const again = await object.noteWrite();
    expect(again.retryAt).toBe(blocked.retryAt);
  });

  it("lets exactly 20 of 30 truly simultaneous write calls through", async () => {
    const object = freshObject();

    // All 30 calls start together, with no await between them. The object
    // handles them in turn, so the 21st call finds the window full and is
    // blocked. Two calls can never both take the last free slot.
    const decisions = await Promise.all(Array.from({ length: 30 }, () => object.noteWrite()));
    const allowed = decisions.filter((decision) => decision.allowed);
    const blocked = decisions.filter((decision) => !decision.allowed);

    expect(allowed).toHaveLength(RATE_LIMIT_MAX);
    expect(blocked).toHaveLength(30 - RATE_LIMIT_MAX);
    // Each allowed call took its own slot: the remaining counts are 19 to 0.
    expect(allowed.map((decision) => decision.remaining).sort((a, b) => a - b)).toEqual(
      Array.from({ length: RATE_LIMIT_MAX }, (_, index) => index),
    );
    for (const decision of blocked) {
      expect(decision.remaining).toBe(0);
      expect(decision.retryInSeconds).toBeGreaterThan(0);
    }
  });

  it("counts each user on their own", async () => {
    const busy = freshObject();
    const other = freshObject();

    for (let call = 0; call < RATE_LIMIT_MAX; call++) {
      await busy.noteWrite();
    }
    expect((await busy.noteWrite()).allowed).toBe(false);
    expect((await other.noteWrite()).allowed).toBe(true);
  });
});

describe("user-state: the 24-hour draft alarm", () => {
  it("sets the alarm 24 hours after the last change", async () => {
    const object = freshObject();
    const first = draft("draft-1");
    first.updatedAt = Date.now() - 60_000;
    await object.saveDraft(first);
    expect(await runInDurableObject(object, (_instance, state) => state.storage.getAlarm())).toBe(
      first.updatedAt + DRAFT_TTL_MS,
    );

    // A second change pushes the alarm out again.
    const second = draft("draft-1");
    second.items.push({ productId: "prod-2", quantity: 1 });
    second.updatedAt = Date.now();
    await object.saveDraft(second);
    expect(await runInDurableObject(object, (_instance, state) => state.storage.getAlarm())).toBe(
      second.updatedAt + DRAFT_TTL_MS,
    );
  });

  it("deletes a draft left untouched for 24 hours when the alarm runs", async () => {
    const object = freshObject();
    const old = draft("draft-old");
    old.updatedAt = Date.now() - DRAFT_TTL_MS - 1_000;
    await object.saveDraft(old);

    expect(await runDurableObjectAlarm(object)).toBe(true);
    expect(await object.getDraft()).toBeUndefined();
    expect(await runInDurableObject(object, (_instance, state) => state.storage.getAlarm())).toBeNull();
  });

  it("keeps a fresh draft and re-arms when the alarm runs early", async () => {
    const object = freshObject();
    const fresh = draft("draft-fresh");
    fresh.updatedAt = Date.now();
    await object.saveDraft(fresh);

    await runInDurableObject(object, (instance) => instance.alarm());
    expect(await object.getDraft()).toMatchObject({ orderId: "draft-fresh" });
    expect(await runInDurableObject(object, (_instance, state) => state.storage.getAlarm())).toBe(
      fresh.updatedAt + DRAFT_TTL_MS,
    );
  });

  it("removes the alarm when the draft is cleared", async () => {
    const object = freshObject();
    await object.saveDraft(draft("draft-cleared"));
    await object.clearDraft();

    expect(await object.getDraft()).toBeUndefined();
    expect(await runInDurableObject(object, (_instance, state) => state.storage.getAlarm())).toBeNull();
  });
});
