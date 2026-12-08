import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * AXIOR Intelligence must be strictly read-only: no module reachable from an intelligence entry point
 * (packages/intelligence, server/intel, /api/v1/intelligence, components/intel) may import transaction
 * building, signing, sending or simulation code. This walks the real static import graph.
 */
const ROOT = resolve(__dirname, "../..");
const ENTRY_DIRS = ["packages/intelligence/src", "packages/babygecko/src", "apps/web/src/components/babygecko", "apps/web/src/server/intel", "apps/web/src/app/api/v1/intelligence", "apps/web/src/components/intel", "apps/web/src/app/intelligence", "apps/web/src/app/api/cron"];
const FORBIDDEN_FILES = [
  "packages/solana/src/index.ts", "packages/solana/src/lifecycle.ts", "packages/solana/src/assemble.ts", "packages/solana/src/fork.ts", "packages/solana/src/jupiter.ts", "packages/solana/src/rpc.ts",
  "packages/lending/src/index.ts", "packages/lending/src/jupiter-lend.ts",
  "apps/web/src/server/execution.ts", "apps/web/src/server/jupiter.ts", "apps/web/src/server/perps.ts", "apps/web/src/server/lending.ts", "apps/web/src/server/rwa-intel.ts",
  "apps/web/src/components/trade/LiveExecution.tsx", "apps/web/src/components/WalletButton.tsx",
];
// wallet-adapter-react is allowed for reading the connected public key; the token scan below forbids any sign/send call.
const FORBIDDEN_NPM = [/^@solana\/wallet-adapter-(base|wallets|phantom)/, /^@jup-ag\//, /^@anchor-lang\//];
const FORBIDDEN_TOKENS = [/\bsendTransaction\b/, /\bsendRawTransaction\b/, /\bsignTransaction\b/, /\bsignAllTransactions\b/, /\bsignMessage\b/, /\bKeypair\b/, /\bsecretKey\b/, /\bsimulateTransaction\b/, /\bprepareSwap\b/, /\/api\/v1\/(execution|transactions|lending\/prepare|perps\/prepare)/];

function walk(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).flatMap((f) => { const p = join(abs, f); return statSync(p).isDirectory() ? walk(join(dir, f)) : /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) && !f.endsWith("fixtures.ts") ? [p] : []; });
}
function resolveImport(from: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else if (spec.startsWith("@/")) base = join(ROOT, "apps/web/src", spec.slice(2));
  else if (spec.startsWith("@axior/")) {
    const [, pkg, ...rest] = spec.split("/");
    const pj = JSON.parse(readFileSync(join(ROOT, "packages", pkg!, "package.json"), "utf8")) as { exports?: Record<string, string> };
    const sub = rest.length ? `./${rest.join("/")}` : ".";
    const target = pj.exports?.[sub];
    if (!target) throw new Error(`${spec} is not an exported entry of @axior/${pkg}`);
    return join(ROOT, "packages", pkg!, target);
  } else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}
const IMPORT_RE = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

describe("intelligence modules cannot reach transaction paths", () => {
  const entries = ENTRY_DIRS.flatMap(walk);
  it("has entry points", () => expect(entries.length).toBeGreaterThan(3));
  it("static import graph contains no signing/sending/simulation code", () => {
    const seen = new Set<string>();
    const stack = entries.map((e) => ({ file: e, chain: [e.replace(ROOT + "/", "")] }));
    const violations: string[] = [];
    while (stack.length) {
      const { file, chain } = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const rel = file.replace(ROOT + "/", "");
      if (FORBIDDEN_FILES.includes(rel)) { violations.push(`forbidden module ${rel} via ${chain.join(" → ")}`); continue; }
      const src = readFileSync(file, "utf8");
      if (!rel.startsWith("packages/solana/src/read.ts")) for (const t of FORBIDDEN_TOKENS) if (t.test(src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))) violations.push(`${rel} contains ${t} via ${chain.join(" → ")}`);
      for (const m of src.matchAll(IMPORT_RE)) {
        const spec = (m[1] ?? m[2])!;
        if (/^(import|export)\s+type\s/.test(m[0])) continue; // type-only imports are erased at compile time
        if (FORBIDDEN_NPM.some((r) => r.test(spec))) { violations.push(`${rel} imports ${spec}`); continue; }
        const r = resolveImport(file, spec);
        if (r) stack.push({ file: r, chain: [...chain, r.replace(ROOT + "/", "")] });
      }
    }
    expect(violations).toEqual([]);
    expect(seen.size).toBeGreaterThan(entries.length);
  });
  it("the read-only RPC surface refuses non-query methods at runtime", async () => {
    const { readRpc } = await import("../../packages/solana/src/read");
    await expect(readRpc("http://127.0.0.1:1", "sendTransaction" as never)).rejects.toThrow(/not read-only/);
  });
});
