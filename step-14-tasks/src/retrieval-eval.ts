// Scoring for the retrieval question set. The CLI scores against the database
// with the real model; the CI test scores the same questions with the test
// embedder and the same threshold, so both report the same two numbers:
// how many answerable questions were found in the top three, and how many
// off-topic questions correctly abstained.

import type { PolicySearchResult } from "./retrieval";

export type EvalExpected = { document: string; line: number } | "abstain";

export type EvalQuestion = {
  id: string;
  company: string;
  question: string;
  expected: EvalExpected;
};

export type EvalSet = {
  baseline?: { foundTop3: number; correctAbstentions: number };
  questions: EvalQuestion[];
};

export type ScoredQuestion = {
  id: string;
  company: string;
  question: string;
  expected: EvalExpected;
  abstained: boolean;
  top: { documentId: string; line: number; similarity: number }[];
  passed: boolean;
};

export type EvalSummary = {
  answerable: number;
  foundTop3: number;
  abstainQuestions: number;
  correctAbstentions: number;
  allPassed: boolean;
};

export function scoreQuestion(question: EvalQuestion, result: PolicySearchResult): ScoredQuestion {
  const top = result.passages.map((p) => ({ documentId: p.documentId, line: p.line, similarity: p.similarity }));
  const expected = question.expected;
  const passed =
    expected === "abstain"
      ? result.abstained
      : result.passages.some((p) => p.documentId === expected.document && p.line === expected.line);
  return {
    id: question.id,
    company: question.company,
    question: question.question,
    expected: question.expected,
    abstained: result.abstained,
    top,
    passed,
  };
}

export function summarize(scored: ScoredQuestion[]): EvalSummary {
  const answerable = scored.filter((s) => s.expected !== "abstain");
  const abstainQuestions = scored.filter((s) => s.expected === "abstain");
  return {
    answerable: answerable.length,
    foundTop3: answerable.filter((s) => s.passed).length,
    abstainQuestions: abstainQuestions.length,
    correctAbstentions: abstainQuestions.filter((s) => s.passed).length,
    allPassed: scored.every((s) => s.passed),
  };
}

/** Fail CI when either number falls below the checked-in baseline. */
export function belowBaseline(
  summary: EvalSummary,
  baseline: { foundTop3: number; correctAbstentions: number },
): boolean {
  return summary.foundTop3 < baseline.foundTop3 || summary.correctAbstentions < baseline.correctAbstentions;
}