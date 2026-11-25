# Step 01 notes

A minimal stateless MCP server on Cloudflare Workers. The Worker is named `learn-mcp-step-01` and serves MCP over Streamable HTTP at `/mcp`. It exposes `greet` and `get_time` and has no auth, database or other bindings.

## Run locally

Requires Node 22.12 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:8787/mcp`. In MCP Inspector, choose **Streamable HTTP**, paste that URL, leave headers empty, then click **Connect**. Use **Tools → List tools** to call `greet` with a `name` or `get_time` with an optional IANA `timezone`.

On Windows PowerShell, if `npm` is blocked by the execution policy, use `npm.cmd` instead.

## Test

```bash
npm run typecheck
npm test
```

`npm test` uses the Cloudflare Vitest plugin to run inside the Workers runtime. The test sends 20 concurrent `greet` calls with different names and checks that every reply matches its own request.

## Deploy

```bash
npx wrangler login
npm run deploy
```

The public endpoint for this fork is:

```text
https://learn-mcp-step-01.osqazi.workers.dev/mcp
```

Use that URL in MCP Inspector, OpenCode, Claude Desktop, claude.ai or ChatGPT developer mode. No secrets or `.dev.vars` values are needed in this step.

## Statelessness

`src/index.ts` creates one `createMcpHandler(createServer, { route: "/mcp" })` at module scope. The handler calls the `createServer()` factory from `src/server.ts` for every request, so each request gets a fresh `McpServer`. No request, user, `env`, `ctx` or server instance is kept in module scope.
