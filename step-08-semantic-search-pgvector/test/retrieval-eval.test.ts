import { describe, expect, it } from "vitest";
import { TEST_EMBEDDING_MODEL, testEmbed } from "../src/embed";
import { parsePassages, rankPassages, type RankablePassage } from "../src/retrieval";
import { belowBaseline, scoreQuestion, summarize, type EvalSet, type EvalQuestion } from "../src/retrieval-eval";
import retrievalJson from "../evals/retrieval.json?raw";
import demoDiscounts from "../policies/org_demo/discounts.md?raw";
import demoReturns from "../policies/org_demo/returns.md?raw";
import demoCredit from "../policies/org_demo/credit-terms.md?raw";
import enterpriseDiscounts from "../policies/org-b/discounts.md?raw";
import enterpriseReturns from "../policies/org-b/returns.md?raw";
import enterpriseCredit from "../policies/org-b/credit-terms.md?raw";

const evalSet = JSON.parse(retrievalJson) as EvalSet;

// Build one company's searchable passages straight from the policy files, with
// the deterministic test embedder, so this check needs no database or network.
function passagesFor(files: { documentId: string; text: string }[]): RankablePassage[] {
  return files.flatMap(({ documentId, text }) =>
    parsePassages(text).map((p) => ({
      documentId,
      title: documentId,
      file: `${documentId}.md`,
      line: p.line,
      content: p.content,
      embedding: testEmbed(p.content),
    })),
  );
}

const byCompany: Record<string, RankablePassage[]> = {
  org_demo: passagesFor([
    { documentId: "discounts", text: demoDiscounts },
    { documentId: "returns", text: demoReturns },
    { documentId: "credit-terms", text: demoCredit },
  ]),
  "org-b": passagesFor([
    { documentId: "discounts", text: enterpriseDiscounts },
    { documentId: "returns", text: enterpriseReturns },
    { documentId: "credit-terms", text: enterpriseCredit },
  ]),
};

describe("retrieval eval (test embedder)", () => {
  it("keeps found-in-top-three and correct abstentions at or above the baseline", () => {
    const scored = evalSet.questions.map((question: EvalQuestion) => {
      const passages = byCompany[question.company];
      expect(passages, `no passages for ${question.company}`).toBeDefined();
      const result = rankPassages(passages, testEmbed(question.question), TEST_EMBEDDING_MODEL);
      return scoreQuestion(question, result);
    });
    const summary = summarize(scored);
    const baseline = evalSet.baseline ?? { foundTop3: 0, correctAbstentions: 0 };
    // Report the numbers in the failure message so a drop is easy to read.
    expect(
      belowBaseline(summary, baseline),
      `found ${summary.foundTop3}/${summary.answerable} (baseline ${baseline.foundTop3}); ` +
        `abstained ${summary.correctAbstentions}/${summary.abstainQuestions} (baseline ${baseline.correctAbstentions})`,
    ).toBe(false);
  });

  it("returns only passages from the asking company's own set", () => {
    for (const question of evalSet.questions) {
      const own = byCompany[question.company];
      const result = rankPassages(own, testEmbed(question.question), TEST_EMBEDDING_MODEL);
      const ownKeys = new Set(own.map((p) => `${p.documentId}:${p.line}`));
      for (const p of result.passages) {
        expect(ownKeys.has(`${p.documentId}:${p.line}`), `${question.id} returned a foreign passage`).toBe(true);
      }
    }
  });
});