import { PDFDocument } from "pdf-lib";

export interface PageWindow {
  bytes: Uint8Array;
  totalPages: number | null;
  trimmed: boolean;
}

/**
 * Returns a PDF with only the first `limit` pages, for the classifier.
 *
 * A document's type is decided on its first pages, so sending a 100-page PDF
 * to get one label back is wasted input tokens. Only classification uses
 * this; extraction always receives the whole document.
 *
 * Any failure (encrypted, malformed, odd fonts) returns the original bytes:
 * trimming is an optimization and must never break the pipeline.
 */
export async function firstPages(bytes: Uint8Array, limit: number): Promise<PageWindow> {
  if (limit <= 0) return { bytes, totalPages: null, trimmed: false };

  try {
    const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const totalPages = source.getPageCount();
    if (totalPages <= limit) return { bytes, totalPages, trimmed: false };

    const target = await PDFDocument.create();
    const pages = await target.copyPages(source, [...Array(limit).keys()]);
    pages.forEach((page) => target.addPage(page));
    return { bytes: await target.save(), totalPages, trimmed: true };
  } catch {
    return { bytes, totalPages: null, trimmed: false };
  }
}
