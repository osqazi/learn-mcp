import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

const SERVER_INFO = {
  name: "learn-mcp-step-02",
  version: "0.1.0",
} as const;

// Notes live in the NOTES KV namespace under one prefix, so a single list()
// finds them all. Nothing is kept in the Worker's memory: Cloudflare runs many
// copies of this Worker, and any of them may serve the next request.
const NOTE_PREFIX = "note:";

const NOTE_KINDS = ["call", "email", "meeting", "other"] as const;

interface Note {
  id: string;
  text: string;
  kind: (typeof NOTE_KINDS)[number];
  createdAt: string;
}

// Ids are UUIDs minted by create_note, so the schema can demand the exact
// format instead of accepting any string. Each custom message says what to do
// next, because the model reads it and retries — a bare type error wastes a turn.
const noteIdSchema = z
  .string({
    error:
      "Required. Pass a note id exactly as returned by create_note or list_notes.",
  })
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "Must be a note id returned by create_note or list_notes.",
  )
  .describe("The note's id, exactly as returned by create_note or list_notes.");

function preview(text: string): string {
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** Read one note from KV, or null when no note has this id. */
async function readNote(id: string): Promise<Note | null> {
  // KV only holds values this Worker wrote, so the JSON is already in our own
  // shape; the cast asserts that instead of re-validating on every read.
  const value = await env.NOTES.get(`${NOTE_PREFIX}${id}`, "json");
  return value as Note | null;
}

/**
 * Build a fresh MCP server for one request.
 *
 * Keep this factory free of request and user state: the Worker calls it again
 * for every request, and nothing here lives between calls. Tools reach shared
 * data through the `env` binding import (KV), not through memory.
 */
export function createServer(): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      "A stateless notes server for Stockroom sales reps. The rep's notes are stored here, not in local files — when the user asks what they wrote, saved or noted about a customer, start with list_notes. Use list_notes to browse notes and find their ids, get_note to read one note in full, create_note to save a new note, and delete_note to remove one.",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List saved notes, newest first, with each note's id, kind, creation time and a short preview of its text. Start here when the user asks what they wrote or saved, or refers to a note by its content (for example, 'the note about Karachi Foods') — the preview carries the note's own words, so you can pick the right id and then use get_note to read it in full. Pass `kind` to list only calls, emails, meetings or other notes; pass `limit` to cap how many come back. Returns a note-free message when nothing matches.",
      inputSchema: z.object({
        kind: z
          .enum(NOTE_KINDS)
          .optional()
          .describe("Only list notes of this kind. Omit to list every kind."),
        // Bounds get their own messages so a rejected value arrives with the
        // valid range, and the model can correct it without guessing.
        limit: z
          .number({ error: "Must be a whole number between 1 and 100." })
          .int("Must be a whole number between 1 and 100.")
          .min(1, "Must be at least 1.")
          .max(100, "Must be 100 or fewer.")
          .default(20)
          .describe(
            "Maximum notes to return, newest first. Defaults to 20; hard cap 100.",
          ),
      }),
      outputSchema: z.object({
        count: z.number().int(),
        notes: z.array(
          z.object({
            id: z.string(),
            kind: z.enum(NOTE_KINDS),
            createdAt: z.string(),
            preview: z.string(),
          }),
        ),
      }),
      // Read-only and safe to repeat, so a host may run it without asking;
      // closed world: it only reads our own KV, never anything outside it.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ kind, limit }) => {
      // One list() gets every key; each value is fetched to sort and filter.
      // Fine for a notes demo — step 5 moves real data to Postgres, which
      // filters, sorts and limits in a single query.
      const listed = await env.NOTES.list({ prefix: NOTE_PREFIX });
      const notes = (
        await Promise.all(
          listed.keys.map((key) => env.NOTES.get(key.name, "json")),
        )
      )
        .filter((value): value is Note => value !== null)
        .filter((note) => kind === undefined || note.kind === kind)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);

      if (notes.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: kind ? `No ${kind} notes.` : "No notes yet.",
            },
          ],
          structuredContent: { count: 0, notes: [] },
        };
      }

      const lines = notes.map(
        (note) =>
          `- ${note.id} (${note.kind}, ${note.createdAt}): ${preview(note.text)}`,
      );
      const heading =
        notes.length === 1
          ? "1 note, newest first:"
          : `${notes.length} notes, newest first:`;

      // Structured content mirrors the text: ids, kinds and previews only —
      // the full text stays behind get_note so the payload stays small.
      return {
        content: [{ type: "text", text: `${heading}\n${lines.join("\n")}` }],
        structuredContent: {
          count: notes.length,
          notes: notes.map((note) => ({
            id: note.id,
            kind: note.kind,
            createdAt: note.createdAt,
            preview: preview(note.text),
          })),
        },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Read one note's entire text — the whole note, not a preview — by its id. If the user refers to a note by its content rather than its id, find the id with list_notes first, then call this. Returns an error if no note has that id.",
      inputSchema: z.object({
        id: noteIdSchema,
      }),
      outputSchema: z.object({
        id: z.string(),
        kind: z.enum(NOTE_KINDS),
        createdAt: z.string(),
        text: z.string(),
      }),
      // Same hints as list_notes: reading never changes anything.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const note = await readNote(id);
      if (!note) {
        return {
          content: [
            {
              type: "text",
              text: `Note ${id} not found. Use list_notes to see the ids you have.`,
            },
          ],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Note ${note.id} (${note.kind}, created ${note.createdAt}):\n${note.text}`,
          },
        ],
        structuredContent: {
          id: note.id,
          kind: note.kind,
          createdAt: note.createdAt,
          text: note.text,
        },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Save a note",
      description:
        "Save one new note and return the id you need to read or delete it later. Use this when the user wants something recorded for the record — a call summary, a follow-up, a promise made on a call. One call saves exactly one note.",
      inputSchema: z.object({
        text: z
          .string({
            error: "Required. Pass the note's text, 1 to 1000 characters.",
          })
          .min(1, "Must not be empty.")
          .max(
            1000,
            "Must be 1000 characters or fewer — shorten it or save it as two notes.",
          )
          .describe("The note's text. Required; 1 to 1000 characters."),
        kind: z
          .enum(NOTE_KINDS)
          .default("other")
          .describe(
            "What the note is about: call, email, meeting or other. Defaults to other.",
          ),
      }),
      outputSchema: z.object({
        id: z.string(),
        kind: z.enum(NOTE_KINDS),
        createdAt: z.string(),
        text: z.string(),
      }),
      // Writes, but adds rather than destroys — and each call makes a new
      // note, so a retry would duplicate it (not idempotent).
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ text, kind }) => {
      const note: Note = {
        id: crypto.randomUUID(),
        text,
        kind: kind ?? "other",
        createdAt: new Date().toISOString(),
      };

      await env.NOTES.put(`${NOTE_PREFIX}${note.id}`, JSON.stringify(note));

      return {
        content: [
          {
            type: "text",
            text: `Created note ${note.id} (${note.kind}): ${note.text}`,
          },
        ],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one note by its id and confirm what was removed. This cannot be undone, so use get_note first if you need to check what an id refers to. Returns an error if no note has that id.",
      inputSchema: z.object({
        id: noteIdSchema,
      }),
      outputSchema: z.object({
        id: z.string(),
        kind: z.enum(NOTE_KINDS),
        preview: z.string(),
      }),
      // The one destructive tool: hosts may want to confirm before running
      // it. Still idempotent — a second delete changes nothing (it just
      // reports not found) — so a client that retries after a timeout is safe.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const note = await readNote(id);
      if (!note) {
        return {
          content: [
            {
              type: "text",
              text: `Note ${id} not found. Use list_notes to see the ids you have.`,
            },
          ],
          isError: true,
        };
      }

      await env.NOTES.delete(`${NOTE_PREFIX}${id}`);

      return {
        content: [
          {
            type: "text",
            text: `Deleted note ${note.id} (${note.kind}): ${preview(note.text)}`,
          },
        ],
        structuredContent: {
          id: note.id,
          kind: note.kind,
          preview: preview(note.text),
        },
      };
    },
  );

  return server;
}
