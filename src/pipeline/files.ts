import fs from "node:fs";
import path from "node:path";
import type { FileInput, MediaType } from "../llm/types.js";

const MEDIA_TYPES: Record<string, MediaType> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

export function isSupportedFile(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() in MEDIA_TYPES;
}

/** Media type for a file name, or undefined when the extension is not supported. */
export function mediaTypeFor(fileName: string): MediaType | undefined {
  return MEDIA_TYPES[path.extname(fileName).toLowerCase()];
}

/** Resolves a file or a folder (non-recursive) to the supported files in it, sorted. */
export function listInputFiles(inputPath: string): string[] {
  const stat = fs.statSync(inputPath);
  if (stat.isFile()) {
    if (!isSupportedFile(inputPath)) {
      throw new Error(`Unsupported file type: ${inputPath}`);
    }
    return [inputPath];
  }
  return fs
    .readdirSync(inputPath)
    .filter(isSupportedFile)
    .sort()
    .map((name) => path.join(inputPath, name));
}

export function readInputFile(filePath: string): FileInput {
  const mediaType = MEDIA_TYPES[path.extname(filePath).toLowerCase()];
  if (!mediaType) {
    throw new Error(`Unsupported file type: ${filePath}`);
  }
  return {
    name: path.basename(filePath),
    mediaType,
    bytes: new Uint8Array(fs.readFileSync(filePath)),
  };
}
