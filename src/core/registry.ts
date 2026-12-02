import { z } from "zod";
import type { AnyDocumentType } from "./documentType.js";

export const UNKNOWN_TYPE = "unknown";

export interface DocumentRegistry {
  readonly types: readonly AnyDocumentType[];
  readonly ids: readonly string[];
  get(id: string): AnyDocumentType | undefined;
  /** Structured-output schema for the classifier: one label per type, plus "unknown". */
  readonly classifierSchema: z.ZodObject<{
    document_type: z.ZodEnum<Record<string, string>>;
  }>;
  /** Classifier system prompt, generated from each type's description. */
  readonly classifierPrompt: string;
}

/**
 * Builds every derived artifact from the list of document types, so the
 * classifier and the extractors can never drift apart.
 */
export function createRegistry(types: readonly AnyDocumentType[]): DocumentRegistry {
  if (types.length === 0) {
    throw new Error("At least one document type is required");
  }

  const byId = new Map<string, AnyDocumentType>();
  for (const type of types) {
    if (byId.has(type.id)) {
      throw new Error(`Duplicate document type id: "${type.id}"`);
    }
    byId.set(type.id, type);
  }

  const ids = [...byId.keys()];
  const labels: [string, ...string[]] = [UNKNOWN_TYPE, ...ids];

  const classifierSchema = z.object({
    document_type: z.enum(labels),
  });

  const classifierPrompt = [
    "You classify documents. Decide which of these types the attached document is, by its purpose, not by keywords.",
    "Documents can be in any language.",
    "",
    ...types.map((type) => `- ${type.id}: ${type.description}`),
    `- ${UNKNOWN_TYPE}: none of the above, or you cannot tell with confidence.`,
    "",
    `Prefer "${UNKNOWN_TYPE}" over guessing.`,
  ].join("\n");

  return {
    types,
    ids,
    get: (id) => byId.get(id),
    classifierSchema,
    classifierPrompt,
  };
}
