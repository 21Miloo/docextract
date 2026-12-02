import { describe, expect, it } from "vitest";
import { MemoryCache } from "../src/cache/cache.js";
import { createRegistry } from "../src/core/registry.js";
import { documentTypes } from "../src/documents/index.js";
import { scoreSample } from "../src/eval/runEval.js";
import { ExtractionError, type FileInput } from "../src/llm/types.js";
import { processDocument, type PipelineDeps, type PipelineSettings } from "../src/pipeline/pipeline.js";
import { FakeLlm } from "./fakeLlm.js";

const settings: PipelineSettings = {
  classifier: { model: "claude-haiku-5-5", effort: "low", pages: 2, maxTokens: 2048 },
  extractor: { model: "claude-opus-5-5", effort: "medium", maxTokens: 16000, fallbacks: true },
};

// Not a real PDF: page trimming fails and falls back to the original bytes, which is the behaviour under test too.
const file = (name = "receipt.pdf"): FileInput => ({
  name,
  mediaType: "application/pdf",
  bytes: new TextEncoder().encode(`fake pdf ${name}`),
});

// What the model returns: values as printed, before normalization.
const rawReceipt = {
  merchant_name: "  Café  de la Montaña ",
  merchant_tax_id: "900.123.456-7",
  date: "6 de julio de 2026",
  currency: "cop",
  items: [
    { description: "Tinto", amount: 3500 },
    { description: "Pandebono", amount: 4200 },
  ],
  total: 7700,
  payment_method: "card",
};

function deps(llm: FakeLlm, cache = new MemoryCache()): PipelineDeps {
  return { llm, registry: createRegistry(documentTypes), cache, settings };
}

function receiptLlm() {
  return new FakeLlm((request) =>
    request.instruction.startsWith("Classify") ? { document_type: "receipt" } : rawReceipt,
  );
}

describe("processDocument", () => {
  it("classifies, extracts and normalizes", async () => {
    const llm = receiptLlm();
    const result = await processDocument(file(), deps(llm));

    expect(result.status).toBe("completed");
    expect(result.documentType).toBe("receipt");
    expect(result.data).toMatchObject({
      merchant_name: "Café de la Montaña",
      merchant_tax_id: "900123456-7",
      date: "2026-07-06",
      currency: "COP",
    });
    expect(result.warnings).toEqual([]);
    expect(llm.requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
    expect(llm.requests[1]?.fallbacks).toBe(true);
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("serves a repeated document from the cache without calling the model", async () => {
    const llm = receiptLlm();
    const shared = deps(llm);
    await processDocument(file(), shared);
    const second = await processDocument(file(), shared);

    expect(llm.requests).toHaveLength(2);
    expect(second.calls.every((c) => c.cached)).toBe(true);
    expect(second.costUsd).toBe(0);
    expect(second.data).toMatchObject({ date: "2026-07-06" });
  });

  it("misses the cache when the extraction configuration changes", async () => {
    const llm = receiptLlm();
    const cache = new MemoryCache();
    await processDocument(file(), deps(llm, cache));
    await processDocument(file(), {
      ...deps(llm, cache),
      settings: { ...settings, extractor: { ...settings.extractor, effort: "high" } },
    });

    // Classification is reused, extraction runs again.
    expect(llm.requests.map((r) => r.instruction.slice(0, 8))).toEqual(["Classify", "Extract ", "Extract "]);
  });

  it("stops after classification for unknown documents", async () => {
    const llm = new FakeLlm(() => ({ document_type: "unknown" }));
    const result = await processDocument(file("notes.pdf"), deps(llm));

    expect(result.status).toBe("unrecognized");
    expect(llm.requests).toHaveLength(1);
  });

  it("reports business-rule warnings", async () => {
    const llm = new FakeLlm((request) =>
      request.instruction.startsWith("Classify") ? { document_type: "receipt" } : { ...rawReceipt, total: 9999 },
    );
    const result = await processDocument(file(), deps(llm));

    expect(result.status).toBe("completed");
    expect(result.warnings).toEqual(["items add up to 7700 but total is 9999"]);
  });

  it("flags a day/month-ambiguous date instead of guessing", async () => {
    const llm = new FakeLlm((request) =>
      request.instruction.startsWith("Classify") ? { document_type: "receipt" } : { ...rawReceipt, date: "03/05/2026" },
    );
    const result = await processDocument(file(), deps(llm));

    expect(result.data).toMatchObject({ date: "03/05/2026" });
    expect(result.warnings).toEqual(['date is not an unambiguous date: "03/05/2026"']);
  });

  it("turns model errors into a failed result instead of throwing", async () => {
    const llm = new FakeLlm((request) => {
      if (request.instruction.startsWith("Classify")) return { document_type: "receipt" };
      throw new ExtractionError("Model declined the request (category: unspecified)", "refusal");
    });
    const result = await processDocument(file(), deps(llm));

    expect(result.status).toBe("failed");
    expect(result.documentType).toBe("receipt");
    expect(result.error).toMatch(/declined/);
  });
});

describe("scoreSample", () => {
  it("scores normalized output against the ground truth", async () => {
    const result = await processDocument(file(), deps(receiptLlm()));
    const expected = {
      merchant_name: "Café de la Montaña",
      merchant_tax_id: "900123456-7",
      date: "2026-07-06",
      currency: "COP",
      items: rawReceipt.items,
      total: 7700,
      payment_method: "card",
    };
    const outcome = scoreSample({ file: "receipt.pdf", expected: { documentType: "receipt", data: expected } }, result);

    expect(outcome.classificationCorrect).toBe(true);
    expect(outcome.comparison?.accuracy).toBe(1);
  });
});
