import type { z } from "zod";
import type { LlmClient, StructuredRequest, StructuredResult } from "../src/llm/types.js";

type Responder = (request: StructuredRequest<z.ZodType>) => unknown;

/**
 * In-memory stand-in for the Claude API. Each call is answered by a
 * function, validated against the request's schema (like structured outputs
 * would be) and recorded so tests can assert what was sent.
 */
export class FakeLlm implements LlmClient {
  readonly requests: StructuredRequest<z.ZodType>[] = [];

  constructor(private readonly respond: Responder) {}

  async extractStructured<S extends z.ZodType>(request: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    this.requests.push(request);
    const data = request.schema.parse(this.respond(request)) as z.infer<S>;
    return {
      data,
      model: request.model,
      usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    };
  }
}
