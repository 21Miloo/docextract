import { z } from "zod";

const Party = z.object({
  name: z.string().describe("Legal or trade name, as printed"),
  tax_id: z.string().nullable().describe("Tax identification number (NIT, RUT, VAT, EIN...) as printed, or null"),
});

const LineItem = z.object({
  description: z.string(),
  quantity: z.number(),
  unit_price: z.number(),
  amount: z.number().describe("Line total before tax"),
});

export const InvoiceSchema = z.object({
  invoice_number: z.string(),
  issue_date: z.string().describe("Issue date, YYYY-MM-DD"),
  due_date: z.string().nullable().describe("Due date, YYYY-MM-DD, or null"),
  currency: z.string().describe("ISO 4217 code, e.g. COP, USD, EUR"),
  seller: Party,
  buyer: Party,
  line_items: z.array(LineItem),
  subtotal: z.number(),
  tax: z.number().nullable().describe("Total tax amount, or null if none is shown"),
  total: z.number(),
});

export type Invoice = z.infer<typeof InvoiceSchema>;
