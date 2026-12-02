import { describe, expect, it } from "vitest";
import { compare, flatten, genericPath } from "../src/eval/compare.js";

describe("flatten", () => {
  it("produces dotted and indexed paths", () => {
    const flat = flatten({ seller: { name: "A" }, items: [{ amount: 1 }], tags: [] });
    expect(Object.fromEntries(flat)).toEqual({ "seller.name": "A", "items[0].amount": 1, tags: "[]" });
  });
});

describe("compare", () => {
  const expected = { total: 100, seller: { name: "Acme S.A.S.", tax_id: null }, items: [{ amount: 50 }, { amount: 50 }] };

  it("scores a perfect match", () => {
    const result = compare(expected, structuredClone(expected));
    expect(result.accuracy).toBe(1);
  });

  it("ignores case and whitespace in strings and sub-cent float noise", () => {
    const result = compare(expected, { ...expected, total: 100.001, seller: { name: " acme  s.a.s. ", tax_id: null } });
    expect(result.accuracy).toBe(1);
  });

  it("counts wrong, missing and hallucinated fields", () => {
    const result = compare(expected, {
      total: 90,
      seller: { name: "Acme S.A.S.", tax_id: "123" },
      items: [{ amount: 50 }, { amount: 50 }, { amount: 10 }],
    });
    const failing = result.fields.filter((f) => !f.match).map((f) => f.path);
    expect(failing).toEqual(["items[2].amount", "seller.tax_id", "total"]);
    expect(result.total).toBe(6);
  });

  it("scores every expected field as missing when there is no output", () => {
    const result = compare(expected, {});
    expect(result.matched).toBe(0);
    expect(result.total).toBe(5);
  });
});

describe("genericPath", () => {
  it("collapses array indexes", () => {
    expect(genericPath("line_items[3].amount")).toBe("line_items[].amount");
  });
});
