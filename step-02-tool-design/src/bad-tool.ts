import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

/**
 * A deliberately badly designed version of `create_note`, kept only for the
 * comparison in `tool-design-comparison.md`. It is never registered on the
 * live server: putting a vague competing tool in front of the model would
 * distort the tool-selection tests in prompt 7.
 *
 * Everything wrong here is on purpose:
 * - the name does not say what happens (create? list? update? delete?)
 * - there is no description, so the model gets no guidance beyond the name
 * - the schema accepts anything, so nothing is validated and no field names
 *   are offered for the model to fill in
 * - no annotations, no output schema, and the reply is just "done"
 *
 * To see it advertised, temporarily call `registerBadNoteTool(server)` inside
 * `createServer()` and run `npm run dev` — locally only, never deploy it.
 */
export function registerBadNoteTool(server: McpServer): void {
  server.registerTool(
    "manage_notes",
    {
      // No description on purpose: the model must guess the tool's purpose
      // from its name alone.
      inputSchema: z.object({
        // `any` on purpose: no type, no length limit, no required fields —
        // the schema gives the model nothing to aim at.
        data: z.any(),
      }),
    },
    // `data` is `any` because the schema accepts anything; that looseness is
    // the whole point of this file.
    async ({ data }) => {
      // Whatever arrives is stored as-is under its own prefix, so a local
      // experiment never pollutes the good tools' notes. A call with no
      // `data` still succeeds and stores a note with no text.
      const id = crypto.randomUUID();
      await env.NOTES.put(
        `badnote:${id}`,
        JSON.stringify({ data, receivedAt: new Date().toISOString() }),
      );

      // "done" hides the id the caller would need to read the note back.
      return { content: [{ type: "text", text: "done" }] };
    },
  );
}
