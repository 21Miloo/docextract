import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/eval/markdown.js";
import { buildReport, scoreSample } from "../src/eval/runEval.js";
import type { DocumentResult, PipelineSettings } from "../src/pipeline/pipeline.js";

const settings: PipelineSettings = {
  classifier: { model: "claude-haiku-5-5", effort: "low", pages: 2, maxTokens: 2048 },
  extractor: { model: "claude-opus-5-5", effort: "medium", maxTokens: 16000, fallbacks: true },
};

function result(fields: Partial<DocumentResult>): DocumentResult {
  return {
    file: "x.pdf",
    status: "completed",
    warnings: [],
    calls: [
      {
        step: "extract",
        model: "claude-opus-5-5",
        cached: false,
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0.008,
      },
    ],
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
    costUsd: 0.008,
    durationMs: 1200,
    ...fields,
  };
}

describe("eval report", () => {
  const outcomes = [
    scoreSample(
      { file: "a.pdf", expected: { documentType: "receipt", data: { total: 10, date: "2026-01-01" } } },
      result({ documentType: "receipt", data: { total: 10, date: "2026-01-02" } }),
    ),
    scoreSample(
      { file: "b.pdf", expected: { documentType: "invoice", data: { total: 5 } } },
      // Misclassified: its fields count as missing.
      result({ documentType: "receipt", data: { total: 5 } }),
    ),
    scoreSample(
      { file: "c.pdf", expected: { documentType: "unknown", data: null } },
      result({ status: "unrecognized", documentType: "unknown" }),
    ),
  ];
  const report = buildReport(outcomes, settings);

  it("aggregates accuracy, cost and the worst fields", () => {
    expect(report.classificationAccuracy).toBeCloseTo(2 / 3);
    expect(report.fieldAccuracy).toBeCloseTo(1 / 3); // receipt: 1/2, invoice: 0/1
    expect(report.totals.costUsd).toBeCloseTo(0.024);
    expect(report.worstFields.map((f) => `${f.documentType}:${f.field}`)).toEqual(["invoice:total", "receipt:date"]);
  });

  it("renders a Markdown summary that points at the documents to review", () => {
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("| Classification accuracy | 66.7% |");
    expect(markdown).toContain("### a.pdf");
    expect(markdown).toContain('`date`: expected `"2026-01-01"`, got `"2026-01-02"`');
    expect(markdown).not.toContain("### c.pdf");
  });
});
