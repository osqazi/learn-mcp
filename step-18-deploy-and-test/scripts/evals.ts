import { readFileSync, writeFileSync } from "node:fs";
import { requireLocalSetting, readLocalSetting } from "./database-url";
import { resolve } from "node:path";

let ANTHROPIC_API_KEY: string;
let STAGING_MCP_URL = "https://learn-mcp-step-18.osqazi.workers.dev/mcp";
let EVAL_MCP_TOKEN: string | undefined;
const MODEL = process.env.EVAL_MODEL ?? "claude-sonnet-4-5";
const MIN_PASS_RATE = Number(process.env.EVAL_MIN_PASS_RATE ?? "0.8");

interface PromptCase {
  id: number;
  prompt: string;
  expectedTool: string;
  expectedArgs: Record<string, unknown>;
  expectedWidget: string | null;
  readOnly: boolean;
}

interface ChoiceResult {
  id: number;
  prompt: string;
  expectedTool: string;
  chosenTool: string | null;
  chosenArgs: Record<string, unknown> | null;
  toolMatch: boolean;
  argsMatch: boolean;
  error?: string;
}

interface RunResult {
  id: number;
  prompt: string;
  expectedTool: string;
  chosenTools: string[];
  toolMatch: boolean;
  error?: string;
}

const prompts: PromptCase[] = JSON.parse(
  readFileSync(resolve("evals", "prompts.json"), "utf8"),
);

function argsSubset(actual: Record<string, unknown> | null, expected: Record<string, unknown>): boolean {
  if (!actual) return Object.keys(expected).length === 0;
  for (const [k, v] of Object.entries(expected)) {
    if (actual[k] !== v) return false;
  }
  return true;
}

async function mcpToolsList(): Promise<any[]> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (EVAL_MCP_TOKEN) headers.authorization = `Bearer ${EVAL_MCP_TOKEN}`;
  const res = await fetch(STAGING_MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  if (!res.ok) throw new Error(`tools/list failed: ${res.status}`);
  const json = (await res.json()) as { result?: { tools?: any[] } };
  return json.result?.tools ?? [];
}

function toAnthropicTools(mcpTools: any[]): any[] {
  return mcpTools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.inputSchema ?? { type: "object", properties: {} },
  }));
}

