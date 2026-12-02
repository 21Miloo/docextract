import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { z } from "zod";

/**
 * Everything the pipeline needs to know about one kind of document.
 *
 * A document type is pure configuration: no agent instance, no client, no
 * state. The classifier prompt, the classifier's output enum and the
 * extractor lookup are all derived from the list of definitions, so adding a
 * new type means adding one folder under `src/documents/` and one line in
 * `src/documents/index.ts`.
 */
export interface DocumentTypeDefinition<S extends z.ZodObject = z.ZodObject> {
  /** Stable camelCase id. Used as the classifier label and in cache keys. */
  id: string;
  /** One line that tells the classifier what this document is for. */
  description: string;
  /** System prompt for the extraction call. Usually loaded from `prompt.md`. */
  prompt: string;
  /** Output contract. Keep it simple: formats are enforced in `normalize`, not in the schema. */
  schema: S;
  /** Deterministic clean-up applied to the model output (dates, ids, casing, rounding). */
  normalize?: (data: z.infer<S>) => z.infer<S>;
  /** Business-rule checks on the normalized data. Returns human-readable warnings. */
  validate?: (data: z.infer<S>) => string[];
}

// The registry holds definitions with different schemas side by side.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDocumentType = DocumentTypeDefinition<any>;

const ID_PATTERN = /^[a-z][a-zA-Z0-9]*$/;

export function defineDocumentType<S extends z.ZodObject>(
  definition: DocumentTypeDefinition<S>,
): DocumentTypeDefinition<S> {
  if (!ID_PATTERN.test(definition.id)) {
    throw new Error(`Document type id must be camelCase, got "${definition.id}"`);
  }
  if (definition.id === "unknown") {
    throw new Error(`"unknown" is reserved for the classifier`);
  }
  if (!definition.prompt.trim()) {
    throw new Error(`Document type "${definition.id}" has an empty prompt`);
  }
  return definition;
}

/**
 * Reads a prompt file that lives next to the module calling it.
 *
 * Usage: `loadPrompt(import.meta.url, "prompt.md")`
 */
export function loadPrompt(moduleUrl: string, fileName: string): string {
  const url = new URL(fileName, moduleUrl);
  return fs.readFileSync(fileURLToPath(url), "utf-8").trim();
}
