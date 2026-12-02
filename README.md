# docextract

Classifies documents (PDF or image) and extracts structured, validated data from them with Claude, then **measures** how well it did against ground truth.

It is the generic, open version of a document-extraction pipeline I first built for a client project: the same architecture, rebuilt around the lessons from that work.

![docextract architecture](docs/diagrams/architecture.svg)

## How a document flows through the code

Each box is the function that runs at that step, and the file it lives in.

![docextract code flow, function by function](docs/diagrams/pipeline-flow.svg)

Both diagrams are made with [Excalidraw](https://excalidraw.com). To edit one, open its `.excalidraw` file from [`docs/diagrams/`](docs/diagrams) in excalidraw.com, then export it again as SVG.

## Design decisions

- **A document type is configuration, not an agent.** Each type is a folder with `prompt.md`, `schema.ts` and `index.ts`. The classifier's prompt, its output enum and the extractor lookup are all derived from one list, so they cannot drift apart. Adding a type touches one folder and one line ([`src/documents/index.ts`](src/documents/index.ts)); a test proves it.
- **One stateless call per step.** No long-lived agent objects whose message history has to be reset between documents, so documents run concurrently.
- **The model reads; code normalizes.** Ids, currency codes, whitespace and rounding are handled by tested functions in [`src/core/normalize.ts`](src/core/normalize.ts), which is cheaper, deterministic and testable. Dates are the deliberate exception: `03/05/2026` is 3 May in Colombia and March 5 in the US, and only the model sees the country, so it returns ISO dates. Code converts any unambiguous format it still returns and *flags* ambiguous ones instead of guessing.
- **Ground truth you can trust.** The synthetic sample generator writes each PDF and its expected JSON from the same record, and a test checks that every expected value is schema-valid, already normalized and passes the business rules, so the eval never blames the model for bad test data.
- **Business-rule validation.** Each type can check its own data (line items add up to the subtotal, subtotal + tax = total) and returns warnings instead of silently passing bad data.
- **Cheap classification.** The classifier gets only the first pages of a PDF and runs on a small model at low effort. Extraction always gets the full document.
- **Cache keyed on configuration.** The cache key covers the file bytes, model, effort, prompt text and output schema. Editing a prompt invalidates exactly the entries it affects. The cache stores the raw model output, so fixing a normalizer never costs new API calls.
- **Measured, not assumed.** `npm run eval` reports classification accuracy, field accuracy per type, the fields that fail most, tokens, cost and latency.
- **Provider boundary.** The pipeline depends on a small `LlmClient` interface ([`src/llm/types.ts`](src/llm/types.ts)). Tests use an in-memory fake, so they run with no API key.

## Quick start

```bash
npm install
cp .env.example .env          # add ANTHROPIC_API_KEY, or use `ant auth login`
npm run samples               # synthetic invoices, receipts and other documents, with ground truth
npm run eval                  # classify + extract + score -> reports/latest.md
npm run extract -- path/to/file-or-folder
npm run ui                    # web UI on http://localhost:3000
```

`npm test` and `npm run typecheck` need no credentials.

## Web UI

`npm run ui` starts a local page on top of the same pipeline (no extra dependencies, no build step):

- **Extract**: drop a PDF or image, or pick one of the synthetic samples. The page shows the document next to the result: detected type, extracted fields (line items as a table), validation warnings, time, tokens and estimated cost.
- **Scored samples**: for a synthetic sample, every field is checked against its ground truth. Matches are marked green; mismatches are red and show the expected value.
- **Eval report**: the latest `npm run eval` run, with accuracy per type, the fields that fail most and the documents to review.

The server listens on `127.0.0.1` only, because each document you send uses your API credits. Set `PORT` to change the port.

## Results

Run `npm run eval` and the report is written to `reports/latest.md`. Paste its summary table here once you have run it against your own configuration; numbers depend on the models and effort levels in `.env`.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `EXTRACTOR_MODEL` | `claude-opus-5-5` | Model for extraction |
| `EXTRACTOR_EFFORT` | `medium` | `low` … `max` |
| `CLASSIFIER_MODEL` | `claude-haiku-5-5` | Small model: it only picks a label |
| `CLASSIFIER_EFFORT` | `low` | |
| `CLASSIFIER_PAGES` | `2` | Pages sent to the classifier; `0` sends the whole document |
| `CONCURRENCY` | `4` | Documents in flight |
| `EXTRACTOR_FALLBACKS` | `true` | Server-side refusal fallback on the extractor call |

## Adding a document type

1. Create `src/documents/<id>/schema.ts` with a Zod object. Keep it simple (strings, numbers, enums, nullable); put format rules in `normalize`.
2. Write `src/documents/<id>/prompt.md`: how to read the fields, and the ambiguities to watch for.
3. Export `defineDocumentType({ id, description, prompt, schema, normalize, validate })` from `src/documents/<id>/index.ts`.
4. Add it to the list in `src/documents/index.ts`.
5. Add samples with `<name>.expected.json` next to them and run `npm run eval`.

Ground-truth files look like this:

```json
{ "documentType": "receipt", "data": { "merchant_name": "...", "total": 7700 } }
```

Use `"documentType": "unknown", "data": null` for documents that should not be extracted.

## Project layout

```
src/
  core/          defineDocumentType, registry (derived classifier), normalizers
  documents/     one folder per document type: prompt.md, schema.ts, index.ts
  llm/           LlmClient interface, Claude implementation, price table
  pipeline/      classify -> extract -> normalize -> validate, concurrency, file input
  cache/         content + configuration addressed cache
  eval/          field diff, aggregation, Markdown report
  pdf/           first-pages trimming for the classifier
  web/           the web UI (plain HTML, CSS and JS)
  server.ts      local HTTP server and JSON API for the web UI
  cli.ts         extract and eval commands
docs/diagrams/   Excalidraw sources (.excalidraw) and their SVG exports
scripts/         seeded synthetic sample generator
tests/           unit and pipeline tests with a fake LLM client
```

## Privacy

Never commit real documents. `samples/private/` is git-ignored for local testing with your own files; the synthetic generator covers the public eval.
