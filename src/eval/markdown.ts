import type { EvalReport } from "./runEval.js";

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const usd = (value: number | null) => (value === null ? "n/a" : `$${value.toFixed(4)}`);

function show(value: unknown): string {
  if (value === undefined) return "_(missing)_";
  return `\`${JSON.stringify(value)}\``;
}

/** Renders an eval report as Markdown, ready to paste into a README or a PR. */
export function renderMarkdown(report: EvalReport): string {
  const { settings, totals } = report;
  const lines: string[] = [
    `# Eval report`,
    "",
    `- Run: ${report.createdAt}`,
    `- Classifier: \`${settings.classifier.model}\` (effort ${settings.classifier.effort}, first ${settings.classifier.pages || "all"} pages)`,
    `- Extractor: \`${settings.extractor.model}\` (effort ${settings.extractor.effort})`,
    `- Documents: ${report.documents} (${report.failed} failed)`,
    "",
    `| | Value |`,
    `|---|---|`,
    `| Classification accuracy | ${pct(report.classificationAccuracy)} |`,
    `| Field accuracy | ${pct(report.fieldAccuracy)} |`,
    `| Cost (this run) | ${usd(totals.costUsd)} |`,
    `| Cost per document | ${totals.costUsd === null ? "n/a" : usd(totals.costUsd / Math.max(1, report.documents))} |`,
    `| Latency mean / p95 | ${report.latencyMs ? `${report.latencyMs.mean} ms / ${report.latencyMs.p95} ms` : "n/a (all cached)"} |`,
    `| Tokens in / out / cache read | ${totals.inputTokens} / ${totals.outputTokens} / ${totals.cacheReadTokens} |`,
    `| Model calls live / cached | ${totals.liveCalls} / ${totals.cachedCalls} |`,
    "",
    `## By document type`,
    "",
    `| Type | Docs | Classification | Fields |`,
    `|---|---|---|---|`,
    ...report.byType.map(
      (t) =>
        `| ${t.documentType} | ${t.documents} | ${pct(t.classificationAccuracy)} | ${pct(t.fieldAccuracy)} (${t.fieldsMatched}/${t.fieldsTotal}) |`,
    ),
  ];

  if (report.worstFields.length > 0) {
    lines.push(
      "",
      `## Fields with the most errors`,
      "",
      `| Type | Field | Errors |`,
      `|---|---|---|`,
      ...report.worstFields.map((f) => `| ${f.documentType} | \`${f.field}\` | ${f.errors}/${f.occurrences} |`),
    );
  }

  const problems = report.outcomes.filter(
    (o) =>
      o.status === "failed" ||
      o.actualType !== o.expectedType ||
      o.mismatches.length > 0 ||
      o.warnings.length > 0,
  );
  if (problems.length > 0) {
    lines.push("", `## Documents to review`, "");
    for (const o of problems) {
      lines.push(`### ${o.file}`, "");
      lines.push(`- expected \`${o.expectedType}\`, got \`${o.actualType ?? "-"}\` (${o.status})`);
      if (o.error) lines.push(`- error: ${o.error}`);
      for (const w of o.warnings) lines.push(`- warning: ${w}`);
      for (const m of o.mismatches.slice(0, 15)) {
        lines.push(`- \`${m.path}\`: expected ${show(m.expected)}, got ${show(m.actual)}`);
      }
      if (o.mismatches.length > 15) lines.push(`- ...and ${o.mismatches.length - 15} more`);
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}
