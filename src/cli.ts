import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { FileCache, NoCache } from "./cache/cache.js";
import { loadConfig } from "./config.js";
import { createRegistry } from "./core/registry.js";
import { documentTypes } from "./documents/index.js";
import { renderMarkdown } from "./eval/markdown.js";
import { runEval } from "./eval/runEval.js";
import { AnthropicClient } from "./llm/anthropic.js";
import { mapWithConcurrency } from "./pipeline/concurrency.js";
import { listInputFiles, readInputFile } from "./pipeline/files.js";
import { processDocument, type DocumentResult, type PipelineDeps } from "./pipeline/pipeline.js";

const USAGE = `Usage:
  npm run extract -- <file-or-folder> [--out results.json] [--no-cache]
  npm run eval -- [samples-folder] [--no-cache]

Default samples folder: samples/synthetic (create it with "npm run samples").`;

function describe(result: DocumentResult): string {
  const cost = result.costUsd === null ? "cost n/a" : `$${result.costUsd.toFixed(4)}`;
  const cached = result.calls.every((c) => c.cached) && result.calls.length > 0 ? ", cached" : "";
  const head = `${result.file}: ${result.status}${result.documentType ? ` (${result.documentType})` : ""}`;
  const tail = `${result.durationMs} ms, ${cost}${cached}`;
  const extra = [
    ...(result.error ? [`  error: ${result.error}`] : []),
    ...result.warnings.map((w) => `  warning: ${w}`),
  ];
  return [`${head} - ${tail}`, ...extra].join("\n");
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      "no-cache": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const [command, target] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }

  const config = loadConfig();
  const deps: PipelineDeps = {
    llm: new AnthropicClient(),
    registry: createRegistry(documentTypes),
    cache: values["no-cache"] ? new NoCache() : new FileCache(config.cacheDir),
    settings: config.settings,
  };

  if (command === "extract") {
    if (!target) throw new Error(`Missing <file-or-folder>.\n\n${USAGE}`);
    const files = listInputFiles(target);
    console.log(`Processing ${files.length} file(s), concurrency ${config.concurrency}\n`);
    const results = await mapWithConcurrency(files, config.concurrency, async (file) => {
      const result = await processDocument(readInputFile(file), deps);
      console.log(describe(result));
      return result;
    });

    const outPath = values.out ?? path.join("output", "results.json");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(`\nResults written to ${outPath}`);
    if (results.some((r) => r.status === "failed")) process.exitCode = 1;
    return;
  }

  if (command === "eval") {
    const samplesDir = target ?? path.join("samples", "synthetic");
    const report = await runEval(samplesDir, deps, config.concurrency);
    const markdown = renderMarkdown(report);

    const stamp = report.createdAt.replace(/[:.]/g, "-");
    fs.mkdirSync("reports", { recursive: true });
    fs.writeFileSync(path.join("reports", `eval-${stamp}.json`), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join("reports", `eval-${stamp}.md`), markdown);
    fs.writeFileSync(path.join("reports", "latest.md"), markdown);

    console.log(markdown);
    console.log(`Report written to reports/eval-${stamp}.md`);
    return;
  }

  throw new Error(`Unknown command "${command}".\n\n${USAGE}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
