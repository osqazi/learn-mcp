Live /mcp URL: https://learn-mcp-step-07.osqazi.workers.dev/mcp

Reflection:
I learned how to isolate company data using shared tables with row-level security and a dedicated database tier, and how to route each request to the right database through a tenant module.
The hardest part was setting up the dedicated enterprise Hyperdrive binding and running migrations across both databases, because the password had special characters and the connector role needed different permissions than the migration role.
Next I will learn how to add semantic search with pgvector on Neon and keep it tenant-scoped.
## Retired after grading (2026-12-21)

The step-07 D1 database `learn-mcp-step-07-auth` (`912f1a3c-48a4-49c9-a7ed-f980a48e171f`) was exported to `C:/Users/DELL/AppData/Local/Temp/d1-export/step-07-auth.sql` and then deleted to free a D1 slot for step 18 on the free plan. Its Neon branch and Hyperdrive config stay. Sign-in on the still-deployed `learn-mcp-step-07` Worker stops working; retire it in the Cloudflare dashboard.
