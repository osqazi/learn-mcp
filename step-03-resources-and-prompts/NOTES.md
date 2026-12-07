Live `/mcp` URL: https://learn-mcp-step-03.osqazi.workers.dev/mcp

## Live checks

Deployed with `npm run deploy` (Worker `learn-mcp-step-03`, KV namespace `learn-mcp-step-03-notes`). The same endpoint answers both protocol eras: `2026-07-28` and the legacy `initialize` handshake (`2025-11-25`).

Checked from the terminal with the MCP Inspector CLI against the deployed URL:

- `resources/templates/list` returns the `note://{id}` template.
- `tools/call create_note` created a demo call note.
- `resources/list` lists it, and `resources/read --uri note://<id>` returns the full text.
- `prompts/list` lists `summarize_notes`, and `prompts/get --prompt-name summarize_notes --prompt-args tag=call` returns the message with the "focus: call" line.

To repeat the prompt check from PowerShell:

```powershell
npx.cmd -y @modelcontextprotocol/inspector --cli https://learn-mcp-step-03.osqazi.workers.dev/mcp --transport http --method prompts/get --prompt-name summarize_notes --prompt-args tag=call --format json
```

Checked in the Claude apps (2026-12-07):

- claude.ai and Claude Desktop both loaded the connector and ran `create_note` and `get_note` from an ordinary chat message. The note card Claude displayed (Id, Created at, Kind, Text) is `get_note`'s structured content, not a resource read.
- **Prompts are surfaced.** The **+** menu lists the connector's prompt as "Summarize my notes" (the prompt's title, not its name), and picking it inserts the prompt message into the chat. Confirmed in Claude Desktop. It did not need a `/` command.
- **Resources are not surfaced.** No note picker appeared, so the model read the note with the `get_note` tool. Claude's docs also list resource subscriptions as unsupported, so a note created mid-chat does not refresh the app's resource list.
- **ChatGPT (Plugins):** connected as a custom MCP server at the same `/mcp` URL and saved a note, "Owais Qazi in MetaLog International wants a quotation by Thursday", filed as `other` because the message did not say it was a call. The notes tools work there; the plugin surface lists tools only, so the resource and prompt evidence in this folder comes from the Inspector and Claude. All three clients hit the same endpoint, so the server behaves the same; only what each client shows differs.

## Tool design fix: `kind` is now required

A trial in Claude Desktop showed the cost of a silent default. `create_note` used to accept `kind` as optional with `.default("other")`, so the model could save "Dana at Northwind wants a quote by Friday" without a kind. The note landed in `other`, and "summarise my **call** notes" then left it out — the data was saved, but a filter could not find it.

The fix is to make the model state the kind: `kind` is a required enum with no default, and its description tells the model to infer the kind from the note's text instead of guessing `other`. The handler stores the value it receives instead of filling one in. A test now fails if `create_note` accepts a note with no kind.

The lesson for later steps: a default is a decision the model did not make. If a field changes how the data is found later, make it required and describe how to choose.

## The prompt I added

`summarize_notes` is a named prompt with one optional argument, `tag`. A rep can pick it and say, for example, `tag=call`, to focus on call notes. `prompts/get` returns a message that tells the model to:

1. find notes with `list_notes` (passing its `kind` argument when a note kind was requested) **or** with `resources/list`, using the previews to choose;
2. read every note it will mention in full with `get_note` **or** `resources/read` at `note://{id}`, rather than guessing from previews;
3. group the result by customer or account, list follow-ups and promises, and name the note ids it used;
4. say clearly when nothing matches.

The prompt carries no note text. It is only a starting instruction; the data comes from the tools and resources at run time. That keeps the prompt small and avoids a stale copy of the notes.

## Why MCP prompts are rarely used today

Prompts are still part of MCP (the 2026-07-28 spec does not deprecate them), but the maintainers say they have mostly fallen out of use. In practice:

- A prompt is a **one-shot message template**: it is injected only when a person finds and picks it — in Claude's **+** menu, for example — and then it is just text for that turn. It cannot check where the model is in the job or load more detail later.
- Each client decides whether and how to show prompts. Claude gives a connector's prompts an entry point in the **+** menu (this step's "Summarize my notes" appeared there and inserted its message when picked), but other clients give prompts no entry point at all, so a prompt a rep can reach in one client may be invisible in another. That is why this server keeps the same notes reachable through tools as well.
- Standing rules now usually arrive from the client or project instructions, and reusable *procedures* are better shipped as skills that load only when needed. A prompt sits awkwardly between the two: too manual to be dependable, too fixed to adapt.

So this step keeps one deliberately small prompt to learn the primitive, not as the main way to get work done.

## Prompt vs a skill served over MCP (step 10)

