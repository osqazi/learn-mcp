import type { ServerNotifier } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// The notes live in Workers KV (added in step 2); later steps add D1, Neon and
// other bindings here. Declaring them on the global Cloudflare.Env types the
// `env` import the tools use from "cloudflare:workers", and the export below
// types this Worker's fetch handler.
declare global {
  namespace Cloudflare {
    interface Env {
      NOTES: KVNamespace;
    }
  }
}

export type Env = Cloudflare.Env;

// Notifications travel on the handler's event bus, and only open
// subscriptions/listen streams on this handler hear them. Keep the handler's
// notifier here so every per-request server publishes to that one bus.
let notify: ServerNotifier | undefined;

// Created once when the Worker starts. The factory, not a server instance,
// is what the handler keeps: each request gets its own fresh McpServer.
const handler = createMcpHandler(() => createServer(notify), { route: "/mcp" });
notify = handler.notify;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);

    if (pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }

    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
