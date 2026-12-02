import { z } from "zod";

export const ReceiptSchema = z.object({
  merchant_name: z.string(),
  merchant_tax_id: z.string().nullable().describe("Merchant tax id as printed, or null"),
  date: z.string().describe("Purchase date, YYYY-MM-DD"),
  currency: z.string().describe("ISO 4217 code"),
  items: z.array(
    z.object({
      description: z.string(),
      amount: z.number(),
    }),
  ),
  total: z.number(),
  payment_method: z.enum(["cash", "card", "transfer", "other"]).nullable(),
});

export type Receipt = z.infer<typeof ReceiptSchema>;
