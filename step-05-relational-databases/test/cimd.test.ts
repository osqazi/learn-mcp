import { afterEach, describe, expect, it, vi } from "vitest";
import { createCimdFetcher } from "../src/cimd";

const fetcher = createCimdFetcher("https://example.com");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CIMD fetcher", () => {
  it("allows 304 Not Modified through (for If-None-Match revalidation)", async () => {
    const response = new Response(null, { status: 304, headers: { etag: '"abc"' } });
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetcher("https://client.example.com/oauth/client.json", {
      headers: { "if-none-match": '"abc"' },
    });

    expect(res.status).toBe(304);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("if-none-match")).toBe('"abc"');
  });

  for (const status of [301, 302, 303, 307, 308]) {
    it(`refuses redirect ${status}`, async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(null, { status, headers: { location: "https://evil.example/internal" } }),
      );
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        fetcher("https://client.example.com/oauth/client.json"),
      ).rejects.toThrow(/redirect/i);
      expect(fetchMock).toHaveBeenCalledOnce();
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.redirect).toBe("manual");
    });
  }

  it("refuses non-https client metadata URLs", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetcher("http://client.example.com/oauth/client.json")).rejects.toThrow(/https/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses URLs with embedded credentials", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetcher("https://user:pass@client.example.com/oauth/client.json")).rejects.toThrow(/credential/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns normal 200 responses", async () => {
    const response = new Response(JSON.stringify({ client_name: "ok" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const res = await fetcher("https://client.example.com/oauth/client.json");
    expect(res.status).toBe(200);
  });
});
