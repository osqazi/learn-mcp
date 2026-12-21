# Verification (step 17)

State verified on 2026-12-19: the uncommitted working tree on top of commit `6331c02` (`step-17-testing-and-observability`), deployed as Worker `learn-mcp-step-17`, version `ed5bb71f-3d15-485d-9aa8-460dba3f9c9d` (deployed 2026-12-19).

This file records what was checked, what failed and was fixed, and what the checks do not prove. It does not claim more than the evidence shows.

## Four levels of checking

| Level | What it checks | How it was checked | Result | Evidence |
|-------|----------------|--------------------|--------|----------|
| 1. Static checks | Types and architecture rules hold | `npm run typecheck` (exit 0); `scripts/check-architecture.sh` (exit 0) | Pass | Terminal output; the deliberate violation test is in `NOTES.md` |
| 2. Runtime tests | Tools, auth, tenants, queues, workflows, tasks, events and retrieval work in the Workers runtime | `npm test` in the Workers runtime with Cloudflare's Vitest plugin | Pass: 90 tests in 12 files | Terminal output |
| 3. Oracle | Tool results match expected values taken from the live database | `npx vitest run --config vitest.oracle.config.ts` (15 cases in `verification/oracle.md`) | Pass: all 15 cases match | `verification/oracle.md`, `oracle-verification.png` |
| 4. Real client (browser) | Widgets render and get their tool result in claude.ai | Manual pass in claude.ai after removing and re-adding the connector (user signed in himself) | Pass for `orders-table` and `sales-chart` only (see limits) | Screenshots in `verification/browser/` |

Level 3 checks values only. It cannot see the screen. Level 4 checks the screen for two prompts only. Together they cover the parts that neither proves alone.

## Level 4 detail: claude.ai screenshots

| Case | Prompt | Tool called | What the screenshot shows | File |
|------|--------|-------------|---------------------------|------|
| 10 | "Show me our orders table." | `show_orders_table` | Orders widget, 10 rows. First row `TEST-2026-12-001`, 2026-12-18, Hira Foods, 2 lines, 32.64. "More results available (nextCursor: ...)". Console clean. | `claude-orders-table-10-rows-fixed.png`, `claude-orders-table-10-rows-fixed-footer.png`, `claude-console-clean-after-reconnect.png` |
| 11 | "Show me a sales chart by month." | Not visible in the screenshot (widget only) | Sales summary by month, 12 groups, 12 bars. First bar `2026-12` at 32.64, then `2025-12` at 2,685.06 down to `2025-02` at 2,485.35. Text: "Revenue by month." No `[ext-apps]` "toolresult" warning visible; the devtools panel says 12 lines are hidden by its filter, so hidden lines were not read. | `claude-sales-chart-by-month-fixed.png` |

The remaining console lines are from claude.ai's own page and host code, not from our server: two favicon 404s, an unrecognized `'webrtc'` CSP directive, and `[MCP Apps] ... handler replaced. Previous handler will no longer be called.` The last lines come from the host bundle (`c131c9a32-DJw7271H.js`), not from the widget.

## Failures found during verification and what was done

1. **Widget showed 0 rows, "Waiting for tool result...", and the console warning `[ext-apps] "toolresult" handler registered after connect()`** in claude.ai.
   - Cause A (code): `app.ontoolresult` was set in a React effect after `app.connect()`. The host had already sent the tool result, so the widget missed it. Fix: set `app.ontoolresult` in `onAppCreated` before `connect()`, keep the result in state, and pass it to `<App>` as a prop. Applied to all five widgets.
   - Cause B (caching): claude.ai caches widget HTML by its `ui://` URI. The fixed Worker served new HTML under the same old URI, so claude.ai kept running the old bundled widget. Fix: each widget gets a versioned URI from a content hash, e.g. `ui://orders-table/view-6afbb7f3a5cc4cf6.html`, and the tools point at it. The old unversioned URI stays as an alias to the current HTML.
   - Result after the fix and a reconnect: widget shows data, warning is gone. Before the fix: `claude-orders-table-0-rows-console.webp`, `claude-sales-chart-by-month-console.webp`.
2. **Old widget HTML tested in a headless Chrome mock host.** Confirmed the old bundle logs the warning and the new bundle does not. Temp files were deleted.
3. **Deliberate architecture violation** (for the step): a direct `pg` import in `src/server.ts` made `scripts/check-architecture.sh` fail with rule R4, then the edit was undone. See `NOTES.md`.

## Changes made in this verification pass

