// Real Workers AI embeddings over the REST API, for the scripts that run
// outside the Worker (the embed loader and the retrieval eval). The Worker
// itself uses the AI binding; these scripts cannot, so they call the same model
// with an API token, which keeps both sides on one model.

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../src/embed";
import { readLocalSetting } from "./database-url";

export async function readSetting(name: string): Promise<string | undefined> {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  const fromDev = await readLocalSetting(name);
  if (fromDev) return fromDev;
  // Fall back to .secrets/embeddings.env (book convention). Keep this token in a
  // name cf does not read, so a deploy never picks it up.
  try {
    const contents = await readFile(resolve(process.cwd(), ".secrets", "embeddings.env"), "utf8");
    for (const rawLine of contents.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const sep = line.indexOf("=");
      if (sep < 1 || line.slice(0, sep).trim() !== name) continue;
      return line.slice(sep + 1).trim().replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    // ignore a missing file
  }
  return undefined;
}

export async function restEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const accountId = (await readSetting("CLOUDFLARE_ACCOUNT_ID")) ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = (await readSetting("WORKERS_AI_API_TOKEN")) ?? process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) {
    throw new Error("Set CLOUDFLARE_ACCOUNT_ID and WORKERS_AI_API_TOKEN (in .dev.vars or .secrets/embeddings.env).");
  }
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBEDDING_MODEL}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts }),
    },
  );
  if (!res.ok) {
    throw new Error(`Workers AI request failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { result?: { data?: unknown }; data?: unknown };
  const data = (json.result as { data?: unknown } | undefined)?.data ?? json.data;
  if (!Array.isArray(data)) throw new Error("Unexpected Workers AI response.");
  const vectors: number[][] = Array.isArray(data[0])
    ? (data as number[][])
    : (data as { embedding: number[] }[]).map((d) => d.embedding);
  if (vectors.length !== texts.length) {
    throw new Error(`Expected ${texts.length} embeddings, got ${vectors.length}.`);
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(`Bad embedding dimensions: ${v?.length}`);
    }
  }
  return vectors;
}