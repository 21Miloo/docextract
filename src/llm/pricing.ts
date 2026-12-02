import type { Usage } from "./types.js";

/**
 * USD per million tokens, Claude API first-party rates.
 * Prices change: verify against https://www.anthropic.com/pricing before
 * quoting numbers from a report. Bedrock and Vertex bill differently.
 *
 * Cache writes (5-minute TTL) cost 1.25x the input rate.
 */
interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}

const PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  // Haiku 5.5 rates apply to prompts up to 100K tokens.
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

/** Estimated cost in USD, or null if the model is not in the price table. */
export function estimateCost(model: string, usage: Usage): number | null {
  const price = PRICES[model];
  if (!price) return null;
  const perToken = (rate: number) => rate / 1_000_000;
  return (
    usage.inputTokens * perToken(price.input) +
    usage.outputTokens * perToken(price.output) +
    usage.cacheReadTokens * perToken(price.cacheRead) +
    usage.cacheWriteTokens * perToken(price.input * 1.25)
  );
}