| | `summarize_notes` prompt here | A skill served over MCP in step 10 |
| --- | --- | --- |
| **Who picks it** | The **user**, from the client's **+** menu (Claude) or a slash menu (Claude Code, OpenCode). The model never chooses a prompt on its own. | The **model**, from the skills the server lists, after the client has checked the skill and asked the user to approve it. The server can also serve a different skill to each company because it knows who is calling. |
| **When it loads** | Only when the user selects it; the whole template is inserted once at the start of that turn, whether or not every line is needed. | Short metadata is listed up front; the full instructions (and any supporting files) are read only when the task needs them — progressive disclosure, via `skills/get` and `resources/read`. A changed skill can be approved again. |
| **Why it travels better across clients** | It depends on each host giving prompts an entry point and rendering the template. Claude's **+** menu does (verified here), but support is uneven and a prompt only exists for the turn it was picked. | It is served from the server over standard MCP as `skill://` resources plus the Skills over MCP extension: one versioned playbook, shared by every client that supports the extension, with no per-user install and no client-specific menu to learn. Clients without the extension still work because the tools are written to make sense on their own. |

Skills over MCP is a Beta extension, and client support changes — check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) before claiming it works everywhere. The point is not that every client already loads skills; it is that the know-how lives with the server and travels over standard MCP resources instead of depending on a prompt UI in each client.

## Tool, resource or prompt?

I reviewed every exposed feature in `src/server.ts`. The rule I used: **the model picks tools, the app or user picks resources, and the user picks prompts.**

| Feature | Primitive | Why |
| --- | --- | --- |
| `list_notes` (`kind`, `limit`) | **Tool** | The model decides to browse when a rep asks what they wrote or saved. Its arguments filter and cap the result, which a fixed resource address cannot do, and the previews let the model choose which note to read next. |
| `get_note` | **Tool** | Reading one note by id is part of a tool-driven chain (`list_notes` → `get_note`). It also guarantees a full-text path in clients that do not surface resources. |
| `create_note` | **Tool** | It changes KV. Resources are read-only and prompts are text; only a model-called tool can perform an action and report the new id. |
| `delete_note` | **Tool** | A destructive action with `destructiveHint: true`. It must stay a tool so the host can decide whether to confirm it. |
| `note://{id}` template, `resources/list`, `resources/read` | **Resource** | A note is fixed data at a stable URI that a person or host may attach to the chat. The model does not decide to attach it; the resource list and read are the app/user-controlled path to the same data. |
| `summarize_notes` | **Prompt** | It is a named template a rep chooses to start a repeat task. It carries no note data and its messages tell the model which tools and resources to use. |
| `notifications/resources/list_changed` after create/delete | **Not a primitive** — an MCP resource notification | It is advisory: it tells a listening client its cached resource list is stale. It belongs with the resources, not with the tools that caused the change. |
| Server `instructions`, Zod schemas, tool annotations, KV helpers (`listNotes`, `readNote`, `noteUri`, `noteIdFromUri`) | **Not primitives** — plumbing | They describe, validate and serve the three primitives above; none is something a client chooses. |

## What I would move

1. **Move the procedure in `summarize_notes` into a skill in step 10 for the real product.** Summarising spans several calls and is repeated; a skill can be loaded on demand, updated with the tools it uses, and tailored per company. Keep this small prompt as the teaching example and as a fallback for clients that do not show prompts the way we expect.
2. **Do not retire `get_note` in this step, but treat it as the portable twin of `resources/read`.** If every target client reliably exposes resources later, it can become a thin alias or go away. Until then, removing it would break the full-note path in clients that hide resources.
3. **Keep `list_notes` as a tool when the data moves to Neon in step 5.** Filtering by kind and capping the result are queries, not fixed addresses. The KV helper currently loads and sorts every note in the Worker, which is fine for this demo but should become a paginated database query; `resources/list` should stay bounded rather than trying to accept `kind` and `limit`.
4. **Add confirmation for `delete_note` in step 16, not here.** It stays a tool; only the elicitation around it changes.
5. **Scope resource reads to the caller in steps 4 and 7.** A `note://{id}` URI is an address, not a permission: once there are users and companies, `resources/read` must return "not found" for a note the caller may not see. That is a security change to the resource handler, not a change of primitive.
6. **Keep the server instructions short.** Any longer how-to belongs in a step-10 skill, not in the always-loaded instructions or in another prompt.

Nothing else in this step needs to move. All four tools stay tools, the note URI stays a resource, and the one prompt stays a prompt until the skill replaces it.

## Reflection

- **What I learned:** An MCP server has three primitives, and the difference is who picks them: the model picks a tool, the host or user attaches a resource, and a person picks a prompt. I also learned that each client decides how much of that it shows, so the same server looked like tools only in ChatGPT, tools plus a prompt menu in Claude, and everything in the Inspector.
- **What was hard and how I got past it:** The stateless handler builds a new server for every request, so resource-change notifications were hard to test. Reading the handler's notifier and testing an open `subscriptions/listen` stream settled it. My own trial in Claude also exposed a tool-design bug: a silent `kind` default filed a call note as `other`, so I made `kind` required and added a test that rejects a note without one.
- **What I will learn next on my own:** How to make these resources and tools safe for many users and companies before the notes move to Postgres, which is the auth and tenancy work in steps 4 to 7. I want to understand how scoping a resource read to the caller differs from scoping a tool call.
