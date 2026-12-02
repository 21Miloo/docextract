import "dotenv/config";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDefaultDeps } from "./deps.js";
import { loadSamples, scoreSample, type Sample } from "./eval/runEval.js";
import { mediaTypeFor, readInputFile } from "./pipeline/files.js";
import { processDocument, type PipelineDeps } from "./pipeline/pipeline.js";

/**
 * Local web UI. Same pipeline as the CLI, behind a small JSON API:
 *
 *   GET  /api/config                 models, effort, document types
 *   GET  /api/samples                synthetic samples that have ground truth
 *   GET  /api/samples/:name/file     a sample's bytes, for the preview
 *   POST /api/samples/:name/extract  run a sample and score it against its ground truth
 *   POST /api/extract?name=<file>    run an uploaded file (raw bytes in the body)
 *   GET  /api/report                 the last `npm run eval` report
 *
 * It listens on 127.0.0.1 only: requests spend your API credits.
 */

export interface ServerOptions {
  deps: PipelineDeps;
  samplesDir: string;
  reportsDir: string;
}

const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;
const WEB_DIR = fileURLToPath(new URL("./web/", import.meta.url));
const STATIC: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, "File is larger than 32 MB");
    chunks.push(chunk as Buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function listSamples(dir: string): Sample[] {
  return fs.existsSync(dir) ? loadSamples(dir) : [];
}

/** Finds a sample by file name. Only names from the listing are accepted, so no path can escape the folder. */
function findSample(dir: string, name: string): Sample {
  const sample = listSamples(dir).find((s) => path.basename(s.file) === name);
  if (!sample) throw new HttpError(404, `Unknown sample: ${name}`);
  return sample;
}

export function createServer({ deps, samplesDir, reportsDir }: ServerOptions): http.Server {
  async function route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const { pathname } = url;

    const asset = STATIC[pathname];
    if (req.method === "GET" && asset) {
      const [file, type] = asset;
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(fs.readFileSync(path.join(WEB_DIR, file)));
      return;
    }

    if (req.method === "GET" && pathname === "/api/config") {
      const { classifier, extractor } = deps.settings;
      sendJson(res, 200, {
        classifier: { model: classifier.model, effort: classifier.effort, pages: classifier.pages },
        extractor: { model: extractor.model, effort: extractor.effort },
        documentTypes: deps.registry.ids,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/samples") {
      sendJson(
        res,
        200,
        listSamples(samplesDir).map((s) => ({ name: path.basename(s.file), documentType: s.expected.documentType })),
      );
      return;
    }

    const sampleRoute = pathname.match(/^\/api\/samples\/([^/]+)\/(file|extract)$/);
    if (sampleRoute) {
      const sample = findSample(samplesDir, decodeURIComponent(sampleRoute[1]!));
      if (req.method === "GET" && sampleRoute[2] === "file") {
        res.writeHead(200, { "content-type": mediaTypeFor(sample.file) ?? "application/octet-stream" });
        res.end(fs.readFileSync(sample.file));
        return;
      }
      if (req.method === "POST" && sampleRoute[2] === "extract") {
        const result = await processDocument(readInputFile(sample.file), deps);
        const outcome = scoreSample(sample, result);
        sendJson(res, 200, {
          result,
          expected: sample.expected,
          classificationCorrect: outcome.classificationCorrect,
          comparison: outcome.comparison,
        });
        return;
      }
    }

    if (req.method === "POST" && pathname === "/api/extract") {
      const name = path.basename(url.searchParams.get("name") ?? "");
      const mediaType = mediaTypeFor(name);
      if (!name || !mediaType) throw new HttpError(400, "Upload a PDF, PNG, JPEG, GIF or WebP file");
      const bytes = await readBody(req);
      if (bytes.length === 0) throw new HttpError(400, "The file is empty");
      const result = await processDocument({ name, mediaType, bytes }, deps);
      sendJson(res, 200, { result });
      return;
    }

    if (req.method === "GET" && pathname === "/api/report") {
      const file = path.join(reportsDir, "latest.json");
      if (!fs.existsSync(file)) throw new HttpError(404, 'No eval report yet. Run "npm run eval" first.');
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(fs.readFileSync(file));
      return;
    }

    throw new HttpError(404, "Not found");
  }

  return http.createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof Error ? error.message : String(error);
      if (status === 500) console.error(error);
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.end();
    });
  });
}

function main(): void {
  const { deps, config } = createDefaultDeps();
  const port = Number(process.env.PORT ?? 3000);
  const server = createServer({
    deps,
    samplesDir: path.join("samples", "synthetic"),
    reportsDir: "reports",
  });
  server.listen(port, "127.0.0.1", () => {
    const { classifier, extractor } = config.settings;
    console.log(`docextract UI on http://localhost:${port}`);
    console.log(`classifier ${classifier.model} (${classifier.effort}), extractor ${extractor.model} (${extractor.effort})`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
