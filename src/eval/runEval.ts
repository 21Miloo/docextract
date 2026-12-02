import fs from "node:fs";
import path from "node:path";
import { mapWithConcurrency } from "../pipeline/concurrency.js";
import { isSupportedFile, readInputFile } from "../pipeline/files.js";
import { processDocument, type DocumentResult, type PipelineDeps } from "../pipeline/pipeline.js";
import { compare, genericPath, type Comparison } from "./compare.js";

export interface GroundTruth {
  documentType: string;
  data: Record<string, unknown> | null;
}

export interface Sample {
  file: string;
  expected: GroundTruth;
}

export interface SampleOutcome {
  sample: Sample;
  result: DocumentResult;
  classificationCorrect: boolean;
  comparison: Comparison | null;
}

export interface TypeSummary {
  documentType: string;
  documents: number;
  classificationAccuracy: number;
  fieldAccuracy: number;
  fieldsMatched: number;
  fieldsTotal: number;
}

export interface FieldErrorRate {
  documentType: string;
  field: string;
  errors: number;
  occurrences: number;
}

export interface EvalReport {
  createdAt: string;
  settings: PipelineDeps["settings"];
  documents: number;
  failed: number;
  classificationAccuracy: number;
  fieldAccuracy: number;
  byType: TypeSummary[];
  worstFields: FieldErrorRate[];
  totals: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd: number | null;
    cachedCalls: number;
    liveCalls: number;
  };
  latencyMs: { mean: number; p95: number } | null;
  outcomes: Array<{
    file: string;
    expectedType: string;
    actualType: string | undefined;
    status: DocumentResult["status"];
    fieldAccuracy: number | null;
    warnings: string[];
    error?: string;
    mismatches: Array<{ path: string; expected: unknown; actual: unknown }>;
  }>;
}

/** Finds `<name>.<ext>` files that have a `<name>.expected.json` next to them. */
export function loadSamples(dir: string): Sample[] {
  return fs
    .readdirSync(dir)
    .filter(isSupportedFile)
    .sort()
    .flatMap((name) => {
      const truthPath = path.join(dir, `${path.parse(name).name}.expected.json`);
      if (!fs.existsSync(truthPath)) return [];
      const expected = JSON.parse(fs.readFileSync(truthPath, "utf-8")) as GroundTruth;
      return [{ file: path.join(dir, name), expected }];
    });
}

export function scoreSample(sample: Sample, result: DocumentResult): SampleOutcome {
  const classificationCorrect = result.documentType === sample.expected.documentType;
  // Score fields only when the document should have been extracted. A wrong
  // classification or a failure scores every expected field as missing.
  const comparison =
    sample.expected.data === null
      ? null
      : compare(sample.expected.data, classificationCorrect ? (result.data ?? {}) : {});
  return { sample, result, classificationCorrect, comparison };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

export function buildReport(outcomes: SampleOutcome[], settings: PipelineDeps["settings"]): EvalReport {
  const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);

  const types = [...new Set(outcomes.map((o) => o.sample.expected.documentType))].sort();
  const byType: TypeSummary[] = types.map((documentType) => {
    const group = outcomes.filter((o) => o.sample.expected.documentType === documentType);
    const matched = group.reduce((sum, o) => sum + (o.comparison?.matched ?? 0), 0);
    const total = group.reduce((sum, o) => sum + (o.comparison?.total ?? 0), 0);
    return {
      documentType,
      documents: group.length,
      classificationAccuracy: ratio(group.filter((o) => o.classificationCorrect).length, group.length),
      fieldAccuracy: ratio(matched, total),
      fieldsMatched: matched,
      fieldsTotal: total,
    };
  });

  const fieldStats = new Map<string, FieldErrorRate>();
  for (const outcome of outcomes) {
    for (const field of outcome.comparison?.fields ?? []) {
      const key = `${outcome.sample.expected.documentType}:${genericPath(field.path)}`;
      const stat = fieldStats.get(key) ?? {
        documentType: outcome.sample.expected.documentType,
        field: genericPath(field.path),
        errors: 0,
        occurrences: 0,
      };
      stat.occurrences += 1;
      if (!field.match) stat.errors += 1;
      fieldStats.set(key, stat);
    }
  }
  const worstFields = [...fieldStats.values()]
    .filter((s) => s.errors > 0)
    .sort(
      (a, b) =>
        b.errors / b.occurrences - a.errors / a.occurrences ||
        b.errors - a.errors ||
        `${a.documentType}:${a.field}`.localeCompare(`${b.documentType}:${b.field}`),
    )
    .slice(0, 10);

  const allCalls = outcomes.flatMap((o) => o.result.calls);
  const liveCalls = allCalls.filter((c) => !c.cached);
  const costs = outcomes.map((o) => o.result.costUsd);
  // Latency only means something for documents that actually called the model.
  const liveLatencies = outcomes
    .filter((o) => o.result.calls.some((c) => !c.cached))
    .map((o) => o.result.durationMs);

  const matched = byType.reduce((sum, t) => sum + t.fieldsMatched, 0);
  const total = byType.reduce((sum, t) => sum + t.fieldsTotal, 0);

  return {
    createdAt: new Date().toISOString(),
    settings,
    documents: outcomes.length,
    failed: outcomes.filter((o) => o.result.status === "failed").length,
    classificationAccuracy: ratio(outcomes.filter((o) => o.classificationCorrect).length, outcomes.length),
    fieldAccuracy: ratio(matched, total),
    byType,
    worstFields,
    totals: {
      inputTokens: liveCalls.reduce((s, c) => s + c.usage.inputTokens, 0),
      outputTokens: liveCalls.reduce((s, c) => s + c.usage.outputTokens, 0),
      cacheReadTokens: liveCalls.reduce((s, c) => s + c.usage.cacheReadTokens, 0),
      costUsd: costs.includes(null) ? null : costs.reduce<number>((s, c) => s + (c ?? 0), 0),
      cachedCalls: allCalls.length - liveCalls.length,
      liveCalls: liveCalls.length,
    },
    latencyMs: liveLatencies.length
      ? {
          mean: Math.round(liveLatencies.reduce((s, v) => s + v, 0) / liveLatencies.length),
          p95: percentile(liveLatencies, 95),
        }
      : null,
    outcomes: outcomes.map((o) => ({
      file: path.basename(o.sample.file),
      expectedType: o.sample.expected.documentType,
      actualType: o.result.documentType,
      status: o.result.status,
      fieldAccuracy: o.comparison?.accuracy ?? null,
      warnings: o.result.warnings,
      ...(o.result.error ? { error: o.result.error } : {}),
      mismatches: (o.comparison?.fields ?? [])
        .filter((f) => !f.match)
        .map(({ path: p, expected, actual }) => ({ path: p, expected, actual })),
    })),
  };
}

export async function runEval(samplesDir: string, deps: PipelineDeps, concurrency: number): Promise<EvalReport> {
  const samples = loadSamples(samplesDir);
  if (samples.length === 0) {
    throw new Error(`No samples with *.expected.json found in ${samplesDir}. Run "npm run samples" first.`);
  }
  const outcomes = await mapWithConcurrency(samples, concurrency, async (sample) => {
    const result = await processDocument(readInputFile(sample.file), deps);
    return scoreSample(sample, result);
  });
  return buildReport(outcomes, deps.settings);
}
