Live /mcp URL: https://learn-mcp-step-10.osqazi.workers.dev/mcp

## Client support

- **Claude Desktop (connector):** connects and uses the server tools, but the connector does not load Skills over MCP. The shared skill and the company playbook are not listed there.
- **Claude web and Claude Code:** Skills over MCP is supported in beta. Use Claude Code in a terminal or the Desktop Code tab to test the skills.
- **ChatGPT:** partial support. Skills from an MCP server may not appear; the server tools still work.
- **MCP Inspector:** partial support; its OAuth panel in this version only supports CIMD. The server uses DCR, so use Claude Desktop or Claude Code for OAuth testing.

Server auth: Dynamic Client Registration (DCR) is enabled. CIMD is off because some clients sent a metadata document URL that returned 404.

## Project defence

Defence link: https://youtu.be/zjmgOwqiPZk

Record up to five minutes and cover:
1. It works: show the deployed `/mcp` URL and a successful tool call in Claude.
2. One tool end to end: call `get_sales_summary`, then `list_orders`, and show the result.
3. One tenant-isolation decision: explain that the company playbook is built from the signed-in company only, and that per-company skill lists and contents use `cacheScope: "private"`.
4. One change you made: explain why you moved the multi-tool sales-review procedure out of the tool descriptions and into the shared skill.

## Reflection

- I learned how a server can ship a shared skill and a per-company skill next to its tools, and why per-company skill results must be cached privately.
- The hardest part was client compatibility: Claude Desktop connectors do not load Skills over MCP, and the inspector needed CIMD. I got past it by testing the skills in Claude Code and keeping the tools usable in every client.
- Next I will learn how Durable Objects keep per-user state, such as draft orders and rate limits, strongly consistent.

## Retired after grading (2026-12-21)

The step-10 Hyperdrive configs (`learn-mcp-step-10` and `learn-mcp-step-10-enterprise`) were deleted to free slots for step 18 on the free plan. Its Neon data stays. Its `/mcp` URL stops working after its Worker is retired. The tag and code stay in the fork.