async function claudeMessage(body: any, extraHeaders: Record<string, string> = {}): Promise<any> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Anthropic API ${res.status}: ${text.slice(0, 500)}`);
  }
  return res.json();
}

async function part1ChoiceOnly(): Promise<ChoiceResult[]> {
  console.log("\n=== Part 1: choice-only eval ===");
  const mcpTools = await mcpToolsList();
  const tools = toAnthropicTools(mcpTools);
  console.log(`Loaded ${tools.length} tools from ${STAGING_MCP_URL}`);

  const results: ChoiceResult[] = [];
  for (const c of prompts) {
    process.stdout.write(`  [${c.id}] ${c.prompt.slice(0, 60)}... `);
    try {
      const json = await claudeMessage({
        model: MODEL,
        max_tokens: 512,
        tools,
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: c.prompt }],
      });
      const toolUse = (json.content ?? []).find((b: any) => b.type === "tool_use");
      const chosenTool = toolUse?.name ?? null;
      const chosenArgs = toolUse?.input ?? null;
      const toolMatch = chosenTool === c.expectedTool;
      const argsMatch = argsSubset(chosenArgs, c.expectedArgs);
      results.push({ id: c.id, prompt: c.prompt, expectedTool: c.expectedTool, chosenTool, chosenArgs, toolMatch, argsMatch });
      console.log(toolMatch ? "OK" : `MISS (got ${chosenTool})`);
    } catch (err) {
      results.push({
        id: c.id,
        prompt: c.prompt,
        expectedTool: c.expectedTool,
        chosenTool: null,
        chosenArgs: null,
        toolMatch: false,
        argsMatch: false,
        error: String(err),
      });
      console.log(`ERROR: ${err}`);
    }
  }
  writeFileSync(resolve("evals", "results-choice.json"), JSON.stringify(results, null, 2));
  return results;
}

async function part2RunReadOnly(): Promise<RunResult[]> {
  console.log("\n=== Part 2: read-only run via MCP connector ===");
  const readOnlyCases = prompts.filter((c) => c.readOnly);
  const results: RunResult[] = [];
  for (const c of readOnlyCases) {
    process.stdout.write(`  [${c.id}] ${c.prompt.slice(0, 60)}... `);
    try {
      const json = await claudeMessage(
        {
          model: MODEL,
          max_tokens: 1024,
          messages: [{ role: "user", content: c.prompt }],
          mcp_servers: [
            {
              type: "url",
              url: STAGING_MCP_URL,
              name: "staging",
              ...(EVAL_MCP_TOKEN ? { authorization_token: EVAL_MCP_TOKEN } : {}),
            },
          ],
          tools: [{ type: "mcp_toolset", mcp_server_name: "staging" }],
        },
        { "anthropic-beta": "mcp-client-2025-04-04" },
      );
      const chosenTools = (json.content ?? [])
        .filter((b: any) => b.type === "tool_use")
        .map((b: any) => b.name);
      const toolMatch = chosenTools.includes(c.expectedTool);
      results.push({ id: c.id, prompt: c.prompt, expectedTool: c.expectedTool, chosenTools, toolMatch });
      console.log(toolMatch ? "OK" : `MISS (got ${chosenTools.join(",") || "none"})`);
    } catch (err) {
      results.push({
        id: c.id,
        prompt: c.prompt,
        expectedTool: c.expectedTool,
        chosenTools: [],
        toolMatch: false,
        error: String(err),
      });
      console.log(`ERROR: ${String(err).slice(0, 200)}`);
    }
  }
  writeFileSync(resolve("evals", "results-run.json"), JSON.stringify(results, null, 2));
  return results;
}

function writeSummary(choice: ChoiceResult[], run: RunResult[]) {
  const lines: string[] = [];
  lines.push("# Eval results");
  lines.push("");
  lines.push(`Model: ${MODEL}  Staging: ${STAGING_MCP_URL}`);
  lines.push("");
  lines.push("## Part 1 - choice-only");
  lines.push("");
  lines.push("| # | Expected | Chosen | Tool | Args |");
  lines.push("|---|---|---|---|---|");
  for (const r of choice) {
    lines.push(`| ${r.id} | ${r.expectedTool} | ${r.chosenTool ?? "-"} | ${r.toolMatch ? "pass" : "FAIL"} | ${r.argsMatch ? "pass" : "FAIL"} |`);
  }
  const cTool = choice.filter((r) => r.toolMatch).length;
  const cArgs = choice.filter((r) => r.argsMatch).length;
  lines.push("");
  lines.push(`Tool accuracy: ${cTool}/${choice.length}. Arg accuracy: ${cArgs}/${choice.length}.`);
  lines.push("");
  lines.push("## Part 2 - read-only run via MCP connector");
  lines.push("");
  lines.push("| # | Expected | Chosen | Match |");
  lines.push("|---|---|---|---|");
  for (const r of run) {
    lines.push(`| ${r.id} | ${r.expectedTool} | ${r.chosenTools.join(", ") || "-"} | ${r.toolMatch ? "pass" : "FAIL"} |`);
  }
  const rTool = run.filter((r) => r.toolMatch).length;
  lines.push("");
  lines.push(`Tool accuracy: ${rTool}/${run.length}.`);
  lines.push("");
  const passed = choice.filter((r) => r.toolMatch && r.argsMatch).length + rTool;
  const total = choice.length + run.length;
  const passRate = total === 0 ? 0 : passed / total;
  lines.push(`Pass rate: ${(passRate * 100).toFixed(1)}% (${passed}/${total}). Minimum: ${(MIN_PASS_RATE * 100).toFixed(1)}%.`);
  lines.push("");
  lines.push("Widgets are not rendered by the API and are checked in the manual pass per client.");
  writeFileSync(resolve("evals", "results.md"), lines.join("\n"));
  console.log(`\nWrote evals/results.md, results-choice.json, results-run.json`);
  console.log(`Pass rate: ${(passRate * 100).toFixed(1)}% (${passed}/${total}), minimum ${(MIN_PASS_RATE * 100).toFixed(1)}%`);
  return { passed, total, passRate };
}

async function main() {
  ANTHROPIC_API_KEY = await requireLocalSetting("ANTHROPIC_API_KEY");
  if (ANTHROPIC_API_KEY.startsWith("replace-with")) {
    console.error("ANTHROPIC_API_KEY is still a placeholder in .dev.vars. Aborting.");
    process.exit(1);
  }
  EVAL_MCP_TOKEN = (await readLocalSetting("EVAL_MCP_TOKEN"))?.trim() || undefined;
  const staging = await readLocalSetting("STAGING_MCP_URL");
  if (staging) STAGING_MCP_URL = staging;
  const choice = await part1ChoiceOnly();
  let run: RunResult[] = [];
  let part2Error: string | undefined;
  try {
    run = await part2RunReadOnly();
  } catch (err) {
    part2Error = String(err);
    console.error("Part 2 failed:", err);
  }
  const { passRate } = writeSummary(choice, run);
  if (part2Error) {
    console.error(`Release blocked: part 2 (read-only run) failed: ${part2Error}`);
    process.exit(1);
  }
  if (passRate < MIN_PASS_RATE) {
    console.error(
      `Release blocked: pass rate ${(passRate * 100).toFixed(1)}% is below the minimum ${(MIN_PASS_RATE * 100).toFixed(1)}%.`,
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
