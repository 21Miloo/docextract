import type { AnyDocumentType } from "../core/documentType.js";
import { invoice } from "./invoice/index.js";
import { receipt } from "./receipt/index.js";

/**
 * The single list of supported document types.
 * To add one: create `src/documents/<id>/` with `prompt.md`, `schema.ts` and
 * `index.ts`, then add it here. Nothing else changes.
 */
export const documentTypes: readonly AnyDocumentType[] = [invoice, receipt];
