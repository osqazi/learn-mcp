Live /mcp URL: https://learn-mcp-step-18.osqazi.workers.dev/mcp

Cross-client test plan: all 33 checks (T1-T28, W1-W5) passed in claude.ai, Claude Desktop and ChatGPT on version 33efb81b-3e0e-4092-bd11-397b5e4b00de. See CROSS_CLIENT_TEST_PLAN.md.

Practice rollback: completed 2026-12-23 (rolled back to 3a4ae579-2d1d-4166-8dea-bba94a71b307, then restored to 33efb81b-3e0e-4092-bd11-397b5e4b00de).

Project defence link: https://youtu.be/o_TFXWesmWw

Reflection:
- What I learned: I learned to take a remote MCP server from a local idea to a live, multi-client production deployment, and to prove tenant isolation with tests that fail closed instead of trusting the model.
- What was hard and how I got past it: The hardest part was keeping cross-tenant data from leaking through guessed IDs and tool arguments; I got past it by scoping every row, key and event to the verified company and re-checking membership on every request.
- What I will learn next on my own: I will learn to build my own client-ready MCP app end to end, including billing and distribution, so I can ship and sell it to real customers.
