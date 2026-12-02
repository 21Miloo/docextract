import { defineDocumentType, loadPrompt } from "../../core/documentType.js";
import {
  normalizeCurrency,
  normalizeId,
  normalizeText,
  roundMoney,
  sameAmount,
  toIsoDate,
} from "../../core/normalize.js";
import { InvoiceSchema, type Invoice } from "./schema.js";

export const invoice = defineDocumentType({
  id: "invoice",
  description:
    "Commercial invoice or sales invoice (factura de venta): a seller bills a buyer for goods or services, with line items, tax and a total payable.",
  prompt: loadPrompt(import.meta.url, "prompt.md"),
  schema: InvoiceSchema,

  normalize: (data: Invoice): Invoice => ({
    ...data,
    invoice_number: normalizeId(data.invoice_number),
    issue_date: toIsoDate(data.issue_date),
    due_date: data.due_date === null ? null : toIsoDate(data.due_date),
    currency: normalizeCurrency(data.currency),
    seller: { name: normalizeText(data.seller.name), tax_id: normalizeId(data.seller.tax_id) },
    buyer: { name: normalizeText(data.buyer.name), tax_id: normalizeId(data.buyer.tax_id) },
    line_items: data.line_items.map((item) => ({
      description: normalizeText(item.description),
      quantity: item.quantity,
      unit_price: roundMoney(item.unit_price),
      amount: roundMoney(item.amount),
    })),
    subtotal: roundMoney(data.subtotal),
    tax: roundMoney(data.tax),
    total: roundMoney(data.total),
  }),

  validate: (data: Invoice): string[] => {
    const warnings: string[] = [];
    for (const [field, value] of [["issue_date", data.issue_date], ["due_date", data.due_date]] as const) {
      if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        warnings.push(`${field} is not an unambiguous date: "${value}"`);
      }
    }
    const linesTotal = data.line_items.reduce((sum, item) => sum + item.amount, 0);
    if (data.line_items.length > 0 && !sameAmount(linesTotal, data.subtotal)) {
      warnings.push(`line items add up to ${roundMoney(linesTotal)} but subtotal is ${data.subtotal}`);
    }
    const expectedTotal = data.subtotal + (data.tax ?? 0);
    if (!sameAmount(expectedTotal, data.total)) {
      warnings.push(`subtotal + tax = ${roundMoney(expectedTotal)} but total is ${data.total}`);
    }
    return warnings;
  },
});
