// Embeddings for passages and questions.
//
// The same model must embed both sides: two models put meanings in different
// places, so their numbers cannot be compared. bge-m3 on Workers AI gives
// 1,024 numbers per text.

export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMENSIONS = 1024;
export const TEST_EMBEDDING_MODEL = "test-lexicon-v1";

// Workers AI binding type. The binding is declared in cloudflare.config.ts as "AI".
type AiBinding = {
  run: (model: string, input: { text: string[] }) => Promise<unknown>;
};

/** Pick the test embedder when AP_EMBEDDINGS=test (or EMBEDDINGS=test). */
export function useTestEmbedder(env?: { AI?: unknown; AP_EMBEDDINGS?: string; EMBEDDINGS?: string }): boolean {
  const flag = env?.AP_EMBEDDINGS ?? env?.EMBEDDINGS ?? process.env.AP_EMBEDDINGS ?? process.env.EMBEDDINGS;
  if (flag === "test") return true;
  if (flag === "workers-ai") return false;
  // No AI binding available (unit tests, CI): use the deterministic test embedder.
  if (!env?.AI) return true;
  return false;
}

/** Name of the model that produced (or will produce) these embeddings. */
export function embeddingModelName(env?: { AP_EMBEDDINGS?: string; EMBEDDINGS?: string }): string {
  return useTestEmbedder(env) ? TEST_EMBEDDING_MODEL : EMBEDDING_MODEL;
}

// ---------------------------------------------------------------------------
// Test embedder: deterministic, no network, same result in TS and Python.
// A small fixed word list maps words to dimensions; "po" shares dimensions
// with "purchase" and "order" so the two phrases land near each other. A bias
// dimension (index 0) is always 1 so no vector is ever all zeros.
// ---------------------------------------------------------------------------

const TEST_VOCAB: string[] = [
  "po", "purchase", "order", "discount", "returns", "return", "credit", "terms",
  "invoice", "approval", "approver", "manager", "payment", "pay", "policy",
  "customer", "new", "limit", "amount", "price", "product", "cold", "storage",
  "vaccine", "repair", "truck", "small", "blanket", "utilities", "invoice",
  "damaged", "stock", "opened", "items", "refund", "days", "net", "days",
];

// Synonyms expand a token into related words so phrases match.
const SYNONYMS: Record<string, string[]> = {
  po: ["purchase", "order"],
  purchase: ["po", "order"],
  order: ["po", "purchase"],
};

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function testEmbed(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  vec[0] = 1; // bias, keeps the vector non-zero
  const words = tokenize(text);
  let matched = false;
  for (const raw of words) {
    // Try the word as written and its singular, so "discounts" matches
    // "discount" and "returns" matches "return".
    const forms = [raw];
    if (raw.length > 3 && raw.endsWith("s")) forms.push(raw.slice(0, -1));
    if (raw.endsWith("es")) forms.push(raw.slice(0, -2));
    const expanded = [...new Set(forms.flatMap((w) => [w, ...(SYNONYMS[w] ?? [])]))];
    for (const w of expanded) {
      const idx = TEST_VOCAB.indexOf(w);
      if (idx >= 0) {
        const dim = 1 + (idx % (EMBEDDING_DIMENSIONS - 1));
        vec[dim] += 1;
        matched = true;
      }
    }
  }
  // No known word: mark the text as off-topic on a dimension the vocabulary
  // never uses, so an off-topic question stays far from every real passage and
  // can abstain even with the small test vocabulary.
  if (!matched) vec[EMBEDDING_DIMENSIONS - 1] = 3;
  return vec;
}

// ---------------------------------------------------------------------------
// Real embedder: bge-m3 on Workers AI.
// ---------------------------------------------------------------------------

function normalizeAiResult(result: unknown): number[][] {
  // Workers AI returns { data: number[][] } for batched text.
  const data = (result as { data?: unknown })?.data;
  if (Array.isArray(data)) {
    if (data.length === 0) return [];
    if (Array.isArray(data[0])) {
      return data as number[][];
    }
    // Some shapes return { embedding: number[] } per item.
    if (typeof data[0] === "object" && data[0] !== null && "embedding" in (data[0] as object)) {
      return (data as { embedding: number[] }[]).map((d) => d.embedding);
    }
  }
  throw new Error("Unexpected Workers AI embedding response shape.");
}

function assertDimensions(vectors: number[][]): void {
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding dimension mismatch: expected ${EMBEDDING_DIMENSIONS}, got ${Array.isArray(v) ? v.length : "non-array"}.`,
      );
    }
    for (const n of v) {
      if (typeof n !== "number" || !Number.isFinite(n)) {
        throw new Error("Embedding contains a non-finite number.");
      }
    }
  }
}

export async function embed(
  env: { AI: AiBinding; AP_EMBEDDINGS?: string; EMBEDDINGS?: string },
  texts: string[],
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (useTestEmbedder(env)) {
    const out = texts.map(testEmbed);
    assertDimensions(out);
    return out;
  }
  const result = await env.AI.run(EMBEDDING_MODEL, { text: texts });
  const vectors = normalizeAiResult(result);
  if (vectors.length !== texts.length) {
    throw new Error(
      `Embedding count mismatch: expected ${texts.length}, got ${vectors.length}.`,
    );
  }
  assertDimensions(vectors);
  return vectors;
}