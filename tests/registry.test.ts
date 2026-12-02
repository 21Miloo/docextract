import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineDocumentType } from "../src/core/documentType.js";
import { UNKNOWN_TYPE, createRegistry } from "../src/core/registry.js";
import { documentTypes } from "../src/documents/index.js";

describe("document registry", () => {
  const registry = createRegistry(documentTypes);

  it("derives the classifier labels from the document types", () => {
    const labels = registry.classifierSchema.shape.document_type.options;
    expect([...labels].sort()).toEqual([...registry.ids, UNKNOWN_TYPE].sort());
  });

  it("describes every type in the classifier prompt", () => {
    for (const type of documentTypes) {
      expect(registry.classifierPrompt).toContain(`- ${type.id}: ${type.description}`);
    }
  });

  it("has a prompt and a JSON-schema-compatible schema for every type", () => {
    for (const type of documentTypes) {
      expect(type.prompt.length).toBeGreaterThan(100);
      expect(() => z.toJSONSchema(type.schema)).not.toThrow();
    }
  });

  it("picks up a new type with no other code changes", () => {
    const payslip = defineDocumentType({
      id: "payslip",
      description: "Monthly payslip issued by an employer.",
      prompt: "Extract the payslip fields.",
      schema: z.object({ employee: z.string(), net_pay: z.number() }),
    });
    const extended = createRegistry([...documentTypes, payslip]);

    expect(extended.get("payslip")).toBe(payslip);
    expect(extended.classifierSchema.shape.document_type.options).toContain("payslip");
    expect(extended.classifierPrompt).toContain("payslip: Monthly payslip");
  });

  it("rejects duplicate and invalid ids", () => {
    expect(() => createRegistry([...documentTypes, documentTypes[0]!])).toThrow(/Duplicate/);
    expect(() =>
      defineDocumentType({ id: "Bad-Id", description: "x", prompt: "x", schema: z.object({}) }),
    ).toThrow(/camelCase/);
    expect(() =>
      defineDocumentType({ id: UNKNOWN_TYPE, description: "x", prompt: "x", schema: z.object({}) }),
    ).toThrow(/reserved/);
  });
});
