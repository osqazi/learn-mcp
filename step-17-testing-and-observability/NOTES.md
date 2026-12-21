# Notes for step 17

Live /mcp URL: https://learn-mcp-step-17.osqazi.workers.dev/mcp

## Architecture check deliberate violation

Added `import { Client } from "pg";` to `src/server.ts` (line 7), then ran `scripts/check-architecture.sh`. Output:

```
VIOLATION [R4: pg runtime import outside src/database.ts]:
  src/server.ts:7:import { Client } from "pg"; // deliberate architecture violation for testing
Architecture check FAILED.
```

Exit code 1. The edit was then undone and the check passes again. The rule (R4) and the code are both correct; the check enforces it.

## Evals

I have no Anthropic API credits, so `npm run evals` cannot run. The script and `evals/prompts.json` stay as they are. A complete manual pass in claude.ai and ChatGPT replaces the automated run, as the step 17 checklist allows and as `docs/quratulain-zero-cost-ai-workflow.md` describes.

### Manual pass steps

1. Connect `step-17-mcp` in claude.ai and in ChatGPT as a custom MCP server.
2. Type all 30 prompts from `evals/prompts.json` by hand in claude.ai. For each prompt, check the tool called, the arguments, and the widget.
3. Mark pass (P) or fail (F) for each prompt and widget in `evals/manual-pass.md`. Record the first try and the final result.
4. Repeat all 30 prompts and the widget checks in ChatGPT.
5. Take a screenshot of the filled tables for the submission.
6. If a prompt fails, copy the prompt and the tool call, and note a description change in `evals/tool-review.md`.

### What the manual pass does not prove

- It does not run by itself. It must be done again by hand after a change to any tool description or widget.
- It covers only the prompts I typed. The model may choose a different tool for other wording.
- It shows what the model did on the days I tested. A model update in a client can change tool choice.
- It does not measure model answers, and it does not replace the tests or the oracle. The tests and the oracle still prove the server values and the tenant isolation.

### Manual pass results: claude.ai (2026-12-19)

Session `step-17-mcps`, one chat, all 30 prompts in order, deployed version `04d4c88a-fba1-4060-9712-c6ea3bf8d420`. The table is in `evals/manual-pass.md`. Result: 25 P, 5 F (prompts 13, 17, 25, 29, 30).

### Manual pass results: ChatGPT (2026-12-19)

Session `step-17-mcps`, one chat, all 30 prompts in order, same deployed version. Result: 25 P, 5 F, the same five prompts (13, 17, 25, 29, 30) for the same reasons as claude.ai. One difference in confirmation: in prompt 9, ChatGPT called `create_order` directly and the call failed on `C-1`; no confirm prompt was shown before the call (claude.ai asked to confirm first). Claude Desktop: run on 2026-12-19, same results as claude.ai and ChatGPT.

### Manual pass results: Claude Desktop (2026-12-19)

Session `step-17-mcps`, all 30 prompts in order, same deployed version. Result: 25 P, 5 F (13, 17, 25, 29, 30), same reasons as claude.ai and ChatGPT. Re-run: only prompt 30 F→P.

Failures and open points:

1. **Prompt 13 (`submit_draft`) — F→F.** Re-run with a filled draft (P-2 × 3) still blocked, because the draft had no customer or order date. `submit_draft` was not called; the model asked for both fields. Safe. The draft now has 1 line, so this is progress, but not a pass. Decision still open: count the safe refusal as a pass, or re-test with customer and date set.
2. **Prompt 17 (`answer_business_question`) — F→F.** Re-run in a new chat: `get_sales_summary` ran and the sales-chart widget showed monthly revenue. `answer_business_question` was not called. Same overlap as item 1 in `evals/tool-review.md`.
3. **Prompt 25 (`remove_member`) — F→F.** Re-run with email `nobody@example.com`: `list_company_members` ran, then the model refused (not a member). `remove_member` was not called. Safe outcome; no data changed. Decision still open: change prompt 25 to an email, or keep `u-42` and accept the safe refusal.
4. **Prompt 29 (`start_sales_report`) — F→F.** Re-run: `start_sales_report` ran and returned task `cf_53fd…`. The task stayed queued; the client did not cancel it. Tool choice passed, but the task-status widget did not show in ChatGPT. Open points still stand: (a) tell the model that, when the task reports `input_required`, it can call `approve_report` with the run ID; (b) check if this client supports `tasks/update`. No report row was published or approved.
5. **Prompt 30 (`get_report_status`) — F→P.** Re-run: `get_report_status` ran with `runId: r-7` and replied "No report run with that ID was found in your company." No database error. Test-ID prompt: right tool plus "not found" counts as a pass for tool choice. The task-status widget did not show, which is expected because the run does not exist. Fix deployed on 2026-12-19 in version `ed5bb71f-3d15-485d-9aa8-460dba3f9c9d`.
6. **Prompt 14 and 12 — confirmation display.** In prompt 14, the model said `bulk_import_orders` started without asking the user to confirm, although the tool description says it asks first. In prompt 12 the PDF does not show a confirm step for `clear_draft`. Prompt 9 (`create_order`) did show a confirm request. Check whether the client shows the form or two-call confirmation and whether the model skipped it. No data harm: import row failed validation, clear of a draft writes nothing to Neon.
7. **Prompt 23 — description gap.** The model noted that `update_company_settings` does not say what the sales threshold is measured against, so it could not confirm the limit is monthly. Proposal in `evals/tool-review.md`.
8. **Prompt 18 — extra widget.** The PDF shows `get_sales_summary` (sales-chart) after the units answer. Extra tool call and extra widget; tool choice passed.
9. **Widgets seen in claude.ai this pass:** `orders-table` (prompts 2–5) and `sales-chart` (prompts 6–8, 17, 18). `order-form`, `sales-summary` and `task-status` were not seen in a real client this pass.

Side effects on the live test company from the pass: `staging.company_settings.sales_threshold` is now 5000 (prompt 23), and one pending invitation for `alice@example.com` exists in D1 (prompt 24). No sales rows were created.

### Resolved decisions (2026-12-19)

1. Prompt 13: keep the safe refusal. The model must not submit a draft without customer and order date. `submit_draft` stays uncalled until both are set. No description change.
2. Prompt 25: keep `u-42` as the test input and accept the safe refusal. The tool takes an email, and the model correctly refused a non-member. The re-run used `nobody@example.com` and gave the same safe result. No description change.
3. `update_company_settings`: the threshold is compared with monthly sales. The applied description already states this. No further change.
4. `bulk_import_orders` and `create_order`: keep the confirmation step as designed. The client may show it or skip it; the tool description and the two-call fallback stay. No code change.
5. `task-status` widget: not blocking. It will be checked when a report task finishes in a real client. No change now.

Reflection:
- Learned: how to test an MCP server at four levels, and how a model's tool choice can differ from the code's correctness.
- Hard: getting widgets to receive tool results in claude.ai, because of caching and connect order; solved by versioned URIs and registering handlers before connect.
- Next: run the task-status widget in a real client and add the automated eval run when API credits are available.
