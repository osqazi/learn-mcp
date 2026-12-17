// Measure what the database does for a policy search.
//
//   1. EXPLAIN (ANALYZE) the real query from src/retrieval.ts on policy_passages.
//   2. Show table, index and per-row storage.
//   3. Grow a synthetic table (same column type and index) and record when the
//      planner switches from a sequential scan to the HNSW index.
//
// Run: npm run explain:search

import { createDatabaseClient } from "../src/database";
import { requireLocalSetting } from "./database-url";

const SIZES = [100, 1_000, 5_000, 20_000];

type Plan = { node: string; rows: number; ms: number; text: string };

function planNode(text: string): Plan {
  // EXPLAIN text: "Limit  (cost=... rows=3 width=...) (actual time=... rows=3 loops=1)"
  // then the child line carries the scan name.
  const lines = text.split(/\r?\n/).filter(Boolean);
  const scan = lines.find((l) => /(Seq Scan|Index Scan|Index Only Scan|Bitmap Heap Scan)/.test(l)) ?? lines[1] ?? "";
  const node = /Index Only Scan/.test(scan) ? "Index Only Scan" : /Index Scan/.test(scan) ? "Index Scan"
    : /Bitmap Heap Scan/.test(scan) ? "Bitmap Heap Scan" : /Seq Scan/.test(scan) ? "Seq Scan" : "other";
  const actual = /actual time=[\d.]+\.\.([\d.]+) rows=(\d+)/.exec(lines[0] ?? "");
  return { node, rows: actual ? Number(actual[2]) : 0, ms: actual ? Number(actual[1]) : 0, text };
}

// Run twice: the first run warms the cache, the second is the fair timing.
async function explainOnce(client: import("pg").Client, label: string, sql: string, params: unknown[], showPlan = false): Promise<Plan> {
  await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, params);
  const res = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, params);
  const text = res.rows.map((r) => String(r["QUERY PLAN"])).join("\n");
  const plan = planNode(text);
  console.log(`  ${label}: ${plan.node}, ${plan.rows} rows, ${plan.ms.toFixed(2)} ms`);
  if (showPlan) console.log(text.split("\n").map((l) => `    ${l}`).join("\n"));
  return plan;
}

async function main(): Promise<void> {
  const connectionString = await requireLocalSetting("DATABASE_URL");
  const client = createDatabaseClient(connectionString);
  await client.connect();

  try {
    const version = await client.query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
    console.log(`pgvector version: ${version.rows[0]?.extversion ?? "not installed"}`);

    const counts = await client.query(
      "SELECT count(*)::int AS n, count(DISTINCT org_id)::int AS orgs FROM policy_passages",
    );
    console.log(`policy_passages: ${counts.rows[0].n} rows, ${counts.rows[0].orgs} companies`);

    // Storage: table heap (vectors + text), index, and per-row average.
    const sizes = await client.query(`
      SELECT pg_size_pretty(pg_total_relation_size('policy_passages')) AS total,
             pg_size_pretty(pg_relation_size('policy_passages')) AS heap,
             pg_size_pretty(pg_indexes_size('policy_passages')) AS indexes,
             pg_size_pretty(pg_indexes_size('policy_passages')::bigint / GREATEST(count(*) OVER (), 1)) AS index_per_row,
             pg_size_pretty(pg_relation_size('policy_passages')::bigint / GREATEST(count(*) OVER (), 1)) AS heap_per_row
        FROM policy_passages`);
    console.log("storage:", JSON.stringify(sizes.rows[0]));

    const idx = await client.query(
      "SELECT indexname, pg_size_pretty(pg_relation_size(indexname::regclass)) AS size FROM pg_indexes WHERE tablename = 'policy_passages'",
    );
    for (const row of idx.rows) console.log(`index ${row.indexname}: ${row.size}`);

    // A real question vector: use a stored passage embedding so the type and
    // magnitude match what the Worker sends.
    const sample = await client.query("SELECT embedding::text AS e FROM policy_passages LIMIT 1");
    if (!sample.rows[0]) throw new Error("No passages in the database. Run npm run embed first.");
    const questionVector = sample.rows[0].e as string;
    const orgId = (await client.query("SELECT org_id FROM policy_passages LIMIT 1")).rows[0].org_id as string;

    const searchSql = `SELECT p.document_id, d.title, d.file, p.line, p.content,
             1 - (p.embedding <=> $2::vector) AS similarity
        FROM policy_passages p
        JOIN policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id
       WHERE p.org_id = $1 AND p.embedding_model = $3
       ORDER BY p.embedding <=> $2::vector
       LIMIT 3`;

    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    console.log(`\nReal query, company ${orgId}:`);
    await explainOnce(client, "default planner", searchSql, [orgId, questionVector, "@cf/baai/bge-m3"], true);
    await client.query("SET LOCAL enable_seqscan = off");
    await explainOnce(client, "index forced", searchSql, [orgId, questionVector, "@cf/baai/bge-m3"], true);
    await client.query("ROLLBACK");

    // Synthetic growth test. Same vector type and same HNSW index, enough rows
    // to see the planner's choice change. This is a scale model, not real data.
    console.log("\nGrowth test (synthetic vectors, same type and index):");
    await client.query("BEGIN");
    await client.query(`
      CREATE TEMP TABLE bench_passages (
        org_id text NOT NULL,
        embedding vector(1024) NOT NULL
      ) ON COMMIT DROP`);
    let inserted = 0;
    for (const size of SIZES) {
      const start = Date.now();
      await client.query(
        `INSERT INTO bench_passages (org_id, embedding)
         SELECT 'org_demo', ARRAY(SELECT random() FROM generate_series(1, 1024))::vector
           FROM generate_series(1, $1)`,
        [size - inserted],
      );
      inserted = size;
      const insertMs = Date.now() - start;

      const indexStart = Date.now();
      await client.query("CREATE INDEX ON bench_passages USING hnsw (embedding vector_cosine_ops)");
      const indexMs = Date.now() - indexStart;
      await client.query("ANALYZE bench_passages");

      const sizeRow = await client.query(
        "SELECT pg_size_pretty(pg_total_relation_size('bench_passages')) AS total",
      );
      console.log(`\n${size} rows (${sizeRow.rows[0].total} with index; inserted in ${insertMs} ms, indexed in ${indexMs} ms):`);
      const q = "SELECT org_id FROM bench_passages WHERE org_id = $1 ORDER BY embedding <=> $2::vector LIMIT 3";
      await explainOnce(client, "default planner", q, ["org_demo", questionVector]);
      await client.query("SET LOCAL enable_seqscan = off");
      await explainOnce(client, "index forced", q, ["org_demo", questionVector]);
      await client.query("SET LOCAL enable_seqscan = on");
    }
    await client.query("ROLLBACK");
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error("EXPLAIN failed", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
