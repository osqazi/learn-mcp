import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const SERVER_INFO = {
  name: "learn-mcp-step-01",
  version: "0.1.0",
} as const;

/**
 * Build a fresh MCP server for one request.
 *
 * Keep this factory free of request, environment and user state: the Worker
 * calls it again for every request, and nothing here lives between calls.
 */
export function createServer(): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      "A minimal stateless MCP server. Use greet to address a person by name, and get_time to read the current time in an IANA time zone.",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet a person",
      description:
        "Return a friendly greeting for the given name. Use this when the user asks to be greeted or addressed by name.",
      inputSchema: z.object({
        name: z
          .string()
          .min(1)
          .max(100)
          .describe("The name to greet. Required."),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}!`;

      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Return the current date and time. Pass an IANA time zone such as Asia/Kolkata or UTC; omit it to use UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("Optional IANA time zone name, for example Asia/Kolkata or UTC."),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      let formatter: Intl.DateTimeFormat;

      try {
        formatter = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "medium",
        });
      } catch {
        // Return a tool error so the model can correct the argument instead of seeing an opaque exception.
        return {
          content: [
            {
              type: "text",
              text: `Unknown IANA time zone "${zone}". Try a name such as Asia/Kolkata or UTC.`,
            },
          ],
          isError: true,
        };
      }

      const now = new Date();
      const formatted = formatter.format(now);
      const utc = now.toISOString();

      return {
        content: [
          {
            type: "text",
            text: `Current time in ${zone}: ${formatted} (${utc}).`,
          },
        ],
        structuredContent: { timezone: zone, formatted, utc },
      };
    },
  );

  return server;
}
