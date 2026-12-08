import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** BabyGecko UI may only read: GET calls to read-only endpoints, no POST/PUT/DELETE, no mutation endpoints, no LLM keys. */
const ROOT = resolve(__dirname, "../..");
const DIRS = ["apps/web/src/components/babygecko", "packages/babygecko/src"];
const files = (d: string): string[] => { const a = join(ROOT, d); if (!existsSync(a)) return []; return readdirSync(a).flatMap((f) => { const p = join(a, f); return statSync(p).isDirectory() ? files(join(d, f)) : /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") ? [p] : []; }); };

describe("BabyGecko read-only boundary", () => {
  const all = DIRS.flatMap(files);
  it("has files", () => expect(all.length).toBeGreaterThan(4));
  for (const f of all) {
    const src = readFileSync(f, "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    it(`${f.replace(ROOT + "/", "")} never mutates`, () => {
      expect(src).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)["']/);
      expect(src).not.toMatch(/\/api\/v1\/(execution|transactions|lending\/prepare|perps\/prepare|qa\/)/);
      expect(src).not.toMatch(/\b(signTransaction|sendTransaction|signAllTransactions|signMessage)\b/);
      expect(src).not.toMatch(/\b(updateDemo|resetDemo|setMode)\s*\(/);
      expect(src).not.toMatch(/useAiKeys|ai-keys|apiKey/);
    });
  }
});
