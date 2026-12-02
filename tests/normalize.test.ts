import { describe, expect, it } from "vitest";
import {
  isAmbiguousNumericDate,
  normalizeDate,
  normalizeId,
  roundMoney,
  sameAmount,
  toIsoDate,
} from "../src/core/normalize.js";

describe("normalizeDate", () => {
  it.each([
    ["2026-03-15", "2026-03-15"],
    ["15/03/2026", "2026-03-15"],
    ["15-03-26", "2026-03-15"],
    ["03/15/2026", "2026-03-15"], // month-first only when day-first is impossible
    ["March 15, 2026", "2026-03-15"],
    ["15 Mar 2026", "2026-03-15"],
    ["6 de julio de 2026", "2026-07-06"],
    ["1 sept. 2026", "2026-09-01"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeDate(input)).toBe(expected);
  });

  it("parses ambiguous numeric dates day-first when asked directly", () => {
    expect(normalizeDate("04/05/2026")).toBe("2026-05-04");
  });

  it("returns null instead of inventing a date", () => {
    expect(normalizeDate("31/02/2026")).toBeNull();
    expect(normalizeDate("not a date")).toBeNull();
    expect(normalizeDate("")).toBeNull();
    expect(normalizeDate(null)).toBeNull();
  });
});

describe("toIsoDate", () => {
  it("normalizes unambiguous dates", () => {
    expect(toIsoDate("2026-03-15")).toBe("2026-03-15");
    expect(toIsoDate("15/03/2026")).toBe("2026-03-15");
    expect(toIsoDate("March 5, 2026")).toBe("2026-03-05");
  });

  it("leaves day/month-ambiguous dates untouched so validation flags them", () => {
    expect(isAmbiguousNumericDate("03/05/2026")).toBe(true);
    expect(isAmbiguousNumericDate("05/05/2026")).toBe(false);
    expect(toIsoDate("03/05/2026")).toBe("03/05/2026");
  });
});

describe("normalizeId", () => {
  it("removes dots and spaces, keeps dashes, upper-cases letters", () => {
    expect(normalizeId("900.123.456 - 7")).toBe("900123456-7");
    expect(normalizeId("aa 1234567")).toBe("AA1234567");
    expect(normalizeId(null)).toBeNull();
  });
});

describe("money", () => {
  it("rounds to cents", () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
  });

  it("compares amounts to the cent", () => {
    expect(sameAmount(100, 100.01)).toBe(true);
    expect(sameAmount(100, 100.02)).toBe(false);
  });
});
