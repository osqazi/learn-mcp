import type { ToolResult } from "./types";

export function textOf(result: ToolResult | null): string {
  if (!result) return "";
  return (result.content ?? [])
    .map((c) => (c.type === "text" ? c.text ?? "" : ""))
    .filter(Boolean)
    .join("\n");
}

export function parseJson<T>(text: string): T | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}