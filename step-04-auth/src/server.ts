import {
  McpServer,
  ResourceTemplate,
  type ServerNotifier,
} from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

type Tenant = { userId: string; orgId: string; role: string; email?: string };

const SERVER_INFO = {
  name: "learn-mcp-step-04",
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

// Tenant-scoped key: company + user. The tenant comes from the verified
// token/membership lookup, never from tool input.
function noteKey(tenant: Tenant, id: string): string {
  return `org:${tenant.orgId}:user:${tenant.userId}:${NOTE_PREFIX}${id}`;
}

function notePrefix(tenant: Tenant): string {
  return `org:${tenant.orgId}:user:${tenant.userId}:${NOTE_PREFIX}`;
}

// Ids are UUIDs minted by create_note, so the schema can demand the exact
// format instead of accepting any string. Each custom message says what to do
// next, because the model reads it and retries â€” a bare type error wastes a turn.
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

function noteUri(id: string): string {
  return `note://${id}`;
}

function noteTitle(note: Note): string {
  return `${note.kind[0].toUpperCase()}${note.kind.slice(1)} note (${note.createdAt})`;
}

function noteResourceDescription(note: Note): string {
  return `${note.kind} note, created ${note.createdAt}. ${preview(note.text)}`;
}

function noteIdFromUri(uri: URL): string | null {
  if (uri.protocol !== "note:") return null;
  // note://<id> parses with the id as the host; reject anything extra.
  const id = decodeURIComponent(uri.hostname);
  if (!id || uri.pathname !== "" || uri.username || uri.password || uri.port || uri.search || uri.hash) {
    return null;
  }
  return noteIdSchema.safeParse(id).success ? id : null;
}

/** Read one note from KV, or null when no note has this id. */
async function readNote(tenant: Tenant, id: string): Promise<Note | null> {
  // KV only holds values this Worker wrote, so the JSON is already in our own
  // shape; the cast asserts that instead of re-validating on every read.
  const value = await env.NOTES.get(noteKey(tenant, id), "json");
  return value as Note | null;
}

/** List notes from KV, newest first. */
async function listNotes(tenant: Tenant, kind?: (typeof NOTE_KINDS)[number], limit = 100): Promise<Note[]> {
  // One list() gets every key; each value is fetched to sort and filter.
  // Fine for a notes demo â€” step 5 moves real data to Postgres, which
  // filters, sorts and limits in a single query.
  const listed = await env.NOTES.list({ prefix: notePrefix(tenant) });
  const notes = (
    await Promise.all(listed.keys.map((key) => env.NOTES.get(key.name, "json")))
  )
    .filter((value): value is Note => value !== null)
    .filter((note) => kind === undefined || note.kind === kind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return notes.slice(0, limit);
}

/**
 * Build a fresh MCP server for one request.
 *
 * Keep this factory free of request and user state: the Worker calls it again
 * for every request, and nothing here lives between calls. Tools reach shared
 * data through the `env` binding import (KV), not through memory.
 *
 * `notify` is the stateless handler's notifier. Notifications travel on the
 * handler's event bus, which outlives any one server instance; a server built
 * for one request cannot reach a `subscriptions/listen` stream that another
 * request holds open, so list-changed notices must go through this notifier.
 */
// The verified identity for this request. undefined means the server was
// built without auth context - we fail closed rather than inventing a tenant.
function requireTenant(authInfo: unknown): { userId: string; orgId: string; role: string; email?: string } {
  const tenant = (authInfo as { tenant?: { userId: string; orgId: string; role: string; email?: string } } | undefined)?.tenant;
  if (!tenant?.orgId || !tenant?.userId || !tenant?.role) {
    throw new Error("Missing verified tenant on the request. The /mcp route must authenticate before calling tools.");
  }
  return tenant;
}

export function createServer(notifier?: ServerNotifier, authInfo?: unknown): McpServer {
  // Notifications are delivered through the handler's event bus (outlives this
  // per-request server instance), so list-changed notices reach open streams.
  const bus: any = notifier ?? {
    resourceListChanged() { return Promise.resolve(); },
    resourceUpdated() { return Promise.resolve(); },
  };
  // Resolve the tenant once per server instance. The handler creates a fresh
  // server per request, so this is per-request and always reflects the current
  // (re-checked) role from the token+membership lookup done in src/index.ts.
  const tenant = requireTenant(authInfo);
  const server = new McpServer(
    { ...SERVER_INFO, websiteUrl: "https://github.com/panaversity/learn-agentic-ai" },
    {
      capabilities: { logging: {} },
      instructions:
        "A stateless notes server for signed-in Stockroom reps. Each user belongs to a company; identity (user, company, role) comes from the verified token and the membership record re-checked on every request, never from tool arguments. Notes are stored here (KV), not in local files. Use list_notes to browse, get_note/resources/read to read one, create_note to save, delete_note to remove, whoami to see your verified identity. The summarize_notes prompt builds a ready-made summary.",
    },
  );
  // Resources are app/user-controlled context. Each note is exposed at a stable
  // URI (note://<id>) so a client can attach it directly; tools remain the
  // model-controlled way to act on notes.
  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const notes = await listNotes(tenant);
        return {
          resources: notes.map((note) => ({
            uri: noteUri(note.id),
            name: note.id,
            title: noteTitle(note),
            description: noteResourceDescription(note),
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Note",
      description:
        "A saved Stockroom note. Read it by URI to attach the full note text as context.",
      mimeType: "text/plain",
    },
    async (uri) => {
      const id = noteIdFromUri(uri);
      if (!id) {
        throw new Error(
          `Invalid note URI: ${uri.href}. Use a note:// URI returned by resources/list.`,
        );
      }

      const note = await readNote(tenant, id);
      if (!note) {
        throw new Error(
          `Note ${id} not found. Use resources/list or list_notes to see available notes.`,
        );
      }

      return {
        contents: [
          {
            uri: uri.href,
            name: note.id,
            title: noteTitle(note),
            mimeType: "text/plain",
            text: `Note ${note.id} (${note.kind}, created ${note.createdAt}):\n${note.text}`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List saved notes, newest first, with each note's id, kind, creation time and a short preview of its text. Start here when the user asks what they wrote or saved, or refers to a note by its content (for example, 'the note about Karachi Foods') â€” the preview carries the note's own words, so you can pick the right id and then use get_note to read it in full. Pass `kind` to list only calls, emails, meetings or other notes; pass `limit` to cap how many come back. Returns a note-free message when nothing matches.",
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
      const notes = await listNotes(tenant, kind, limit);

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

      // Structured content mirrors the text: ids, kinds and previews only â€”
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
        "Read one note's entire text â€” the whole note, not a preview â€” by its id. If the user refers to a note by its content rather than its id, find the id with list_notes first, then call this. Returns an error if no note has that id.",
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
      const note = await readNote(tenant, id);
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
        "Save one new note and return the id you need to read or delete it later. Use this when the user wants something recorded for the record â€” a call summary, a follow-up, a promise made on a call. One call saves exactly one note.",
      inputSchema: z.object({
        text: z
          .string({
            error: "Required. Pass the note's text, 1 to 1000 characters.",
          })
          .min(1, "Must not be empty.")
          .max(
            1000,
            "Must be 1000 characters or fewer â€” shorten it or save it as two notes.",
          )
          .describe("The note's text. Required; 1 to 1000 characters."),
        // No default: a silent fallback to "other" would classify the note for
        // the model, and a note filed wrongly is invisible to kind filters.
        kind: z
          .enum(NOTE_KINDS, {
            error:
              "Required. Pass one of: call, email, meeting or other. Infer it from what the note records.",
          })
          .describe(
            "What the note records: call for a phone or video call, email for a message thread, meeting for an in-person or online meeting, other for anything else. Required; infer it from the note's text instead of defaulting to other.",
          ),
      }),
      outputSchema: z.object({
        id: z.string(),
        kind: z.enum(NOTE_KINDS),
        createdAt: z.string(),
        text: z.string(),
      }),
      // Writes, but adds rather than destroys â€” and each call makes a new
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
        kind,
        createdAt: new Date().toISOString(),
      };

      await env.NOTES.put(noteKey(tenant, note.id), JSON.stringify(note));
      // Every open listen stream that opted in to resourcesListChanged hears
      // this; the resource list now has one more note.
      bus?.resourcesChanged?.();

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
      // it. Still idempotent â€” a second delete changes nothing (it just
      // reports not found) â€” so a client that retries after a timeout is safe.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const note = await readNote(tenant, id);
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

      await env.NOTES.delete(noteKey(tenant, id));
      // Same notice as create_note: the list lost a note.
      bus?.resourcesChanged?.();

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

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize my notes",
      description:
        "Prepare a summary of the rep's saved Stockroom notes. Optionally focus on one kind of note (call, email, meeting, or other).",
      argsSchema: z.object({
        tag: z
          .string()
          .max(30)
          .optional()
          .describe(
            "Optional note kind to focus on: call, email, meeting, or other. Omit to summarize all notes.",
          ),
      }),
    },
    async ({ tag }) => {
      const focus = tag?.trim();
      const focusLine = focus
        ? `Focus only on notes whose kind matches "${focus}". If that is not a note kind, treat it as a keyword to look for in the notes, and read a note in full before including it.`
        : "Cover all note kinds.";

      return {
        description: focus
          ? `Summarize Stockroom notes (focus: ${focus})`
          : "Summarize Stockroom notes",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Summarize my Stockroom sales notes.",
                focusLine,
                "",
                "Use the notes data available on this MCP server, not your memory of it:",
                "1. Find the relevant notes with the list_notes tool (pass its `kind` argument when a note kind was requested) or with resources/list. The previews carry the notes' own words, so use them to choose which notes to read.",
                "2. Read every note you will mention in full: use the get_note tool with its id, or resources/read with the note://{id} URI. Do not summarize from previews alone.",
                "3. Group the summary by customer or account when names appear, then list follow-ups and promises. Name the note ids you used so the rep can check them.",
                "4. If there are no matching notes, say so clearly instead of inventing a summary.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );


  // Admin-only: list members of THIS company (the tenant). The company comes
  // from the verified token+membership lookup — never from the model. A
  // non-admin gets a clear, recoverable 403-style tool error (isError).
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List the members of the signed-in user's company and their roles. Admin-only. Use this to see who belongs to the company and which role each person has. Read-only; returns a clear 403-style error for non-admins.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      if (tenant.role !== "admin") {
        return {
          content: [
            {
              type: "text",
              text: `403 Forbidden: list_company_members is admin-only. Your role in this company is "${tenant.role}", so you can't list company members. Ask a company admin to run this or to grant you the admin role.`,
            },
          ],
          isError: true,
        };
      }

      // Read from D1 (auth DB). Scoped to this tenant's org only.
      // Column names follow the Better Auth schema (snake_case in SQLite).
      const result = await env.DB.prepare(
        "select m.user_id as userId, u.email as email, u.name as name, m.role as role " +
          "from member m left join user u on u.id = m.user_id " +
          "where m.organization_id = ?1 order by m.created_at asc",
      )
        .bind(tenant.orgId)
        .all<{ userId: string; email: string | null; name: string | null; role: string }>();

      const members = (result.results ?? []).map((r) => ({
        userId: r.userId,
        email: r.email,
        name: r.name,
        role: r.role,
      }));
      const lines = members.map((m) => `- ${m.name || m.email || m.userId} <${m.email ?? "no-email"}> — ${m.role} (id: ${m.userId})`);
      return {
        content: [
          {
            type: "text",
            text:
              members.length === 0
                ? "No members found for this company."
                : `Company members (${members.length}):\n${lines.join("\n")}`,
          },
        ],
        structuredContent: { orgId: tenant.orgId, members },
      };
    },
  );

  // Identity tool: proves the verified identity is available inside handlers.
  // userId/orgId come from the verified token; role was re-checked in D1 on
  // this request (see src/index.ts resolveTenant). No tool arg is trusted.
  server.registerTool(
    "whoami",
    {
      title: "Who am I",
      description:
        "Show the signed-in user's identity as the server sees it: user id, company id, and current role. The company comes from the verified token (the company you connected as), and the role is re-checked from the membership table on every request. Read-only.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      return {
        content: [
          {
            type: "text",
            text: `Signed in as ${tenant.email ?? tenant.userId} (user: ${tenant.userId}), company: ${tenant.orgId}, role: ${tenant.role}. The company was read from the verified token; the role was re-checked from membership on this request.`,
          },
        ],
        structuredContent: { userId: tenant.userId, orgId: tenant.orgId, role: tenant.role, email: tenant.email ?? null },
      };
    },
  );
  return server;
}








