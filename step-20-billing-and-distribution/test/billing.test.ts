import { describe, expect, it } from "vitest";
import { verifyStripeSignature } from "../src/billing";
import { TENANT_B, mcpFetch, IncomingRequest } from "./helpers";

async function signatureHeader(body: string, secret: string, timestamp: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

describe("billing: Stripe webhook signature", () => {
  const secret = "whsec_test_4f2c1d0a9b8e7f6a5d4c3b2a";
  const body = JSON.stringify({ id: "evt_test_1", type: "checkout.session.completed" });
  const now = 1_800_000_000;

  it("accepts a valid signature over the raw body", async () => {
    const header = await signatureHeader(body, secret, now);
    await expect(verifyStripeSignature(body, header, secret, { nowSeconds: now })).resolves.toBe(true);
  });

  it("accepts when one of several v1 signatures matches", async () => {
    const header = `${await signatureHeader(body, secret, now)},v1=${"0".repeat(64)}`;
    await expect(verifyStripeSignature(body, header, secret, { nowSeconds: now })).resolves.toBe(true);
  });

  it("rejects a changed body", async () => {
    const header = await signatureHeader(body, secret, now);
    const changed = JSON.stringify({ id: "evt_test_1", type: "checkout.session.completed", extra: true });
    await expect(verifyStripeSignature(changed, header, secret, { nowSeconds: now })).resolves.toBe(false);
  });

  it("rejects a signature made with another secret", async () => {
    const header = await signatureHeader(body, "whsec_test_other_secret_1234567890", now);
    await expect(verifyStripeSignature(body, header, secret, { nowSeconds: now })).resolves.toBe(false);
  });

  it("rejects an old timestamp", async () => {
    const header = await signatureHeader(body, secret, now - 301);
    await expect(verifyStripeSignature(body, header, secret, { nowSeconds: now })).resolves.toBe(false);
  });

  it("rejects a missing or malformed header", async () => {
    await expect(verifyStripeSignature(body, null, secret, { nowSeconds: now })).resolves.toBe(false);
    await expect(verifyStripeSignature(body, "not-a-signature", secret, { nowSeconds: now })).resolves.toBe(false);
    await expect(verifyStripeSignature(body, `t=${now}`, secret, { nowSeconds: now })).resolves.toBe(false);
  });
});

describe("billing: only an owner or admin can start an upgrade", () => {
  function parseSse(text: string): any {
    const dataLine = text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("data:"));
    return JSON.parse(dataLine ? dataLine.slice("data:".length).trim() : text);
  }

  it("refuses a member-role user before touching Stripe or Neon", async () => {
    const request = new IncomingRequest("http://example.com/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 70,
        method: "tools/call",
        params: { name: "upgrade_plan", arguments: { plan: "pro" } },
      }),
    });
    const response = await mcpFetch(request, TENANT_B);
    expect(response.status).toBe(200);
    const payload = parseSse(await response.text());
    expect(payload.result.isError).toBe(true);
    expect(String(payload.result.content[0].text)).toContain("owner or admin");
  });
});
