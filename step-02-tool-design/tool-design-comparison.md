# Bad design vs good design: `manage_notes` vs `create_note`

This step ships two versions of the same tool:

- **Good** — `create_note` in [`src/server.ts`](src/server.ts), registered on the live server.
- **Bad** — `manage_notes` in [`src/bad-tool.ts`](src/bad-tool.ts), deliberately worse. It is never registered; it exists only to compare against.

Both would face the same request: *"Save that Ali wants a price list on Friday."*

## Side by side

| | Good: `create_note` | Bad: `manage_notes` |
| --- | --- | --- |
| Name | `create_note` — verb + object, says what one call does | `manage_notes` — create? list? update? delete? |
| Description | Says when to use it, that one call saves exactly one note, and that it returns the id | None — the name is the only signal |
| Input schema | `text`: required, 1–1000 characters; `kind`: four named options with a default | `data`: accepts any JSON, no fields, no limits |
| Invalid input | Rejected before the handler runs, with a message that says what to pass instead | Accepted — anything passes — so mistakes surface late, or as stored garbage |
| Result | `outputSchema`, `structuredContent`, and a text summary containing the new id | The word "done" |
| Annotations | Set explicitly, so a host knows it writes but does not destroy | Unset — a host must assume the worst |

## Why the good version gets called correctly more often

**The model chooses the tool from its name and description.** Every turn, the model re-reads all tool definitions — they are prompts, not documentation. "Save one new note and return the id you need to read or delete it later" maps straight onto the user's request, so `create_note` is the obvious pick. `manage_notes` with no description matches anything note-related, and with four tools in the list the model has to guess — and guessing is where wrong picks come from.

**The schema is the model's only specification for the arguments.** `text` (required, bounded) and `kind` (four named options) are fields the model can fill correctly on the first attempt. `data: any` names nothing: there is no field to put the sentence in, so the model improvises — a bare string here, an object there, sometimes nothing — and no part of the schema told it otherwise.

**Good errors make the second call succeed.** A precise schema rejects wrong calls early with a message that says what to pass instead, so the model corrects itself immediately. A loose schema lets bad calls through: they either fail deep inside the handler with an opaque message or silently store useless data — and the model gets nothing to correct against.

The three effects compound: correct tool, correct arguments, useful reply — on the first call. That is what "called correctly more often" means in practice, and prompt 7's five test prompts are where you verify it in Claude and ChatGPT.

## Try it yourself

To see the bad tool advertised, temporarily call `registerBadNoteTool(server)` inside `createServer()` in `src/server.ts` and run `npm run dev`, then ask the model the same request against both servers. Keep it local — never deploy it.
