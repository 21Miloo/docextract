/**
 * Generates synthetic invoices, receipts and a few non-matching documents,
 * each with its ground truth, so the eval runs without any real (private)
 * documents.
 *
 * Every PDF and its `.expected.json` come from the same record, so the
 * ground truth is correct by construction. The printed values deliberately
 * vary in format (day-first dates, "March 15, 2026", "1.234.567,00",
 * "900.123.456-7") to exercise the extraction prompts and normalizers.
 *
 * Usage: npm run samples -- [--count 6] [--seed 42] [--out samples/synthetic]
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { normalizeId, roundMoney } from "../src/core/normalize.js";
import type { Invoice } from "../src/documents/invoice/schema.js";
import type { Receipt } from "../src/documents/receipt/schema.js";

// ---------------------------------------------------------------- randomness

/** Small seeded PRNG (mulberry32): same seed, same samples. */
function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;
  return { next, int, pick };
}
type Random = ReturnType<typeof createRandom>;

// ---------------------------------------------------------------- locales

interface Locale {
  language: "es" | "en";
  currency: string;
  symbol: string;
  taxRate: number;
  formatMoney: (value: number) => string;
  formatDate: (iso: string) => string;
  taxId: (r: Random) => string;
  companies: readonly string[];
  products: readonly (readonly [string, number])[];
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function splitIso(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y ?? 0, m ?? 0, d ?? 0];
}

