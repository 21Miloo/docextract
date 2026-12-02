export interface FieldResult {
  path: string;
  expected: unknown;
  actual: unknown;
  match: boolean;
}

export interface Comparison {
  fields: FieldResult[];
  matched: number;
  total: number;
  /** matched / total, or 1 when there is nothing to compare. */
  accuracy: number;
}

type Leaf = string | number | boolean | null;

/**
 * Flattens nested data to `path -> leaf` pairs:
 * `{ seller: { name: "A" }, items: [{ amount: 1 }] }` ->
 * `seller.name = "A"`, `items[0].amount = 1`.
 * An empty array flattens to a single `path = []` entry so it is still compared.
 */
export function flatten(value: unknown, prefix = ""): Map<string, Leaf | "[]"> {
  const out = new Map<string, Leaf | "[]">();
  const visit = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      if (node.length === 0) out.set(path, "[]");
      node.forEach((item, i) => visit(item, `${path}[${i}]`));
    } else if (node !== null && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        visit(child, path ? `${path}.${key}` : key);
      }
    } else {
      out.set(path, (node ?? null) as Leaf);
    }
  };
  visit(value, prefix);
  return out;
}

/**
 * Field equality used for scoring:
 * - numbers match within half a cent (money)
 * - strings match case- and whitespace-insensitively
 * - null only matches null (a missing value is an error, not a match)
 */
export function valuesMatch(expected: unknown, actual: unknown): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (typeof expected === "number" && typeof actual === "number") {
    return Math.abs(expected - actual) < 0.005;
  }
  if (typeof expected === "string" && typeof actual === "string") {
    const clean = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    return clean(expected) === clean(actual);
  }
  return expected === actual;
}

/**
 * Compares extracted data with the ground truth field by field.
 * Every field in the ground truth counts; extra fields in the output that the
 * ground truth does not have are reported as mismatches too (hallucinated
 * array items show up here).
 */
export function compare(expected: unknown, actual: unknown): Comparison {
  const exp = flatten(expected);
  const act = flatten(actual ?? {});
  const paths = [...new Set([...exp.keys(), ...act.keys()])].sort();

  const fields = paths.map((path) => {
    const e = exp.has(path) ? exp.get(path) : undefined;
    const a = act.has(path) ? act.get(path) : undefined;
    const match = exp.has(path) && act.has(path) && valuesMatch(e, a);
    return { path, expected: e, actual: a, match };
  });

  const matched = fields.filter((f) => f.match).length;
  return { fields, matched, total: fields.length, accuracy: fields.length ? matched / fields.length : 1 };
}

/** `line_items[3].amount` -> `line_items[].amount`, to aggregate errors across documents. */
export function genericPath(path: string): string {
  return path.replace(/\[\d+\]/g, "[]");
}
