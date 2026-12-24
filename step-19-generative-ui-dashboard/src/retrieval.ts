// Search by meaning, scoped to one company.
//
// Every query runs inside the caller's transaction with app.tenant_id set, so
// row-level security keeps each company's passages and products apart. The
// company and the embedding live on the same row so the database can narrow by
// company before it searches by meaning.

import { embed, embeddingModelName, EMBEDDING_DIMENSIONS } from "./embed";

export type PolicyPassageResult = {
  documentId: string;
  title: string;
  file: string | null;
  line: number;
  content: string;
  similarity: number;
};

export type PolicySearchResult = {
  passages: PolicyPassageResult[];
  abstained: boolean;
  message?: string;
  threshold: number;
};

export type ProductSearchResult = {
  productId: string;
  name: string;
  description: string | null;
  currentPrice: string | number;
  similarity: number;
};

// Thresholds tuned on the retrieval question set (evals/retrieval.json). The
// real model abstains below 0.55: the two off-topic questions score 0.49 and
// 0.51, while every answerable question's nearest passage scores 0.665 or more.
// The test embedder is sparse, so it uses 0.3.
// The abstain text is a plain fact for the model to report. The rule about
// what to answer lives in the server instructions: text in a tool result is
// data, and clients may treat commands there as untrusted.
const abstainMessage =
  "The sales policies do not cover this question. No passage is close enough to cite. " +
  "This server holds no other source, so it has no answer to give.";

export function abstainThreshold(model: string): number {
  return model === "test-lexicon-v1" ? 0.3 : 0.55;
}

export async function searchSalesPolicy(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  orgId: string,
  questionVector: number[],
  model: string,
): Promise<PolicySearchResult> {
  const threshold = abstainThreshold(model);

  // If passages were embedded with a different model, do not compare numbers.
  const modelRows = await client.query(
    "SELECT DISTINCT embedding_model FROM policy_passages WHERE org_id = $1",
    [orgId],
  );
  const storedModel = (modelRows.rows[0]?.embedding_model as string | undefined) ?? null;
  if (storedModel && storedModel !== model) {
    return {
      passages: [],
      abstained: true,
      message: `The policies were embedded with ${storedModel}, not ${model}. Tell the builder to run npm run embed.`,
      threshold,
    };
  }

  const res = await client.query(
    `SELECT p.document_id, d.title, d.file, p.line, p.content,
            1 - (p.embedding <=> $2::vector) AS similarity
       FROM policy_passages p
       JOIN policy_documents d
         ON d.org_id = p.org_id AND d.document_id = p.document_id
      WHERE p.org_id = $1 AND p.embedding_model = $3
      ORDER BY p.embedding <=> $2::vector
      LIMIT 3`,
    [orgId, JSON.stringify(questionVector), model],
  );

  const passages: PolicyPassageResult[] = res.rows.map((r) => ({
    documentId: String(r.document_id),
    title: String(r.title),
    file: (r.file as string | null) ?? null,
    line: Number(r.line),
    content: String(r.content),
    similarity: Number(r.similarity),
  }));

  if (passages.length === 0 || passages[0].similarity < threshold) {
    return {
      passages: [],
      abstained: true,
      message: abstainMessage,
      threshold,
    };
  }

  return { passages, abstained: false, threshold };
}

function keywordPatterns(query: string): string[] {
  return query
    .split(/[^A-Za-z0-9_-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3)
    .map((t) => `%${t}%`);
}

/**
 * Hybrid product search: products whose code or name contains a word from the
 * query come first, then the rest by meaning. On the product-code question set,
 * meaning alone put prod-rice second for "prod-rice"; the exact word match puts
 * it first, and meaning still handles descriptive questions.
 */
export async function findProducts(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
  orgId: string,
  queryText: string,
  queryVector: number[] | null,
  limit = 5,
): Promise<ProductSearchResult[]> {
  const vector = queryVector && queryVector.length === 1024 ? queryVector : new Array<number>(1024).fill(0);
  const patterns = keywordPatterns(queryText);
  const keywordArgs = patterns.length > 0 ? patterns : ["%\u0000nomatch\u0000%"];
  const res = await client.query(
    `SELECT product_id, name, description, current_price,
            COALESCE(1 - (description_embedding <=> $2::vector), 0) AS similarity,
            (product_id ILIKE ANY($3::text[]) OR name ILIKE ANY($3::text[])) AS keyword_match
       FROM products
      WHERE org_id = $1
      ORDER BY keyword_match DESC, description_embedding <=> $2::vector NULLS LAST
      LIMIT $4`,
    [orgId, JSON.stringify(vector), keywordArgs, limit],
  );
  return res.rows.map((r) => ({
    productId: String(r.product_id),
    name: String(r.name),
    description: (r.description as string | null) ?? null,
    currentPrice: r.current_price as string | number,
    similarity: Number(r.similarity),
  }));
}

// Re-export helpers used by the server.
// Split a document into one passage per numbered rule ("1. text").
export function parsePassages(text: string): { line: number; content: string }[] {
  const lines = text.split(/\r?\n/);
  const passages: { line: number; content: string }[] = [];
  lines.forEach((lineText, idx) => {
    const m = lineText.trim().match(/^(\d+)\.\s+(.+)$/);
    if (m) passages.push({ line: idx + 1, content: m[2].trim() });
  });
  return passages;
}

export const MAX_DOCUMENT_CHARS = 50_000;
export const MAX_PASSAGES = 200;

export async function sha256Hex(text: string): Promise<Buffer> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Buffer.from(new Uint8Array(buf));
}

// Cosine similarity between two vectors, matching pgvector's `<=>` distance
// (distance = 1 - similarity). Used by the eval so the in-memory and database
// paths score the same way.
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let aLen = 0;
  let bLen = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aLen += a[i] * a[i];
    bLen += b[i] * b[i];
  }
  if (aLen === 0 || bLen === 0) return 0;
  return dot / (Math.sqrt(aLen) * Math.sqrt(bLen));
}

export type RankablePassage = {
  documentId: string;
  title: string;
  file: string | null;
  line: number;
  content: string;
  embedding: number[];
};

/**
 * Rank one company's passages against a question vector. Returns the top three
 * with similarity, or an abstention when even the nearest one is below the
 * threshold. Pure, so the eval can score without a database.
 */
export function rankPassages(
  passages: RankablePassage[],
  questionVector: number[],
  model: string,
): PolicySearchResult {
  const threshold = abstainThreshold(model);
  const scored = passages
    .map((p) => ({ passage: p, similarity: cosineSimilarity(p.embedding, questionVector) }))
    .sort((x, y) => y.similarity - x.similarity)
    .slice(0, 3);
  if (scored.length === 0 || scored[0].similarity < threshold) {
    return {
      passages: [],
      abstained: true,
      message: abstainMessage,
      threshold,
    };
  }
  const result: PolicyPassageResult[] = scored.map(({ passage, similarity }) => ({
    documentId: passage.documentId,
    title: passage.title,
    file: passage.file,
    line: passage.line,
    content: passage.content,
    similarity,
  }));
  return { passages: result, abstained: false, threshold };
}

export { embed, embeddingModelName, EMBEDDING_DIMENSIONS } from "./embed";