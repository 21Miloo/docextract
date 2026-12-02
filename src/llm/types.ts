import type { z } from "zod";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type MediaType =
  | "application/pdf"
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp";

export interface FileInput {
  name: string;
  mediaType: MediaType;
  bytes: Uint8Array;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface StructuredRequest<S extends z.ZodType> {
  model: string;
  effort: Effort;
  system: string;
  instruction: string;
  file: FileInput;
  schema: S;
  maxTokens: number;
  /** Ask the API to retry on a fallback model if this one declines. */
  fallbacks?: boolean;
}

export interface StructuredResult<T> {
  data: T;
  usage: Usage;
  /** Model that actually produced the answer (differs from the request on a fallback). */
  model: string;
}

/**
 * The only thing the pipeline knows about the model provider.
 * `AnthropicClient` talks to the Claude API; tests use a fake.
 */
export interface LlmClient {
  extractStructured<S extends z.ZodType>(
    request: StructuredRequest<S>,
  ): Promise<StructuredResult<z.infer<S>>>;
}

export class ExtractionError extends Error {
  constructor(
    message: string,
    readonly reason: "refusal" | "max_tokens" | "unparseable",
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

export const EMPTY_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}
