/**
 * Deterministic normalizers.
 *
 * The model's job is to *read* the document. Stripping dots from a tax id,
 * upper-casing a currency code or rounding to cents is ordinary code: it is
 * cheaper, it never hallucinates and it can be unit tested.
 *
 * Dates are the exception that needs context: "03/05/2026" is 3 May in
 * Colombia and March 5 in the US. The model sees the country and language, so
 * prompts ask it for ISO dates; `normalizeDate` is the safety net for
 * unambiguous formats it may still return, and `isAmbiguousNumericDate` lets
 * callers flag the risky case.
 */

const MONTHS: Record<string, number> = {
  jan: 1, ene: 1, january: 1, enero: 1,
  feb: 2, february: 2, febrero: 2,
  mar: 3, march: 3, marzo: 3,
  apr: 4, abr: 4, april: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, junio: 6,
  jul: 7, july: 7, julio: 7,
  aug: 8, ago: 8, august: 8, agosto: 8,
  sep: 9, sept: 9, set: 9, september: 9, septiembre: 9, setiembre: 9,
  oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11,
  dec: 12, dic: 12, december: 12, diciembre: 12,
};

function isoOrNull(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null; // e.g. 31 Feb
  return `${year.toString().padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function expandYear(year: number): number {
  if (year >= 100) return year;
  return year < 70 ? 2000 + year : 1900 + year;
}

/**
 * Converts common printed date formats to ISO 8601 (YYYY-MM-DD).
 *
 * Numeric dates are read day-first (dd/mm/yyyy), the convention in most of
 * the world, unless the first part cannot be a day (> 12 is a day, so it is
 * unambiguous) or the string is already ISO. Returns null when the input
 * cannot be parsed, so a bad date never silently becomes a wrong one.
 */
export function normalizeDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim().toLowerCase();
  if (!text) return null;

  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) return isoOrNull(Number(match[1]), Number(match[2]), Number(match[3]));

  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (match) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    const year = expandYear(Number(match[3]));
    // Day-first by default; fall back to month-first only when day-first is impossible.
    return isoOrNull(year, b, a) ?? isoOrNull(year, a, b);
  }

  // "15 Mar 2026", "15 de marzo de 2026", "March 15, 2026"
  const words = text.replace(/[,.]/g, " ").replace(/\bde(l)?\b/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 3) {
    const [w1, w2, w3] = words as [string, string, string];
    if (/^\d{1,2}$/.test(w1) && MONTHS[w2] && /^\d{2,4}$/.test(w3)) {
      return isoOrNull(expandYear(Number(w3)), MONTHS[w2], Number(w1));
    }
    if (MONTHS[w1] && /^\d{1,2}$/.test(w2) && /^\d{2,4}$/.test(w3)) {
      return isoOrNull(expandYear(Number(w3)), MONTHS[w1], Number(w2));
    }
  }

  return null;
}

/** True for numeric dates like "03/05/2026" where day and month could be swapped. */
export function isAmbiguousNumericDate(value: string): boolean {
  const match = value.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/);
  return !!match && Number(match[1]) <= 12 && Number(match[2]) <= 12 && match[1] !== match[2];
}

/**
 * Normalizes a date field to ISO when that is safe. Ambiguous numeric dates
 * and unparseable values are returned untouched, so the type's `validate`
 * flags them instead of the pipeline guessing.
 */
export function toIsoDate(value: string): string {
  if (isAmbiguousNumericDate(value)) return value;
  return normalizeDate(value) ?? value;
}

/** Collapses whitespace and trims. Keeps the original casing. */
export function normalizeText(value: string): string;
export function normalizeText(value: string | null | undefined): string | null;
export function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text;
}

/**
 * Normalizes identification numbers (tax ids, invoice numbers):
 * removes spaces and dots, upper-cases letters, keeps dashes.
 * "900.123.456 - 7" -> "900123456-7"
 */
export function normalizeId(value: string): string;
export function normalizeId(value: string | null | undefined): string | null;
export function normalizeId(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const id = value.replace(/[\s.]/g, "").toUpperCase();
  return id || null;
}

/** ISO 4217 currency codes are upper-case three-letter strings. */
export function normalizeCurrency(value: string): string {
  return value.trim().toUpperCase();
}

/** Rounds money to cents without floating-point surprises like 0.1 + 0.2. */
export function roundMoney(value: number): number;
export function roundMoney(value: number | null): number | null;
export function roundMoney(value: number | null): number | null {
  if (value === null) return null;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** True when two amounts match to the cent. */
export function sameAmount(a: number, b: number, tolerance = 0.01): boolean {
  return Math.abs(a - b) <= tolerance + 1e-9;
}
