import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadServerEnv } from "../../packages/config/src/env";
import { canTransition } from "../../packages/solana/src/lifecycle";

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    if (["node_modules", ".next", "__fixtures__"].includes(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(f) && !/\.test\.ts$/.test(f)) out.push(p);
  }
  return out;
}
const SOURCES = [...walk("packages"), ...walk("apps/web/src")];

describe("execution safety gates", () => {
  it("refuses to boot with mainnet broadcast or autonomous execution enabled", () => {
    expect(() => loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true" })).toThrow();
    expect(() => loadServerEnv({ AUTONOMOUS_EXECUTION_ENABLED: "true" })).toThrow();
    expect(() => loadServerEnv({})).not.toThrow();
  });

  it("contains no transaction send / sign code paths", () => {
    const forbidden = [/\bsendTransaction\s*\(/, /\bsendRawTransaction\b/, /\bsignTransaction\s*\(/, /\bsignAllTransactions\s*\(/, /swap\/v2\/execute['"`]/, /\bKeypair\.from/];
    const hits = SOURCES.flatMap((f) => {
      const src = readFileSync(f, "utf8");
      return forbidden.filter((re) => re.test(src)).map((re) => `${f}: ${re}`);
    });
    expect(hits).toEqual([]);
  });

  it("the send route only ever returns 403", () => {
    const src = readFileSync("apps/web/src/app/api/v1/transactions/send/route.ts", "utf8");
    expect(src).toContain("BROADCAST_DISABLED");
    expect(src).toMatch(/status:\s*403/);
    expect(src).not.toMatch(/fetch\(|rpc\(/);
  });

  it("an UNKNOWN execution can never be retried into SUBMITTED", () => {
    expect(canTransition("UNKNOWN", "SUBMITTED")).toBe(false);
  });
});

describe("secret hygiene", () => {
  it("no .env files (other than .env.example) are tracked by git", () => {
    const tracked = execSync("git ls-files", { encoding: "utf8" }).split("\n");
    expect(tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });

  it("client components never read server-only env vars", () => {
    const client = SOURCES.filter((f) => f.startsWith("apps/web/src") && readFileSync(f, "utf8").startsWith('"use client"'));
    const leaks = client.filter((f) => /process\.env\.(?!NEXT_PUBLIC_)/.test(readFileSync(f, "utf8")));
    expect(leaks).toEqual([]);
  });

  it("no provider API key literals are committed", () => {
    const hits = SOURCES.filter((f) => /CG-[A-Za-z0-9]{20,}|x-api-key['"]?\s*:\s*['"][A-Za-z0-9-]{16,}/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
