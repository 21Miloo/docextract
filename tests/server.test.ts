import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateSamples } from "../scripts/generate-samples.js";
import { MemoryCache } from "../src/cache/cache.js";
import { createRegistry } from "../src/core/registry.js";
import { documentTypes } from "../src/documents/index.js";
import type { PipelineSettings } from "../src/pipeline/pipeline.js";
import { createServer } from "../src/server.js";
import { FakeLlm } from "./fakeLlm.js";

const settings: PipelineSettings = {
  classifier: { model: "claude-haiku-5-5", effort: "low", pages: 2, maxTokens: 2048 },
  extractor: { model: "claude-opus-5-5", effort: "medium", maxTokens: 16000, fallbacks: true },
};

describe("web server", () => {
  let dir: string;
  let samplesDir: string;
  let reportsDir: string;
  let base: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "docextract-server-"));
    samplesDir = path.join(dir, "samples");
    reportsDir = path.join(dir, "reports");
    await generateSamples(samplesDir, 1, 3);

    // A "perfect" model: answers with each sample's ground truth.
    const truthFor = (fileName: string) =>
      JSON.parse(fs.readFileSync(path.join(samplesDir, fileName.replace(/\.pdf$/, ".expected.json")), "utf-8"));
    const llm = new FakeLlm((request) => {
      const truth = fs.existsSync(path.join(samplesDir, request.file.name))
        ? truthFor(request.file.name)
        : { documentType: "unknown", data: null };
      return request.instruction.startsWith("Classify") ? { document_type: truth.documentType } : truth.data;
    });

    const server = createServer({
      deps: { llm, registry: createRegistry(documentTypes), cache: new MemoryCache(), settings },
      samplesDir,
      reportsDir,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((resolve) => server.close(() => resolve()));
  });

  afterAll(async () => {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("serves the page and its assets", async () => {
    for (const asset of ["/", "/app.js", "/styles.css"]) {
      const response = await fetch(base + asset);
      expect(response.status, asset).toBe(200);
    }
  });

  it("reports the configuration", async () => {
    const config = await (await fetch(`${base}/api/config`)).json();
    expect(config.extractor.model).toBe("claude-opus-5-5");
    expect(config.documentTypes).toEqual(["invoice", "receipt"]);
  });

  it("lists the samples with their expected type", async () => {
    const samples = await (await fetch(`${base}/api/samples`)).json();
    expect(samples).toContainEqual({ name: "invoice-01.pdf", documentType: "invoice" });
    expect(samples).toContainEqual({ name: "other-01.pdf", documentType: "unknown" });
  });

  it("runs a sample and scores it against its ground truth", async () => {
    const body = await (await fetch(`${base}/api/samples/invoice-01.pdf/extract`, { method: "POST" })).json();
    expect(body.result.status).toBe("completed");
    expect(body.classificationCorrect).toBe(true);
    expect(body.comparison.accuracy).toBe(1);
  });

  it("extracts an uploaded file", async () => {
    const bytes = fs.readFileSync(path.join(samplesDir, "receipt-01.pdf"));
    const response = await fetch(`${base}/api/extract?name=receipt-01.pdf`, { method: "POST", body: bytes });
    const body = await response.json();
    expect(body.result.documentType).toBe("receipt");
    expect(body.result.data.total).toBeGreaterThan(0);
  });

  it("rejects unsupported uploads and unknown samples", async () => {
    const bad = await fetch(`${base}/api/extract?name=notes.txt`, { method: "POST", body: "hello" });
    expect(bad.status).toBe(400);
    const traversal = await fetch(`${base}/api/samples/${encodeURIComponent("../package.json")}/file`);
    expect(traversal.status).toBe(404);
  });

  it("returns 404 until an eval report exists, then serves it", async () => {
    expect((await fetch(`${base}/api/report`)).status).toBe(404);
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(path.join(reportsDir, "latest.json"), JSON.stringify({ documents: 3 }));
    expect(await (await fetch(`${base}/api/report`)).json()).toEqual({ documents: 3 });
  });
});
