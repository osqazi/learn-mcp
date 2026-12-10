https://learn-mcp-step-04.osqazi.workers.dev/mcp

Project defence: https://youtu.be/LaQqGRfvnow

- **What I learned:** I learned how to protect an MCP server with OAuth using Better Auth + D1, and how to scope every request to a verified user, company, and role.

- **What was hard and how I got past it:** Sign-up/consent and tenant checks broke because of a zod compatibility issue and D1 column-name mismatches; I traced the errors, fixed the code, redeployed, and verified the flow in ChatGPT.

- **What I will learn next on my own:** I will learn how to add real SSO and stronger client registration/consent policies for production MCP deployments.

