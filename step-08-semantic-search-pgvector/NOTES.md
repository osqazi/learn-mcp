Live /mcp URL: https://learn-mcp-step-08.osqazi.workers.dev/mcp

Retired resources (2026-12-24): the D1 database `learn-mcp-step-08-auth` was exported to `C:/Users/DELL/step-exports/step-08-auth.sql` and deleted, and the Neon branch `step-08` was deleted, to free slots for step 19. Sign-in and data tools on this Worker no longer work.

Project defence: https://youtu.be/T7Cs2-oR5jw

## Retrieval eval

- CI (test embedder, no network): found in top three 4/10, correct abstentions 2/2.
- Abstain threshold: 0.55 with the real model (@cf/baai/bge-m3); 0.3 with the test embedder. The two off-topic questions score 0.49 and 0.51, below 0.55; every answerable question's nearest passage scores 0.665 or more.
- Tenant isolation: policy_documents and policy_passages use forced row-level security; cross-tenant test proves one company's search never returns another company's passage.

## Reflection

- I learned how to split documents into one passage per rule, embed them with bge-m3 on Workers AI, and search by meaning inside Postgres with pgvector while keeping every query under the signed-in company's row-level security.
- The hardest part was making the model abstain on off-topic questions instead of answering from general knowledge; I fixed it by putting the call-first and decline-out-of-scope rules in the server instructions and tool description, and by making the abstain message state that the server holds no other source.
- Next I will learn how to add hybrid search by words beside meaning for product codes, and when an HNSW index starts to matter.
