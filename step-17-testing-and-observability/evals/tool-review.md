# Tool set review (step 17)

Review of the 27 tools from the eval results. Proposals only; decide each change yourself. Never change a rule and the code it governs in the same commit.

## Overlaps and confusion candidates

1. `get_sales_summary` vs `answer_business_question`
   - Both return aggregated sales. `get_sales_summary` groups by month/product/customer; `answer_business_question` runs named questions (monthly revenue, top products, best customers, ...).
   - Risk: the model may pick either for "top products" or "monthly revenue".
   - Proposal: keep both but make descriptions state the split clearly: `get_sales_summary` for a grouped top-N table with a widget; `answer_business_question` for a single named metric. Or merge into one tool with a `question` enum plus an optional `groupBy`.

2. `list_orders` vs `answer_business_question` ("orders by month")
   - `list_orders` returns raw order rows; `answer_business_question` returns counts by month.
   - Proposal: keep both; clarify that `list_orders` is for individual orders and `answer_business_question` is for aggregates.

3. `find_products` vs `get_sales_summary` (groupBy product) vs `answer_business_question` (top products / units by product)
   - Three tools touch products. `find_products` is a name search; the other two are totals.
   - Proposal: rename `find_products` to `search_products` to signal search vs summary, or merge product search into `list_orders` filters. Keep totals tools separate.

4. `list_recent_events` vs `list_orders`
   - "What's new?" could map to either events or newest orders.
   - Proposal: keep both; make `list_recent_events` description say it is the events/audit feed, not orders.

5. `list_company_members` vs `list_my_companies`
   - Both list people/companies. One lists members of the current company; the other lists companies the user belongs to.
   - Proposal: rename to `list_members_of_my_company` and `list_my_organizations` for clarity, or keep and sharpen descriptions.

6. `get_company_settings` vs `update_company_settings`
   - Read vs write pair; clear. No change needed, but add "read-only" wording to the getter.

7. `whoami` vs `list_my_companies`
   - `whoami` is the signed-in user and current company; `list_my_companies` is all companies.
   - Proposal: keep both; `whoami` description should say "current company only".

8. `search_sales_policy` vs `add_policy_document`
   - Read vs write pair. Clear.

9. `start_sales_report` / `get_report_status` / `approve_report`
   - Distinct lifecycle. Clear. No change.

10. `bulk_import_orders` vs `create_order` vs `submit_draft`
    - Three write paths to create orders. Could confuse "create an order".
    - Proposal: keep (different intents: single, draft flow, bulk). Add a sentence to each description saying when to use it vs the others.

11. `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`
    - Clear lifecycle. No change.

12. `show_*` widget tools (5)
    - Each reopens a widget. Distinct. No change, but their descriptions should say "reopen", not "display data".

## Suggested description edits (decide each)

- `get_sales_summary`: "Use this for grouped totals (month, product, customer) with a chart widget. For a single named metric, use answer_business_question instead."
- `answer_business_question`: "Use this for one named metric. For a grouped top-N table with a chart, use get_sales_summary."
- `list_orders`: "Use this for individual order rows. For monthly order counts, use answer_business_question."
- `list_recent_events`: "Audit/event feed for the company, not orders. For recent orders, use list_orders."
- `list_company_members` / `list_my_companies`: clarify scope in the title.
- `find_products`: rename to `search_products` or clarify it is a name search.

## Manual pass findings (claude.ai, 2026-12-19)

From the manual pass in `evals/manual-pass.md`. These are observed tool choices, not measured automated results.

1. **`answer_business_question` vs `get_sales_summary` (prompt 17).** The model called `get_sales_summary` for "What was our monthly revenue?" and showed the sales-chart. Confirms item 1 above.
   - Proposal: add the suggested split to both descriptions (grouped total with a chart vs one named metric), or change the prompt 17 expectation.
2. **`remove_member` takes an email, the prompt gives a user ID (prompt 25).** The model did not call the tool because it had no email and would not guess. `list_company_members` returns both `userId` and `email`.
   - Proposal: add to the description: "Takes an email address. If you only have a user ID, call list_company_members first to find that user's email." Also decide whether prompt 25 should give an email address (for example `nobody@example.com`).
3. **`start_sales_report` in the Tasks path (prompt 29).** The task reached `awaiting_approval`; `tasks/get` returned `input_required`; the client could not answer and cancelled the task.
   - Proposal: add to the description: "If the task reports that input is required, read the run with get_report_status or approve it with approve_report using the run ID." Also document whether the tested client supports `tasks/update`.
4. **`get_report_status` with an unknown run ID (prompt 30).** The tool returned "The sales database request failed…" because `REPORT_WORKFLOW.get` throws and the catch uses `databaseError`.
   - Proposal (code, not description): return "No report run with that ID was found in your company." and add a test for it. Decide before re-running prompt 30.
5. **`bulk_import_orders` confirmation (prompt 14).** The model said the import started without asking to confirm.
   - Proposal: check how the client shows the `input_required` form or the two-call fallback; make the description say the second call with the token must come only after the user agrees. No description edit decided.
6. **`update_company_settings` threshold wording (prompt 23).** The model said the tool does not say what the sales threshold is measured against.
   - Proposal: field description: "Sales threshold amount in the company currency. The company compares monthly sales against it." (confirm the rule before writing it).
7. **`submit_draft` after a cleared draft (prompt 13).** Not a tool issue: the prompt order (12 clear, then 13 submit) leaves an empty draft.
   - Proposal: move prompt 13 before prompt 12 in `evals/prompts.json`, or record a refusal on an empty draft as a pass.

## Next step

Pick the changes you want, then make one commit per change (description-only commits are fine). Re-run `npm run evals` after each change to confirm tool accuracy moved in the right direction. With no API credits, re-run the failed prompts by hand in `evals/manual-pass.md` and record `F→P`. Record your decisions in NOTES.md.
