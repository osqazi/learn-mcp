# Observability for learn-mcp-step-18

## Where the logs are

- Every tool call prints one JSON line to Workers Logs:
  `{"event":"tool_call","tool":"...","userId":"...","orgId":"...","durationMs":N,"result":"ok|error|exception","errorType":null|"...","ts":"..."}`.
  Search by `tool`, `userId`, `orgId`, `result` or `errorType`. Logs never contain arguments, rows, secrets or full personal data.
- Workers Logs and traces are enabled in `cloudflare.config.ts` (`observability.logs` and `observability.traces`).
- View live logs: `npx cf observability tail --worker learn-mcp-step-18`.
- Query stored logs/traces: `npx cf o11y telemetry query`.

## Traces

- Each tool call is a custom span named `tool.<tool_name>` with attributes `tool`, `userId`, `orgId`.
- Database work is wrapped in `db.tenant_transaction` / `db.query` spans.
- Queue sends are wrapped in `queue.send` spans.
- Workflow creation is wrapped in `workflow.create` spans.
- Traces link a tool call to the database, queue and workflow it touched.

## Metrics

- Workers metrics (requests, errors, CPU time) are in the Cloudflare dashboard for `learn-mcp-step-18`.

## Common checks

- A tool that returns `result: "error"` did not throw: read the tool's own error text in the client.
- `result: "exception"` with an `errorType`: look at that error type and the matching trace.
- Slow calls: sort traces by duration; check `db.tenant_transaction` spans for Neon connection waits (Hyperdrive pooling / sleeping branch).
- Cross-company data leak: filter logs by `orgId` and confirm each tool only touches its own company; tenant isolation tests in CI cover this.

## What is not logged

- Tool arguments, order rows, CSV contents, secrets, emails or names beyond the user id.
- Queue message bodies.
- SQL parameter values (PostgreSQL error messages are reduced to their code).