- Widgets (`widgets/*/main.tsx`, `App.tsx`): register `ontoolresult` before `connect()` through `onAppCreated`; take the tool result as a prop; export the `ToolResult` type.
- `scripts/generate-widget-html.ts`: compute a 16-hex SHA-256 prefix per widget HTML and write `widgetVersion`.
- `src/generated/widget-html.ts`: regenerated (not edited by hand).
- `src/server.ts`: build `widgetUris` and `legacyWidgetUris`, point widget tools at the versioned URIs, register the versioned resource plus a legacy alias (`<name>-latest`). Reopen tools return fixed sizes: `show_orders_table` uses `limit: 10`, `show_sales_chart` uses `month`, `12`.
- `verification/oracle.md`, `verification/oracle.run.ts`, `vitest.oracle.config.ts`: oracle cases and runner (15 cases).
- `evals/prompts.json`, `evals/manual-pass.md`: expect `limit: 10` for prompt 2, `limit: 5` for prompt 6, `groupBy: "month"` for prompt 7.
- No new secrets. No D1 or Neon migrations. No change to the deployed URL.

## What was not checked (and what these checks do not prove)

- **`npm run evals` was not run** (no Anthropic API credits). There is no `evals/results.md`, `evals/results-choice.json` or `evals/results-run.json`. The manual pass on 2026-12-19 ran in claude.ai, Claude Desktop and ChatGPT: each 25 P, 5 F (prompts 13, 17, 25, 29, 30), recorded in `evals/manual-pass.md` and `NOTES.md`. `evals/tool-review.md` holds proposals plus the manual-pass findings, not measured API results.
- **Only the `orders-table` and `sales-chart` widgets were seen working in a real client** (claude.ai, manual pass). `order-form`, `sales-summary` and `task-status` were not seen in a real client; they were rebuilt and unit-tested only. Confirmation was seen for `create_order` only; `clear_draft` was not visible in the transcript, `submit_draft` was not called (empty draft), and `bulk_import_orders` started without a confirmation prompt.
- **Prompt 30 returned a wrong error message.** `get_report_status` with unknown run ID `r-7` answered "The sales database request failed…" instead of "not found". Fixed in `src/server.ts`: an unknown run ID now returns "No report run with that ID was found in your company." Tested in `test/tasks.test.ts`. Deployed on 2026-12-19 in version `ed5bb71f-3d15-485d-9aa8-460dba3f9c9d`. Re-run in claude.ai and ChatGPT: prompt 30 F→P (`get_report_status` r-7 now returns "No report run with that ID was found in your company."). Prompts 13, 17, 25, 29 stayed F in both clients.

## Manual eval pass in claude.ai and ChatGPT (2026-12-19)

Full table: `evals/manual-pass.md`. Session `step-17-mcps`, one chat, all 30 prompts in order in each client, version `04d4c88a`. Both clients gave the same result table below. In prompt 9, ChatGPT called `create_order` without a confirm prompt before the call; claude.ai asked to confirm first.

| Result | Prompts |
|---|---|
| Pass (25) | 1–12, 14–16, 18–24, 26–28 |
| Fail (5) | 13 (empty draft, refused), 17 (called `get_sales_summary`, not `answer_business_question`), 25 (`remove_member` not called: prompt gives user ID, tool needs email), 29 (task needed approval, client cancelled it), 30 (wrong error message for unknown run ID) |

Widgets seen: `orders-table` (prompts 2–5), `sales-chart` (prompts 6–8, 17, 18). Not seen: `order-form`, `sales-summary`, `task-status`. No sales rows were written. Live test company changes from the pass: settings threshold 5000 and one pending invitation for `alice@example.com`.
- **One tenant was seen in the browser** (user-a's company). Isolation between companies is checked by tests and oracle cases 7, 8 and 15, not by a browser screenshot.
- **The tests and the oracle do not prove real model behaviour or real client rendering.** They prove that the server returns the right values and that two widgets render in claude.ai.
- **Stale widget cache in a client persists until the client refreshes its tool list.** After a widget HTML change, remove and re-add the connector (or start a fresh connector session) in claude.ai. A new chat alone was not enough in our test.
- **CI workflow not observed running.** `.github/workflows/step-17.yml` is added but uncommitted and unpushed, so GitHub Actions has not run it.
- **Oracle values describe one moment.** The expected values in `verification/oracle.md` come from the live database on 2026-12-19 and include the test order `TEST-2026-12-001`. If the data changes, the oracle fails and the expected values must be re-decided, not edited to make a run pass.
- **Cosmetic, still present:** in the 12-bar monthly chart the x-axis month labels touch and overlap (for example `2026-12` and `2025-12`). It does not block the check.
- **Deployed state may drift.** The check above applies to version `ed5bb71f`. A later code change needs a new `npm run deploy` and a new check.
