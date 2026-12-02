import { FileCache, NoCache } from "./cache/cache.js";
import { loadConfig, type AppConfig } from "./config.js";
import { createRegistry } from "./core/registry.js";
import { documentTypes } from "./documents/index.js";
import { AnthropicClient } from "./llm/anthropic.js";
import type { PipelineDeps } from "./pipeline/pipeline.js";

/** Wires the real pipeline: Claude client, file cache and settings from the environment. */
export function createDefaultDeps(options: { noCache?: boolean } = {}): { deps: PipelineDeps; config: AppConfig } {
  const config = loadConfig();
  const deps: PipelineDeps = {
    llm: new AnthropicClient(),
    registry: createRegistry(documentTypes),
    cache: options.noCache ? new NoCache() : new FileCache(config.cacheDir),
    settings: config.settings,
  };
  return { deps, config };
}
