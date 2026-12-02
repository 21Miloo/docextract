// docextract web UI. Plain DOM, no build step. Every value from the API is
// written with textContent (through `el`), never as HTML.

const $ = (selector) => document.querySelector(selector);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

// ---------------------------------------------------------------- formatting

const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const fmtUsd = (usd) => (usd === null || usd === undefined ? "n/a" : usd === 0 ? "$0" : `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}`);
const fmtPct = (x) => `${(x * 100).toFixed(1)}%`;
const fmtInt = (n) => n.toLocaleString("en-US");

function fmtValue(value) {
  if (value === null || value === undefined) return el("span", { class: "null" }, "null");
  if (typeof value === "number") {
    const decimals = Number.isInteger(value) ? 0 : 2;
    return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: 2 });
  }
  return String(value);
}

function metric(label, value, sub) {
  return el("div", { class: "metric" }, el("div", { class: "label" }, label), el("div", { class: "value" }, value), sub && el("div", { class: "sub" }, sub));
}

// ---------------------------------------------------------------- header + tabs

async function loadConfig() {
  try {
    const config = await api("/api/config");
    $("#models").replaceChildren(
      el("span", { class: "model-chip", title: `effort ${config.classifier.effort}, first ${config.classifier.pages || "all"} pages` }, "classify ", el("b", {}, config.classifier.model)),
      el("span", { class: "model-chip", title: `effort ${config.extractor.effort}` }, "extract ", el("b", {}, config.extractor.model)),
    );
  } catch {
    // The header is informative only.
  }
}

for (const button of document.querySelectorAll(".tab-button")) {
  button.addEventListener("click", () => {
    for (const other of document.querySelectorAll(".tab-button")) {
      other.classList.toggle("active", other === button);
      other.setAttribute("aria-selected", String(other === button));
    }
    for (const tab of document.querySelectorAll(".tab")) tab.classList.toggle("active", tab.id === `tab-${button.dataset.tab}`);
    if (button.dataset.tab === "report") loadReport();
  });
}

// ---------------------------------------------------------------- input: samples and uploads

let busy = false;

async function loadSamples() {
  const container = $("#samples");
  try {
    const samples = await api("/api/samples");
    if (samples.length === 0) {
      container.replaceChildren(el("span", { class: "muted" }, "No samples yet. Run ", el("code", {}, "npm run samples"), " and reload."));
      return;
    }
    container.replaceChildren(
      ...samples.map((sample) =>
        el(
          "button",
          { class: "chip", title: `expected: ${sample.documentType}`, "data-name": sample.name, onclick: () => runSample(sample.name) },
          el("span", { class: `dot ${sample.documentType}` }),
          sample.name.replace(/\.[^.]+$/, ""),
        ),
      ),
    );
  } catch (error) {
    container.replaceChildren(el("span", { class: "muted" }, error.message));
  }
}

function showPreview(name, url, isPdf) {
  $("#preview").replaceChildren(
    el("div", { class: "preview-name" }, name),
    isPdf ? el("iframe", { src: `${url}#toolbar=0&navpanes=0&view=FitH`, title: name }) : el("img", { src: url, alt: name }),
  );
}

function markActiveSample(name) {
  for (const chip of document.querySelectorAll(".chip")) chip.classList.toggle("active", chip.dataset.name === name);
}

async function run(label, request) {
  if (busy) return;
  busy = true;
  $("#result").replaceChildren(el("div", { class: "spinner" }, `${label}: classifying, then extracting…`));
  try {
    renderResult(await request());
  } catch (error) {
    $("#result").replaceChildren(el("div", { class: "notice error" }, error.message));
  } finally {
    busy = false;
  }
}

function runSample(name) {
  if (busy) return;
  markActiveSample(name);
  const encoded = encodeURIComponent(name);
  showPreview(name, `/api/samples/${encoded}/file`, name.toLowerCase().endsWith(".pdf"));
  run(name, () => api(`/api/samples/${encoded}/extract`, { method: "POST" }));
}

