https://learn-mcp-step-02.osqazi.workers.dev/mcp

## What I built

I turned the step 1 hello-world MCP server into a small Stockroom notes server deployed on Cloudflare Workers (`learn-mcp-step-02`). It exposes four tools over Streamable HTTP at `/mcp`: `list_notes`, `get_note`, `create_note`, and `delete_note`. Each note stores an `id` (UUID), `text`, `kind` (`call`, `email`, `meeting`, or `other`), and `createdAt` timestamp. The server is stateless: nothing is kept in Worker memory between requests.

## Choices I made

- **Storage:** Notes are stored in a Cloudflare Workers KV namespace bound as `NOTES` under the `note:` prefix. I used KV (not in-memory variables) because Cloudflare can run many copies of a Worker and any copy may handle the next request, so memory would lose notes between requests.
- **Tool design:** Each tool has a clear name and a description that tells the model when to use it. Input schemas are tight Zod schemas (required fields, string length limits, enum for `kind`, UUID regex for `id`, and a bounded `limit` for listing) so bad calls are rejected early.
- **Structured output:** Every tool returns `structuredContent` that matches an `outputSchema`, plus a short human-readable text summary. Error results use `isError: true` with an actionable message (no `structuredContent` on errors).
- **Annotations:** Read tools (`list_notes`, `get_note`) are marked `readOnlyHint: true` and `idempotentHint: true`. `create_note` is a non-destructive write (`idempotentHint: false` because retrying creates a duplicate). `delete_note` is marked `destructiveHint: true` but `idempotentHint: true` (a repeat delete just reports not found). All set `openWorldHint: false` because they only touch our KV.
- **Error handling:** Missing notes return a recoverable error that points the model to `list_notes`. Invalid inputs return clear field-level messages (including the valid range/format) so the model can fix the arguments and retry instead of the whole call failing.
- **Code layout:** The MCP server is built with `createMcpHandler` (stateless, per request) and tools read KV through `env` from `cloudflare:workers`. I also kept `src/bad-tool.ts` and `tool-design-comparison.md` to compare a vague/loose tool design with the good one.

## How to run it

From inside `step-02-tool-design/`:

1. Install dependencies: `npm install`
2. Run locally: `npm run dev` (then connect an MCP client to `http://127.0.0.1:8787/mcp`, or inspect with `npx @modelcontextprotocol/inspector`)
3. Run tests: `npm test`
4. Typecheck: `npm run typecheck`
5. Deploy to my Cloudflare account: `npm run deploy` (the live URL is the one at the top of this file)

To test tool selection, I used fresh chats and asked natural prompts (save a call note, list calls, read the full Karachi Foods note, delete it) and confirmed the model picked the right tool.

What I learned: How tool names, descriptions, schemas, and annotations work together to help the model pick the right tool and call it correctly.
What was hard and how I got past it: Getting error messages and the "read the whole note I wrote" case to route correctly was tricky; I tested the actual messages, tightened the schema/descriptions, and redeployed to confirm.
What I will learn next on my own: How to expose the same notes as MCP resources and prompts so users/hosts can attach and reuse them directly.
