Live /mcp URL: https://learn-mcp-step-07.osqazi.workers.dev/mcp

Reflection:
I learned how to isolate company data using shared tables with row-level security and a dedicated database tier, and how to route each request to the right database through a tenant module.
The hardest part was setting up the dedicated enterprise Hyperdrive binding and running migrations across both databases, because the password had special characters and the connector role needed different permissions than the migration role.
Next I will learn how to add semantic search with pgvector on Neon and keep it tenant-scoped.