function runFile(file) {
  if (busy || !file) return;
  markActiveSample(null);
  showPreview(file.name, URL.createObjectURL(file), file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"));
  run(file.name, () => api(`/api/extract?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file }));
}

const dropzone = $("#dropzone");
const fileInput = $("#file-input");
fileInput.addEventListener("change", () => runFile(fileInput.files[0]));
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});
for (const type of ["dragenter", "dragover"]) {
  dropzone.addEventListener(type, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
}
for (const type of ["dragleave", "drop"]) dropzone.addEventListener(type, () => dropzone.classList.remove("dragging"));
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  runFile(event.dataTransfer.files[0]);
});

// ---------------------------------------------------------------- result rendering

/** Path -> field comparison, using the same path format as the server (`seller.name`, `items[0].amount`). */
function indexComparison(comparison) {
  const map = new Map();
  for (const field of comparison?.fields ?? []) map.set(field.path, field);
  return map;
}

function markCell(cell, path, checks) {
  const field = checks.get(path);
  if (!field) return cell;
  cell.classList.add(field.match ? "match" : "mismatch");
  if (!field.match) {
    cell.title = `expected: ${JSON.stringify(field.expected ?? null)}`;
    cell.append(el("span", { class: "expected" }, field.expected === undefined ? "not in ground truth" : `expected ${JSON.stringify(field.expected)}`));
  }
  return cell;
}

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Renders extracted data: scalars as key/value rows, objects as nested groups, arrays of objects as tables. */
function renderData(data, checks, prefix = "") {
  const container = el("div");
  let rows = [];

  const flushRows = () => {
    if (rows.length) container.append(el("table", { class: "fields" }, el("tbody", {}, rows)));
    rows = [];
  };

  for (const [key, value] of Object.entries(data)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value) && value.length > 0 && value.every(isPlainObject)) {
      flushRows();
      const columns = [...new Set(value.flatMap((item) => Object.keys(item)))];
      container.append(
        el("div", { class: "group-label" }, `${key} (${value.length})`),
        el(
          "div",
          { class: "table-wrap" },
          el(
            "table",
            { class: "fields" },
            el("thead", {}, el("tr", {}, el("th", {}, "#"), columns.map((c) => el("th", {}, c)))),
            el(
              "tbody",
              {},
              value.map((item, i) =>
                el(
                  "tr",
                  {},
                  el("td", { class: "key" }, String(i + 1)),
                  columns.map((column) => {
                    const cell = el("td", { class: `value${typeof item[column] === "number" ? " num" : ""}` }, fmtValue(item[column]));
                    return markCell(cell, `${path}[${i}].${column}`, checks);
                  }),
                ),
              ),
            ),
          ),
        ),
      );
    } else if (isPlainObject(value)) {
      flushRows();
      container.append(el("div", { class: "group-label" }, key), el("div", { class: "nested" }, renderData(value, checks, path)));
    } else {
      const shown = Array.isArray(value) ? (value.length ? value.join(", ") : "[]") : value;
      const cell = el("td", { class: `value${typeof value === "number" ? " num" : ""}` }, fmtValue(shown));
      rows.push(el("tr", {}, el("td", { class: "key" }, key), markCell(cell, path, checks)));
    }
  }
  flushRows();
  return container;
}

function renderResult(payload) {
  const { result, comparison, expected, classificationCorrect } = payload;
  const liveCalls = result.calls.filter((c) => !c.cached);
  const cached = result.calls.length > 0 && liveCalls.length === 0;

  const nodes = [
    el(
      "div",
      { class: "result-head" },
      el("span", { class: `pill ${result.status}` }, result.status),
      result.documentType && el("span", { class: "type-badge" }, result.documentType),
      el("span", { class: "file" }, result.file),
    ),
    el(
      "div",
      { class: "metrics" },
      metric("Time", fmtMs(result.durationMs), cached ? "from cache" : `${liveCalls.length} model call${liveCalls.length === 1 ? "" : "s"}`),
      metric("Cost", fmtUsd(result.costUsd), cached ? "no API call" : "estimated"),
      metric("Tokens in", fmtInt(result.usage.inputTokens), result.usage.cacheReadTokens ? `${fmtInt(result.usage.cacheReadTokens)} cached` : undefined),
      metric("Tokens out", fmtInt(result.usage.outputTokens)),
    ),
  ];

  if (expected) {
    if (!classificationCorrect) {
      nodes.push(el("div", { class: "notice error" }, `Classified as "${result.documentType ?? "-"}" but the ground truth says "${expected.documentType}".`));
    }
    if (comparison) {
      const ratio = comparison.accuracy;
      nodes.push(
        el(
          "div",
          { class: "score" },
          el("div", { class: "score-row" }, el("span", {}, "Fields matching the ground truth"), el("b", {}, `${comparison.matched}/${comparison.total} (${fmtPct(ratio)})`)),
          el("div", { class: `bar ${ratio >= 0.95 ? "" : ratio >= 0.8 ? "mid" : "low"}` }, el("div", { style: `width:${(ratio * 100).toFixed(1)}%` })),
        ),
      );
      const missing = comparison.fields.filter((f) => f.actual === undefined);
      if (missing.length) {
        nodes.push(el("div", { class: "notice warn" }, `Missing from the output: `, missing.map((f) => f.path).join(", ")));
      }
    } else if (classificationCorrect) {
      nodes.push(el("div", { class: "notice info" }, "Correct: this document should not be extracted."));
    }
  }

  if (result.error) nodes.push(el("div", { class: "notice error" }, result.error));
  if (result.warnings.length) {
    nodes.push(el("div", { class: "notice warn" }, el("b", {}, "Validation warnings"), el("ul", {}, result.warnings.map((w) => el("li", {}, w)))));
  }

  if (result.data) {
    nodes.push(el("div", { class: "section-title" }, "Extracted data", comparison && el("span", { class: "muted" }, "· green matches, red differs")));
    nodes.push(renderData(result.data, indexComparison(comparison)));
  }

  const json = JSON.stringify(result, null, 2);
  nodes.push(
    el(
      "details",
      { class: "raw" },
      el(
        "summary",
        {},
        "Raw result JSON ",
        el("button", { class: "link-button", onclick: (e) => { e.preventDefault(); navigator.clipboard?.writeText(json); e.target.textContent = "copied"; } }, "copy"),
      ),
      el("pre", {}, json),
    ),
  );

  $("#result").replaceChildren(...nodes.filter(Boolean));
}

// ---------------------------------------------------------------- eval report tab

async function loadReport() {
  const container = $("#report");
  container.replaceChildren(el("div", { class: "spinner" }, "Loading report…"));
  let report;
  try {
    report = await api("/api/report");
  } catch (error) {
    container.replaceChildren(
      el("div", { class: "panel placeholder" }, error.message, el("br"), "It scores every sample in ", el("code", {}, "samples/synthetic"), " against its ground truth."),
    );
    return;
  }

  const { settings, totals } = report;
  const perDoc = totals.costUsd === null ? null : totals.costUsd / Math.max(1, report.documents);

  container.replaceChildren(
    el(
      "div",
      { class: "report-head" },
      el("h2", {}, "Eval report"),
      el("span", { class: "muted" }, new Date(report.createdAt).toLocaleString()),
      el("span", { class: "model-chip" }, "classify ", el("b", {}, `${settings.classifier.model} · ${settings.classifier.effort}`)),
      el("span", { class: "model-chip" }, "extract ", el("b", {}, `${settings.extractor.model} · ${settings.extractor.effort}`)),
    ),
    el(
      "div",
      { class: "report-grid" },
      metric("Documents", String(report.documents), `${report.failed} failed`),
      metric("Classification", fmtPct(report.classificationAccuracy)),
      metric("Field accuracy", fmtPct(report.fieldAccuracy)),
      metric("Cost", fmtUsd(totals.costUsd), perDoc === null ? undefined : `${fmtUsd(perDoc)} per document`),
      metric("Latency", report.latencyMs ? fmtMs(report.latencyMs.mean) : "n/a", report.latencyMs ? `p95 ${fmtMs(report.latencyMs.p95)}` : "all cached"),
      metric("Calls", `${totals.liveCalls} live`, `${totals.cachedCalls} cached`),
    ),
    el(
      "div",
      { class: "report-columns" },
      el(
        "div",
        { class: "column" },
        el(
          "div",
          { class: "panel" },
          el("div", { class: "panel-title" }, "By document type"),
          el(
            "table",
            { class: "fields" },
            el("thead", {}, el("tr", {}, el("th", {}, "Type"), ["Docs", "Classification", "Fields"].map((h) => el("th", { class: "num" }, h)))),
            el(
              "tbody",
              {},
              report.byType.map((t) =>
                el(
                  "tr",
                  {},
                  el("td", { class: "value" }, t.documentType),
                  el("td", { class: "num" }, String(t.documents)),
                  el("td", { class: "num" }, fmtPct(t.classificationAccuracy)),
                  el("td", { class: "num" }, t.fieldsTotal ? `${fmtPct(t.fieldAccuracy)} (${t.fieldsMatched}/${t.fieldsTotal})` : "—"),
                ),
              ),
            ),
          ),
        ),
        el(
          "div",
          { class: "panel" },
          el("div", { class: "panel-title" }, "Fields with the most errors"),
          report.worstFields.length
            ? el(
                "table",
                { class: "fields" },
                el("tbody", {}, report.worstFields.map((f) => el("tr", {}, el("td", { class: "key" }, f.documentType), el("td", { class: "value" }, f.field), el("td", { class: "num" }, `${f.errors}/${f.occurrences}`)))),
              )
            : el("div", { class: "muted" }, "No field errors."),
        ),
      ),
      el(
        "div",
        { class: "panel" },
        el("div", { class: "panel-title" }, "Documents to review"),
        (() => {
          const problems = report.outcomes.filter((o) => o.status === "failed" || o.actualType !== o.expectedType || o.mismatches.length || o.warnings.length);
          if (!problems.length) return el("div", { class: "muted" }, "Every document matched its ground truth.");
          return el(
            "div",
            {},
            problems.map((o) =>
              el(
                "div",
                { class: "report-doc" },
                el("div", { class: "name" }, o.file, " ", el("span", { class: `pill ${o.status}` }, o.status)),
                el(
                  "ul",
                  {},
                  o.actualType !== o.expectedType && el("li", {}, `expected ${o.expectedType}, got ${o.actualType ?? "-"}`),
                  o.error && el("li", {}, o.error),
                  o.warnings.map((w) => el("li", {}, `warning: ${w}`)),
                  o.mismatches.slice(0, 8).map((m) => el("li", {}, `${m.path}: expected ${JSON.stringify(m.expected ?? null)}, got ${JSON.stringify(m.actual ?? null)}`)),
                  o.mismatches.length > 8 && el("li", {}, `…and ${o.mismatches.length - 8} more`),
                ),
              ),
            ),
          );
        })(),
      ),
    ),
  );
}

loadConfig();
loadSamples();
