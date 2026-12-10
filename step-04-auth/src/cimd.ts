/**
 * A Workers-safe Client ID Metadata Document (CIMD) fetcher.
 *
 * CIMD lets an MCP client identify itself by an HTTPS URL (the client_id) that
 * hosts a small JSON document describing the client. The MCP 2026-07-28 spec
 * prefers this over Dynamic Client Registration (DCR): the client owns its own
 * identity URL, and the server fetches it.
 *
 * Why this file exists: the @better-auth/cimd Node transport refuses non-public
 * DNS, which is correct for Node but not usable on Workers the same way. The
 * plugin therefore requires the application to provide a transport that enforces
 * the security boundary at the network layer:
 *   - HTTPS only (a client_id is an https:// URL).
 *   - No credentials / no internal headers leaked.
 *   - Refuse redirects (301/302/303/307/308). A redirect could bounce the
 *     server to an internal or attacker-controlled host.
 *   - ALLOW 304 Not Modified. Better Auth revalidates a cached CIMD document
 *     with If-None-Match; a 304 is the "your cached copy is fine" answer and
 *     must NOT be treated as an error/redirect.
 *   - No private/loopback/special-use targets. On Cloudflare Workers, the
 *     platform already blocks fetches to private/loopback addresses, which
 *     gives us that guarantee at the network boundary. We still enforce the
 *     scheme and redirect rules ourselves.
 *
 * We keep it small and explicit so it is easy to audit.
 */
export function createCimdFetcher(_selfBaseUrl: string) {
  return async function fetchClientMetadataResource(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const url = input instanceof Request ? new URL(input.url) : new URL(String(input));

    // Only HTTPS. (http is only acceptable for loopback in dev for the
    // auth endpoints themselves; a CIMD client_id is a public https URL.)
    if (url.protocol !== "https:") {
      throw new Error(`CIMD fetch refused: only https URLs are allowed (got ${url.protocol})`);
    }
    if (url.username || url.password) {
      throw new Error("CIMD fetch refused: URLs with embedded credentials are not allowed");
    }

    // Never follow redirects automatically. We inspect the status ourselves so
    // a 304 can pass through and every real redirect is rejected.
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      throw new Error(`CIMD fetch refused: only GET/HEAD allowed (got ${method})`);
    }

    // Forward only safe validation headers (If-None-Match / If-Modified-Since)
    // so CIMD revalidation works; drop everything else (cookies, auth, etc.).
    const safe = new Headers();
    const src = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    for (const name of ["if-none-match", "if-modified-since", "accept", "user-agent"]) {
      const v = src.get(name);
      if (v) safe.set(name, v);
    }
    if (!safe.has("accept")) safe.set("accept", "application/json");

    const res = await fetch(url.toString(), {
      method,
      headers: safe,
      redirect: "manual", // critical: do not follow redirects
    });

    // 304 is a valid revalidation answer — let the caller use its cached copy.
    if (res.status === 304) return res;

    // Any redirect is refused. This blocks SSRF-by-redirect to internal hosts.
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`CIMD fetch refused: redirect ${res.status} is not allowed`);
    }

    return res;
  };
}
