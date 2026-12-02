import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import {
  ExtractionError,
  type FileInput,
  type LlmClient,
  type StructuredRequest,
  type StructuredResult,
} from "./types.js";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that accept the server-side `fallbacks` parameter on the Claude API. */
const FALLBACK_MODELS = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
]);

export function supportsServerFallbacks(model: string): boolean {
  return FALLBACK_MODELS.has(model);
}

function fileBlock(file: FileInput): Anthropic.Beta.BetaContentBlockParam {
  const data = Buffer.from(file.bytes).toString("base64");
  if (file.mediaType === "application/pdf") {
    return {
      type: "document",
      title: file.name,
      source: { type: "base64", media_type: "application/pdf", data },
    };
  }
  return {
    type: "image",
    source: { type: "base64", media_type: file.mediaType, data },
  };
}

/**
 * Claude API implementation of `LlmClient`.
 *
 * One stateless request per call: system prompt + document + instruction,
 * constrained to the Zod schema with structured outputs. There is no shared
 * agent object whose history has to be reset between documents, so calls can
 * run concurrently.
 */
export class AnthropicClient implements LlmClient {
  private readonly client: Anthropic;

  constructor(client: Anthropic = new Anthropic()) {
    this.client = client;
  }

  async extractStructured<S extends z.ZodType>(
    request: StructuredRequest<S>,
  ): Promise<StructuredResult<z.infer<S>>> {
    const response = await this.client.beta.messages.parse({
      model: request.model,
      max_tokens: request.maxTokens,
      // The system prompt is identical for every document of a type, so it is
      // the cacheable prefix. Short prompts fall under the minimum cacheable
      // size and are simply not cached; check usage.cache_read_input_tokens.
      system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          // Document first, then the instruction.
          content: [fileBlock(request.file), { type: "text", text: request.instruction }],
        },
      ],
      output_config: {
        effort: request.effort,
        format: betaZodOutputFormat(request.schema),
      },
      // On a refusal the API re-runs the request on a fallback model chosen by refusal category.
      ...(request.fallbacks && supportsServerFallbacks(request.model)
        ? { betas: [FALLBACK_BETA], fallbacks: "default" as const }
        : {}),
    });

    if (response.stop_reason === "refusal") {
      const category = response.stop_details?.category ?? "unspecified";
      throw new ExtractionError(`Model declined the request (category: ${category})`, "refusal");
    }
    if (response.stop_reason === "max_tokens") {
      throw new ExtractionError(
        `Output hit max_tokens (${request.maxTokens}) before the JSON was complete`,
        "max_tokens",
      );
    }
    if (response.parsed_output === null || response.parsed_output === undefined) {
      throw new ExtractionError("Response did not match the output schema", "unparseable");
    }

    return {
      data: response.parsed_output as z.infer<S>,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }
}
