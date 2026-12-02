import { defineDocumentType, loadPrompt } from "../../core/documentType.js";
import {
  normalizeCurrency,
  normalizeId,
  normalizeText,
  roundMoney,
  sameAmount,
  toIsoDate,
} from "../../core/normalize.js";
import { ReceiptSchema, type Receipt } from "./schema.js";

export const receipt = defineDocumentType({
  id: "receipt",
  description:
    "Point-of-sale receipt or ticket (recibo, tiquete de compra) from a store, restaurant or service: items bought and the amount paid.",
  prompt: loadPrompt(import.meta.url, "prompt.md"),
  schema: ReceiptSchema,

  normalize: (data: Receipt): Receipt => ({
    ...data,
    merchant_name: normalizeText(data.merchant_name),
    merchant_tax_id: normalizeId(data.merchant_tax_id),
    date: toIsoDate(data.date),
    currency: normalizeCurrency(data.currency),
    items: data.items.map((item) => ({
      description: normalizeText(item.description),
      amount: roundMoney(item.amount),
    })),
    total: roundMoney(data.total),
  }),

  validate: (data: Receipt): string[] => {
    const warnings: string[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      warnings.push(`date is not an unambiguous date: "${data.date}"`);
    }
    const itemsTotal = data.items.reduce((sum, item) => sum + item.amount, 0);
    if (data.items.length > 0 && !sameAmount(itemsTotal, data.total)) {
      warnings.push(`items add up to ${roundMoney(itemsTotal)} but total is ${data.total}`);
    }
    return warnings;
  },
});
