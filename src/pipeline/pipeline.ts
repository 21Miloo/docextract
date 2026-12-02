import { z } from "zod";
import { cacheKey, type Cache } from "../cache/cache.js";
import { UNKNOWN_TYPE, type DocumentRegistry } from "../core/registry.js";
import { estimateCost } from "../llm/pricing.js";
import {
  EMPTY_USAGE,
  addUsage,
  type Effort,
  type FileInput,
  type LlmClient,
  type StructuredResult,
  type Usage,
} from "../llm/types.js";
import { firstPages } from "../pdf/firstPages.js";

export interface PipelineSettings {
  classifier: { model: string; effort: Effort; pages: number; maxTokens: number };
  extractor: { model: string; effort: Effort; maxTokens: number; fallbacks: boolean };
}

export interface PipelineDeps {
  llm: LlmClient;
  registry: DocumentRegistry;
  cache: Cache;
  settings: PipelineSettings;
}

export interface CallRecord {
  step: "classify" | "extract";
  model: string;
  cached: boolean;
  usage: Usage;
  costUsd: number | null;
}

export interface DocumentResult {
  file: string;
  status: "completed" | "unrecognized" | "failed";
  documentType?: string;
  data?: Record<string, unknown>;
  /** Business-rule warnings from the document type's `validate`. */
  warnings: string[];
  error?: string;
  calls: CallRecord[];
  usage: Usage;
  /** null when a call used a model missing from the price table. */
  costUsd: number | null;
  durationMs: number;
}

const CLASSIFY_INSTRUCTION = "Classify this document.";
const EXTRACT_INSTRUCTION = "Extract the fields defined by the output schema from this document.";

/** Calls the model, or returns the cached answer for the same input and configuration. */
async function cachedCall<T>(
  deps: PipelineDeps,
  step: CallRecord["step"],
  key: string,
  call: () => Promise<StructuredResult<T>>,
  calls: CallRecord[],
): Promise<T> {
  const hit = deps.cache.get<StructuredResult<T>>(key);
  if (hit) {
    calls.push({ step, model: hit.model, cached: true, usage: EMPTY_USAGE, costUsd: 0 });
    return hit.data;
  }
  const result = await call();
  deps.cache.set(key, result);
  calls.push({
    step,
    model: result.model,
    cached: false,
    usage: result.usage,
    costUsd: estimateCost(result.model, result.usage),
  });
  return result.data;
}

function summarize(calls: CallRecord[]): Pick<DocumentResult, "usage" | "costUsd"> {
  const usage = calls.reduce((sum, call) => addUsage(sum, call.usage), EMPTY_USAGE);
  const costs = calls.map((call) => call.costUsd);
  const costUsd = costs.includes(null)
    ? null
    : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
  return { usage, costUsd };
}

export async function classify(
  file: FileInput,
  deps: PipelineDeps,
  calls: CallRecord[],
): Promise<string> {
  const { classifier } = deps.settings;
  const { classifierSchema, classifierPrompt } = deps.registry;

  const bytes =
    file.mediaType === "application/pdf"
      ? (await firstPages(file.bytes, classifier.pages)).bytes
      : file.bytes;

  const key = cacheKey(
    "classify",
    file.bytes,
    classifier.model,
    classifier.effort,
    classifier.pages,
    classifierPrompt,
  );

  const result = await cachedCall(
    deps,
    "classify",
    key,
    () =>
      deps.llm.extractStructured({
        model: classifier.model,
        effort: classifier.effort,
        system: classifierPrompt,
        instruction: CLASSIFY_INSTRUCTION,
        file: { ...file, bytes },
        schema: classifierSchema,
        maxTokens: classifier.maxTokens,
      }),
    calls,
  );
  return result.document_type;
}

export async function extract(
  file: FileInput,
  typeId: string,
  deps: PipelineDeps,
  calls: CallRecord[],
): Promise<{ data: Record<string, unknown>; warnings: string[] }> {
  const type = deps.registry.get(typeId);
  if (!type) throw new Error(`Unknown document type: ${typeId}`);
  const { extractor } = deps.settings;

  const key = cacheKey(
    "extract",
    file.bytes,
    type.id,
    extractor.model,
    extractor.effort,
    type.prompt,
    z.toJSONSchema(type.schema),
  );

  // The cache stores the raw model output. Normalization runs every time, so
  // fixing a normalizer never requires paying for new model calls.
  const raw = await cachedCall(
    deps,
    "extract",
    key,
    () =>
      deps.llm.extractStructured({
        model: extractor.model,
        effort: extractor.effort,
        system: type.prompt,
        instruction: EXTRACT_INSTRUCTION,
        file,
        schema: type.schema,
        maxTokens: extractor.maxTokens,
        fallbacks: extractor.fallbacks,
      }),
    calls,
  );

  const data = type.normalize ? type.normalize(raw) : raw;
  const warnings = type.validate ? type.validate(data) : [];
  return { data, warnings };
}

/** Classifies and extracts one document. Never throws: failures come back as `status: "failed"`. */
export async function processDocument(file: FileInput, deps: PipelineDeps): Promise<DocumentResult> {
  const startedAt = performance.now();
  const calls: CallRecord[] = [];
  const finish = (fields: Omit<DocumentResult, "file" | "calls" | "usage" | "costUsd" | "durationMs">): DocumentResult => ({
    file: file.name,
    ...fields,
    calls,
    ...summarize(calls),
    durationMs: Math.round(performance.now() - startedAt),
  });

  let documentType: string | undefined;
  try {
    documentType = await classify(file, deps, calls);
    if (documentType === UNKNOWN_TYPE) {
      return finish({ status: "unrecognized", documentType, warnings: [] });
    }
    const { data, warnings } = await extract(file, documentType, deps, calls);
    return finish({ status: "completed", documentType, data, warnings });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return finish({ status: "failed", documentType, warnings: [], error: message });
  }
}
