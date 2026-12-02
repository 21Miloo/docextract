import type { Effort } from "./llm/types.js";
import type { PipelineSettings } from "./pipeline/pipeline.js";

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

function effort(name: string, fallback: Effort): Effort {
  const value = process.env[name] ?? fallback;
  if (!EFFORTS.includes(value as Effort)) {
    throw new Error(`${name} must be one of ${EFFORTS.join(", ")}, got "${value}"`);
  }
  return value as Effort;
}

function integer(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

export interface AppConfig {
  settings: PipelineSettings;
  concurrency: number;
  cacheDir: string;
}

export function loadConfig(): AppConfig {
  return {
    settings: {
      classifier: {
        model: process.env.CLASSIFIER_MODEL || "claude-haiku-5-5",
        effort: effort("CLASSIFIER_EFFORT", "low"),
        pages: integer("CLASSIFIER_PAGES", 2),
        // Thinking tokens count against max_tokens, so even a one-label answer needs headroom.
        maxTokens: 2048,
      },
      extractor: {
        model: process.env.EXTRACTOR_MODEL || "claude-opus-5-5",
        effort: effort("EXTRACTOR_EFFORT", "medium"),
        maxTokens: 16000,
        fallbacks: process.env.EXTRACTOR_FALLBACKS !== "false",
      },
    },
    concurrency: Math.max(1, integer("CONCURRENCY", 4)),
    cacheDir: process.env.CACHE_DIR || ".cache",
  };
}
