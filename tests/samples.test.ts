import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistry } from "../src/core/registry.js";
import { documentTypes } from "../src/documents/index.js";
import { loadSamples } from "../src/eval/runEval.js";
import { generateSamples } from "../scripts/generate-samples.js";

/**
 * The ground truth must be exactly what a perfect pipeline outputs:
 * valid against the schema, unchanged by normalization and free of
 * business-rule warnings. Otherwise the eval blames the model for
 * mistakes in the test data.
 */
describe("synthetic samples", () => {
  const registry = createRegistry(documentTypes);
  let dir: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docextract-samples-"));
    await generateSamples(dir, 8, 7);
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes a PDF and a ground truth for every sample", () => {
    const samples = loadSamples(dir);
    expect(samples).toHaveLength(8 * 2 + 2);
    for (const sample of samples) {
      expect(fs.readFileSync(sample.file).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("has ground truth that is schema-valid, already normalized and warning-free", () => {
    for (const sample of loadSamples(dir)) {
      const { documentType, data } = sample.expected;
      if (documentType === "unknown") {
        expect(data).toBeNull();
        continue;
      }
      const type = registry.get(documentType);
      expect(type, documentType).toBeDefined();
      const parsed = type!.schema.parse(data);
      const normalized = type!.normalize ? type!.normalize(parsed) : parsed;
      expect(normalized, sample.file).toEqual(data);
      expect(type!.validate?.(normalized) ?? [], sample.file).toEqual([]);
    }
  });
});
