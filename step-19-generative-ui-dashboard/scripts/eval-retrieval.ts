// Retrieval eval: ask each question, search the company's policies, and score
// whether the expected passage is in the top three (or the tool abstained).
//
// Run with the real model:  npm run eval:retrieval
// Run with the test embedder: AP_EMBEDDINGS=test npm run eval:retrieval
// Enforce the checked-in baseline:  npm run eval:retrieval -- --check
//
// The real run needs DATABASE_URL (and ENTERPRISE_DATABASE_URL for the
// enterprise company) plus CLOUDFLARE_ACCOUNT_ID and WORKERS_AI_API_TOKEN.

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabaseClient, withTenantTransaction } from "../src/database";
import { EMBEDDING_MODEL, TEST_EMBEDDING_MODEL, testEmbed } from "../src/embed";
import { abstainThreshold, searchSalesPolicy } from "../src/retrieval";
import { scoreQuestion, summarize, belowBaseline, type EvalSet, type ScoredQuestion } from "../src/retrieval-eval";
import { readSetting, restEmbed } from "./ai-rest";

const check = process.argv.includes("--check");

async function main(): Promise<void> {
  const raw = await readFile(resolve(process.cwd(), "evals", "retrieval.json"), "utf8");
  const set = JSON.parse(raw) as EvalSet;

  const useTest =
    (process.env.AP_EMBEDDINGS ?? process.env.EMBEDDINGS) === "test" || process.env.AP_EMBEDDINGS === "test";
  const model = useTest ? TEST_EMBEDDING_MODEL : EMBEDDING_MODEL;

  const shared = await readSetting("DATABASE_URL");
  if (!shared) throw new Error("Set DATABASE_URL (the shared company's connection string).");
  const enterprise = (await readSetting("ENTERPRISE_DATABASE_URL")) ?? shared;

  const companies = [...new Set(set.questions.map((q) => q.company))];
  const scored: ScoredQuestion[] = [];

  for (const company of companies) {
    const connectionString = company === "org-b" ? enterprise : shared;
    const questions = set.questions.filter((q) => q.company === company);
    const vectors = useTest
      ? questions.map((q) => testEmbed(q.question))
      : await restEmbed(questions.map((q) => q.question));

    const client = createDatabaseClient(connectionString);
    await client.connect();
    try {
      for (let i = 0; i < questions.length; i++) {
        const result = await withTenantTransaction(client, { orgId: company }, () =>
          searchSalesPolicy(client, company, vectors[i], model),
        );
        const one = scoreQuestion(questions[i], result);
        scored.push(one);
        const top = one.top.map((t) => `${t.documentId}:${t.line} (${t.similarity.toFixed(3)})`).join(", ") || "none";
        const expected = one.expected === "abstain" ? "abstain" : `${one.expected.document}:${one.expected.line}`;
        console.log(`${one.passed ? "PASS" : "FAIL"}  ${one.id}  expected ${expected}  top ${top}`);
      }
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  const summary = summarize(scored);
  console.log("");
  console.log(`model: ${model}  threshold: ${abstainThreshold(model)}`);
  console.log(`found in top three: ${summary.foundTop3}/${summary.answerable}`);
  console.log(`correct abstentions: ${summary.correctAbstentions}/${summary.abstainQuestions}`);

  if (check && set.baseline) {
    if (belowBaseline(summary, set.baseline)) {
      console.error(
        `Below baseline: found ${summary.foundTop3} (baseline ${set.baseline.foundTop3}), ` +
          `abstentions ${summary.correctAbstentions} (baseline ${set.baseline.correctAbstentions}).`,
      );
      process.exitCode = 1;
    }
  }
}

main().catch((error: unknown) => {
  console.error("Eval failed", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});