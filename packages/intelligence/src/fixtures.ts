import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "__fixtures__");
/** Test-only loader for sanitized fixtures captured by scripts/capture-intel-fixtures.ts. */
export function fixture<T = unknown>(name: string): { capturedAt: string; endpoint?: string; data: T; error?: { code?: string; status?: number; message: string } } {
  return JSON.parse(readFileSync(resolve(DIR, name.includes("/") ? `${name}.json` : `cg/${name}.json`), "utf8"));
}