function groupThousands(integer: string, separator: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

const COLOMBIA: Locale = {
  language: "es",
  currency: "COP",
  symbol: "$",
  taxRate: 0.19,
  formatMoney: (v) => {
    const [int, dec] = v.toFixed(2).split(".");
    return `$ ${groupThousands(int ?? "0", ".")},${dec}`;
  },
  formatDate: (iso) => {
    const [y, m, d] = splitIso(iso);
    return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
  },
  taxId: (r) => `${r.int(800, 999)}.${r.int(100, 999)}.${r.int(100, 999)}-${r.int(0, 9)}`,
  companies: ["Tecnologías Andinas S.A.S.", "Distribuidora El Poblado Ltda.", "Café de la Montaña S.A.S.", "Servicios Logísticos del Valle S.A.", "Comercializadora Laureles S.A.S."],
  products: [
    ["Licencia de software anual", 1_850_000],
    ["Soporte técnico (horas)", 120_000],
    ["Monitor 27 pulgadas", 1_249_900],
    ["Teclado inalámbrico", 189_900],
    ["Servicio de transporte", 450_000],
    ["Consultoría en datos (horas)", 210_000],
  ],
};

const USA: Locale = {
  language: "en",
  currency: "USD",
  symbol: "$",
  taxRate: 0.0825,
  formatMoney: (v) => {
    const [int, dec] = v.toFixed(2).split(".");
    return `$${groupThousands(int ?? "0", ",")}.${dec}`;
  },
  formatDate: (iso) => {
    const [y, m, d] = splitIso(iso);
    return `${MONTHS_EN[m - 1]} ${d}, ${y}`;
  },
  taxId: (r) => `${r.int(10, 99)}-${r.int(1_000_000, 9_999_999)}`,
  companies: ["Northwind Analytics LLC", "Blue Harbor Supplies Inc.", "Summit Cloud Services LLC", "Redwood Office Partners", "Lakeside Design Co."],
  products: [
    ["Cloud hosting (monthly)", 349],
    ["Consulting hours", 175],
    ["Laptop stand", 49.99],
    ["Annual support plan", 1200],
    ["USB-C docking station", 229.5],
    ["Data migration service", 2400],
  ],
};

function randomIsoDate(r: Random): string {
  const month = r.int(1, 12);
  const day = r.int(1, 28);
  return `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- records

function makeInvoice(r: Random, locale: Locale, index: number): Invoice {
  const seller = r.pick(locale.companies);
  let buyer = r.pick(locale.companies);
  while (buyer === seller) buyer = r.pick(locale.companies);

  const lineItems = Array.from({ length: r.int(1, 5) }, () => {
    const [description, unitPrice] = r.pick(locale.products);
    const quantity = r.int(1, 8);
    return { description, quantity, unit_price: unitPrice, amount: roundMoney(quantity * unitPrice) };
  });
  const subtotal = roundMoney(lineItems.reduce((s, i) => s + i.amount, 0));
  const tax = roundMoney(subtotal * locale.taxRate);
  const issueDate = randomIsoDate(r);

  return {
    invoice_number: locale.language === "es" ? `FE-${String(1000 + index).padStart(6, "0")}` : `INV-2026-${String(index + 1).padStart(4, "0")}`,
    issue_date: issueDate,
    due_date: r.next() < 0.8 ? addDays(issueDate, 30) : null,
    currency: locale.currency,
    seller: { name: seller, tax_id: locale.taxId(r) },
    buyer: { name: buyer, tax_id: r.next() < 0.85 ? locale.taxId(r) : null },
    line_items: lineItems,
    subtotal,
    tax,
    total: roundMoney(subtotal + tax),
  };
}

function makeReceipt(r: Random, locale: Locale): Receipt {
  const items = Array.from({ length: r.int(2, 6) }, () => {
    const [description, price] = r.pick(locale.products);
    // Receipts are small purchases: scale prices down.
    return { description, amount: roundMoney(locale.currency === "COP" ? Math.round(price / 100) * 10 : price / 10) };
  });
  return {
    merchant_name: r.pick(locale.companies),
    merchant_tax_id: r.next() < 0.7 ? locale.taxId(r) : null,
    date: randomIsoDate(r),
    currency: locale.currency,
    items,
    total: roundMoney(items.reduce((s, i) => s + i.amount, 0)),
    payment_method: r.pick(["cash", "card", "card", "transfer"] as const),
  };
}

// ---------------------------------------------------------------- rendering

class Writer {
  private y: number;
  constructor(private readonly page: PDFPage, private readonly font: PDFFont, private readonly bold: PDFFont) {
    this.y = page.getHeight() - 60;
  }
  line(text: string, options: { size?: number; bold?: boolean; x?: number; gap?: number } = {}) {
    const size = options.size ?? 10;
    this.page.drawText(text, { x: options.x ?? 50, y: this.y, size, font: options.bold ? this.bold : this.font, color: rgb(0.1, 0.1, 0.1) });
    this.y -= options.gap ?? size + 6;
  }
  row(cells: Array<[string, number]>, bold = false) {
    for (const [text, x] of cells) {
      this.page.drawText(text, { x, y: this.y, size: 9, font: bold ? this.bold : this.font });
    }
    this.y -= 15;
  }
  space(amount = 10) {
    this.y -= amount;
  }
}

async function newDocument() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, writer: new Writer(page, font, bold) };
}

async function renderInvoice(data: Invoice, locale: Locale): Promise<Uint8Array> {
  const es = locale.language === "es";
  const { doc, writer: w } = await newDocument();
  const taxLabel = es ? "NIT" : "EIN";

  w.line(data.seller.name, { size: 16, bold: true });
  w.line(`${taxLabel}: ${data.seller.tax_id}`);
  w.space();
  w.line(es ? "FACTURA ELECTRÓNICA DE VENTA" : "INVOICE", { size: 14, bold: true });
  w.line(`${es ? "No." : "Invoice #"} ${data.invoice_number}`);
  w.line(`${es ? "Fecha de expedición" : "Issue date"}: ${locale.formatDate(data.issue_date)}`);
  if (data.due_date) w.line(`${es ? "Fecha de vencimiento" : "Due date"}: ${locale.formatDate(data.due_date)}`);
  w.space();
  w.line(es ? "Cliente" : "Bill to", { bold: true });
  w.line(data.buyer.name);
  if (data.buyer.tax_id) w.line(`${taxLabel}: ${data.buyer.tax_id}`);
  w.space(14);

  w.row([[es ? "Descripción" : "Description", 50], [es ? "Cant." : "Qty", 300], [es ? "Valor unitario" : "Unit price", 350], [es ? "Total" : "Amount", 470]], true);
  for (const item of data.line_items) {
    w.row([[item.description, 50], [String(item.quantity), 300], [locale.formatMoney(item.unit_price), 350], [locale.formatMoney(item.amount), 470]]);
  }
  w.space(10);
  w.row([["Subtotal", 350], [locale.formatMoney(data.subtotal), 470]]);
  w.row([[es ? `IVA ${Math.round(locale.taxRate * 100)}%` : `Sales tax ${(locale.taxRate * 100).toFixed(2)}%`, 350], [locale.formatMoney(data.tax ?? 0), 470]]);
  w.row([[es ? "TOTAL A PAGAR" : "TOTAL DUE", 350], [locale.formatMoney(data.total), 470]], true);
  w.space(20);
  w.line(es ? "Documento generado sintéticamente para pruebas." : "Synthetic document generated for testing.", { size: 8 });

  return doc.save();
}

async function renderReceipt(data: Receipt, locale: Locale): Promise<Uint8Array> {
  const es = locale.language === "es";
  const { doc, writer: w } = await newDocument();
  const [y, m, d] = splitIso(data.date);
  const printedDate = es ? `${d} de ${MONTHS_ES[m - 1]} de ${y}` : `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}/${y}`;

  w.line(data.merchant_name, { size: 14, bold: true });
  if (data.merchant_tax_id) w.line(`${es ? "NIT" : "Tax ID"}: ${data.merchant_tax_id}`);
  w.line(es ? "Tiquete de compra" : "Sales receipt");
  w.line(`${es ? "Fecha" : "Date"}: ${printedDate}`);
  w.space();
  for (const item of data.items) {
    w.row([[item.description, 50], [locale.formatMoney(item.amount), 400]]);
  }
  w.space(6);
  w.row([["TOTAL", 50], [locale.formatMoney(data.total), 400]], true);
  const payment: Record<string, [string, string]> = {
    cash: ["Efectivo", "Cash"],
    card: ["Tarjeta débito", "Visa ending 4821"],
    transfer: ["Transferencia Nequi", "Bank transfer"],
  };
  if (data.payment_method) {
    const label = payment[data.payment_method] ?? ["Otro", "Other"];
    w.row([[`${es ? "Medio de pago" : "Paid with"}: ${es ? label[0] : label[1]}`, 50]]);
  }
  w.space(10);
  w.line(es ? "¡Gracias por su compra!" : "Thank you for your purchase!", { size: 9 });

  return doc.save();
}

async function renderOther(r: Random, index: number): Promise<Uint8Array> {
  const { doc, writer: w } = await newDocument();
  const variant = index % 2;
  if (variant === 0) {
    w.line("Acta de reunión de comité", { size: 14, bold: true });
    w.line(`Fecha: ${r.int(1, 28)}/0${r.int(1, 9)}/2026`);
    w.space();
    w.line("Asistentes: equipo de producto y equipo de datos.");
    w.line("1. Se revisó el avance del tablero de indicadores.");
    w.line("2. Se acordó migrar los reportes mensuales al nuevo formato.");
    w.line("3. Próxima reunión en dos semanas.");
  } else {
    w.line("Meeting notes - quarterly planning", { size: 14, bold: true });
    w.space();
    w.line("- Hiring plan for the data team was approved.");
    w.line("- Q3 roadmap: search improvements and onboarding flow.");
    w.line("- Action item: share the draft budget by Friday.");
  }
  return doc.save();
}

// ---------------------------------------------------------------- main

/** Writes `count` invoices, `count` receipts and a few other documents to `outDir`. Returns the number of files. */
export async function generateSamples(outDir: string, count: number, seed: number): Promise<number> {
  const r = createRandom(seed);
  fs.mkdirSync(outDir, { recursive: true });

  const write = (name: string, pdf: Uint8Array, documentType: string, data: unknown) => {
    fs.writeFileSync(path.join(outDir, `${name}.pdf`), pdf);
    fs.writeFileSync(path.join(outDir, `${name}.expected.json`), JSON.stringify({ documentType, data }, null, 2) + "\n");
  };

  for (let i = 0; i < count; i++) {
    const locale = i % 2 === 0 ? COLOMBIA : USA;
    const inv = makeInvoice(r, locale, i);
    // Ground truth holds normalized values: that is what the pipeline must output.
    const invTruth: Invoice = {
      ...inv,
      seller: { ...inv.seller, tax_id: normalizeId(inv.seller.tax_id) },
      buyer: { ...inv.buyer, tax_id: normalizeId(inv.buyer.tax_id) },
    };
    write(`invoice-${String(i + 1).padStart(2, "0")}`, await renderInvoice(inv, locale), "invoice", invTruth);

    const rec = makeReceipt(r, locale);
    const recTruth: Receipt = { ...rec, merchant_tax_id: normalizeId(rec.merchant_tax_id) };
    write(`receipt-${String(i + 1).padStart(2, "0")}`, await renderReceipt(rec, locale), "receipt", recTruth);
  }

  const others = Math.max(1, Math.floor(count / 3));
  for (let i = 0; i < others; i++) {
    write(`other-${String(i + 1).padStart(2, "0")}`, await renderOther(r, i), "unknown", null);
  }
  return count * 2 + others;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      count: { type: "string", default: "6" },
      seed: { type: "string", default: "42" },
      out: { type: "string", default: path.join("samples", "synthetic") },
    },
  });
  const written = await generateSamples(values.out, Number(values.count), Number(values.seed));
  console.log(`Wrote ${written} documents with ground truth to ${values.out}`);
}

// Run only when executed directly, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
