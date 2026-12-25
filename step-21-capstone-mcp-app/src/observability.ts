// Workers-only tracing. In Node (scripts, tests running under tsx) the
// "cloudflare:workers" module is unavailable, so fall back to a no-op span.
type SpanLike = {
  setAttribute(key: string, value: unknown): void;
  setAttributes(attrs: Record<string, unknown>): void;
  recordException(err: unknown): void;
  setStatus(status: { code: string; message?: string }): void;
  end(): void;
  isTraced?: boolean;
};

type TracingLike = {
  startActiveSpan<T>(name: string, cb: (span: SpanLike) => T): T;
};

let cachedTracing: TracingLike | null | undefined;

async function getTracing(): Promise<TracingLike | null> {
  if (cachedTracing !== undefined) return cachedTracing;
  try {
    const mod = await import("cloudflare:workers");
    cachedTracing = (mod as { tracing?: TracingLike }).tracing ?? null;
  } catch {
    cachedTracing = null;
  }
  return cachedTracing;
}

/** Run work inside a custom span when tracing is available; otherwise run it directly. */
export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean> = {},
  work: () => Promise<T>,
): Promise<T> {
  const tracing = await getTracing();
  if (!tracing) return work();
  return tracing.startActiveSpan(name, async (span) => {
    try {
      span.setAttributes(attributes as Record<string, unknown>);
    } catch {
      // ignore attribute errors
    }
    try {
      const result = await work();
      try { span.setStatus({ code: "ok" }); } catch { /* ignore */ }
      return result;
    } catch (error) {
      try { span.recordException(error); span.setStatus({ code: "error", message: String(error) }); } catch { /* ignore */ }
      throw error;
    } finally {
      try { span.end(); } catch { /* ignore */ }
    }
  });
}

/** Synchronous variant for non-async work. */
export function withSpanSync<T>(
  name: string,
  attributes: Record<string, string | number | boolean> = {},
  work: () => T,
): T {
  // Tracing is async-only in practice; keep a sync no-op wrapper for call sites.
  return work();
}
