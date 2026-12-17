import { readFile, readdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, basename, extname } from "node:path";
import { createDatabaseClient, withTenantTransaction } from "../src/database";
import { EMBEDDING_MODEL, TEST_EMBEDDING_MODEL, testEmbed, useTestEmbedder } from "../src/embed";
import { readSetting, restEmbed } from "./ai-rest";

interface Args {
  company?: string;
  dir?: string;
  db?: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--company") out.company = argv[++i];
    else if (a === "--dir") out.dir = argv[++i];
    else if (a === "--db") out.db = argv[++i];
  }
  return out;
}

async function embedTexts(texts: string[]): Promise<{ model: string; vectors: number[][] }> {
  if (useTestEmbedder()) {
    return { model: TEST_EMBEDDING_MODEL, vectors: texts.map(testEmbed) };
  }
  return { model: EMBEDDING_MODEL, vectors: await restEmbed(texts) };
}

// Split a markdown policy into one passage per numbered rule.
// A rule is a line starting with a number followed by a period: "1. text".
function splitIntoPassages(filePath: string, raw: string): { documentId: string; title: string; passages: { line: number; content: string }[] } {
  const documentId = basename(filePath, extname(filePath));
  const title = documentId.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const lines = raw.split(/\r?\n/);
  const passages: { line: number; content: string }[] = [];
  lines.forEach((lineText, idx) => {
    const m = lineText.trim().match(/^(\d+)\.\s+(.+)$/);
    if (m) {
      passages.push({ line: idx + 1, content: m[2].trim() });
    }
  });
  if (passages.length === 0) {
    throw new Error(`No numbered rules found in ${filePath}`);
  }
  return { documentId, title, passages };
}

function sha256Hex(text: string): Buffer {
  return createHash("sha256").update(text, "utf8").digest();
}

async function loadCompany(companyId: string, dir: string, connectionString: string): Promise<void> {
  const files = (await readdir(dir)).filter((f) => extname(f) === ".md").sort();
  const client = createDatabaseClient(connectionString);
  await client.connect();
  try {
    for (const file of files) {
      const fullPath = resolve(dir, file);
      const raw = await readFile(fullPath, "utf8");
      const { documentId, title, passages } = splitIntoPassages(fullPath, raw);
      const texts = passages.map((p) => p.content);
      const { model, vectors } = await embedTexts(texts);

      await withTenantTransaction(client, { orgId: companyId }, async () => {
        // Replace previous version of this document.
        await client.query("DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2", [companyId, documentId]);
        await client.query("DELETE FROM policy_documents WHERE org_id = $1 AND document_id = $2", [companyId, documentId]);
        await client.query(
          "INSERT INTO policy_documents (org_id, document_id, title, file) VALUES ($1, $2, $3, $4)",
          [companyId, documentId, title, file],
        );
        for (let i = 0; i < passages.length; i++) {
          const p = passages[i];
          await client.query(
            `INSERT INTO policy_passages
               (org_id, document_id, line, content, embedding_model, embedding, content_sha256, embedded_sha256)
             VALUES ($1, $2, $3, $4, $5, $6::vector, $7, $8)`,
            [
              companyId,
              documentId,
              p.line,
              p.content,
              model,
              JSON.stringify(vectors[i]),
              sha256Hex(p.content),
              sha256Hex(p.content),
            ],
          );
        }
      });
      console.log(`[${companyId}] loaded ${documentId} (${passages.length} passages, model ${model})`);
    }

    // Embed product descriptions for this company, so find_products works.
    const prodRes = await client.query(
      "SELECT product_id, description FROM products WHERE org_id = $1 AND description IS NOT NULL",
      [companyId],
    );
    const prodRows = prodRes.rows as { product_id: string; description: string }[];
    if (prodRows.length > 0) {
      const prodTexts = prodRows.map((r) => r.description);
      const { model: prodModel, vectors: prodVecs } = await embedTexts(prodTexts);
      await withTenantTransaction(client, { orgId: companyId }, async () => {
        for (let i = 0; i < prodRows.length; i++) {
          await client.query(
            "UPDATE products SET description_embedding = $1::vector WHERE org_id = $2 AND product_id = $3",
            [JSON.stringify(prodVecs[i]), companyId, prodRows[i].product_id],
          );
        }
      });
      console.log(`[${companyId}] embedded ${prodRows.length} product descriptions (model ${prodModel})`);
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const targets: { company: string; dir: string; db: string }[] = [];

  if (args.company) {
    const dir = args.dir ?? resolve(process.cwd(), "policies", args.company);
    const db = args.db ?? (await requireSetting("DATABASE_URL"));
    targets.push({ company: args.company, dir, db });
  } else {
    const sharedDb = process.env.DATABASE_URL ?? (await readSetting("DATABASE_URL"));
    if (sharedDb) targets.push({ company: "org_demo", dir: resolve(process.cwd(), "policies", "org_demo"), db: sharedDb });
    const entDb = process.env.ENTERPRISE_DATABASE_URL ?? (await readSetting("ENTERPRISE_DATABASE_URL"));
    if (entDb) targets.push({ company: "org-b", dir: resolve(process.cwd(), "policies", "org-b"), db: entDb });
  }

  if (targets.length === 0) {
    console.error("No targets. Set DATABASE_URL (and optionally ENTERPRISE_DATABASE_URL), or pass --company/--db.");
    process.exitCode = 1;
    return;
  }

  for (const t of targets) {
    const info = await stat(t.dir).catch(() => null);
    if (!info?.isDirectory()) {
      console.error(`Policy directory not found: ${t.dir}`);
      process.exitCode = 1;
      continue;
    }
    await loadCompany(t.company, t.dir, t.db);
  }
}

async function requireSetting(name: string): Promise<string> {
  const v = await readSetting(name);
  if (!v) throw new Error(`Set ${name} in the environment or .dev.vars.`);
  return v;
}

main().catch((error: unknown) => {
  console.error("Embed failed", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});