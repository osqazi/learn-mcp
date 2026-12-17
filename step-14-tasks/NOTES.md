https://learn-mcp-step-14.osqazi.workers.dev/mcp

# Step 14 notes: Long-Running Work with Tasks

## What I built

Exposed the step 13 `generate_sales_report` Workflow as an MCP task. `start_sales_report` declares `execution.taskSupport: optional`, so a client that advertises the Tasks extension receives a task handle (the Workflow instance ID) instead of a queued status. `tasks/get`, `tasks/cancel` and `tasks/update` are registered on the server and read state from the Workflow instance plus the tenant-scoped `reports` table, so any copy of the Worker can answer. Ownership is checked against the caller's company; a foreign task ID looks like a missing one. Cancelling terminates the Workflow run. When the report reaches `awaiting_approval`, the task reports `input_required`, and `tasks/update` sends the approval event (or cancels on a negative answer) after re-checking that the starter is still a member. Clients without the extension keep using `start_sales_report`, `get_report_status` and `approve_report`.

Progress is reported from each Workflow step (`read-orders`, `compute-summary`, `publish`) through the tenant-scoped `reports` table, and a `TaskStatus` widget (`show_task_status`) renders progress and the finished report. Reports covering more than a year of orders require confirmation: the task moves to `input_required` with an elicitation form, the Workflow waits via `step.waitForEvent`, and `tasks/update` continues or cancels it.

## Practice

Practice: (not answered)

## Reflection

- What I learned: I turned a long-running Cloudflare Workflow into a first-class MCP task with a durable handle, so any Worker copy can track, pause, cancel and retrieve it, while every task call proves who owns it.
- What was hard and how I got past it: I wired task handlers onto the raw server, mapped Workflow states to the task lifecycle, and added per-step progress plus an `input_required` approval gate that re-checks authority at run time; reusing step 13's resources kept the change focused.
- What I will learn next on my own: richer progress notifications, a real client-side poll loop, and how Tasks behaves once ChatGPT adds support.

## Client support status

Tasks (`io.modelcontextprotocol/tasks`) is still rolling out. Checked the client support matrix (https://modelcontextprotocol.io/extensions/client-matrix): Claude (claude.ai / Claude Desktop / Claude Code) supports Tasks for Pro, Max and Ultra plans; ChatGPT does not yet, so `start_sales_report` and `get_report_status` remain the fallback there. The `/mcp` endpoint above works in both clients without the extension.
