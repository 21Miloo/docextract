import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface Cache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
}

/**
 * Builds a cache key from everything that can change a model's answer.
 *
 * The key covers the file bytes *and* the configuration (model, effort,
 * prompt text, output schema). Editing a prompt therefore invalidates only
 * the entries it affects, and a stale answer can never be served for a new
 * prompt.
 */
export function cacheKey(...parts: unknown[]): string {
  const hash = crypto.createHash("sha256");
  for (const part of parts) {
    if (part instanceof Uint8Array) {
      hash.update(part);
    } else {
      hash.update(typeof part === "string" ? part : JSON.stringify(part));
    }
    hash.update("\u0000");
  }
  return hash.digest("hex");
}

/** One JSON file per entry, sharded by the first two hex chars of the key. */
export class FileCache implements Cache {
  constructor(private readonly dir: string) {}

  private pathFor(key: string): string {
    return path.join(this.dir, key.slice(0, 2), `${key}.json`);
  }

  get<T>(key: string): T | undefined {
    try {
      return JSON.parse(fs.readFileSync(this.pathFor(key), "utf-8")) as T;
    } catch {
      return undefined;
    }
  }

  set<T>(key: string, value: T): void {
    const file = this.pathFor(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write then rename, so a crash mid-write never leaves a corrupt entry.
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, file);
  }
}

export class MemoryCache implements Cache {
  private readonly entries = new Map<string, string>();

  get<T>(key: string): T | undefined {
    const raw = this.entries.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  set<T>(key: string, value: T): void {
    this.entries.set(key, JSON.stringify(value));
  }
}

/** Disables caching without special cases in the pipeline. */
export class NoCache implements Cache {
  get<T>(): T | undefined {
    return undefined;
  }
  set(): void {}
}
