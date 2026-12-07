import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Intelligence (research, analytics, radar, narratives, smart-money, AI) must stay read-only and must not be able to
 * bypass transaction security. These tests are structural (who can import / call what) so they keep protecting the
 * codebase as new Intelligence modules are added under any of the recognised names.
 */
function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (["node_modules", ".next", "__fixtures__", "dist"].includes(f)) continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(f)) out.push(p.split("\\").join("/"));
  }
  return out;
}
const ALL = [...walk("packages"), ...walk("apps/web/src"), ...walk("scripts")];
const NON_TEST = ALL.filter((f) => !/\.test\.tsx?$/.test(f));
const read = (f: string) => readFileSync(f, "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Path segments that identify read-only research / intelligence code (current and planned names). */
const INTELLIGENCE = /(^|\/)(intelligence|analytics|research|radar|narratives?|insights?|smart-?money|sentiment|news|risk|holders|derivatives-intel|portfolio-intel|ai)(\/|\.|-)/i;
const intelligenceFiles = NON_TEST.filter((f) => INTELLIGENCE.test(relative(".", f)) && !f.includes("server/qa/") && !f.startsWith("scripts/"));

describe("QA gate and broadcaster have no import path from Intelligence", () => {
  const QA_IMPORT = /from\s+["'][^"']*\/qa(\/[a-z-]+)?["']|from\s+["'][^"']*server\/qa[^"']*["']|import\(\s*["'][^"']*\/qa(\/[^"']*)?["']\s*\)/;
  const ALLOWED_IMPORTERS = new Set([
    "apps/web/src/server/execution.ts", // evaluate only (qa/service)
    "apps/web/src/server/lending.ts", // evaluate only (qa/service)
    "apps/web/src/server/live/policy.ts", // pure valuation helpers (qa/gate notionalMicro, qa/pricing); no gate state
    "apps/web/src/app/api/v1/qa/status/route.ts",
    "apps/web/src/app/api/v1/qa/kill/route.ts",
    "apps/web/src/app/api/v1/qa/submit/route.ts",
    "scripts/qa-ledger.ts",
  ]);
  it("only the execution/lending preparers, the live valuation helper, the three QA routes and the owner CLI import the QA modules", () => {
    const importers = NON_TEST.filter((f) => !f.startsWith("apps/web/src/server/qa/") && QA_IMPORT.test(stripComments(read(f))));
    expect(importers.sort()).toEqual([...ALLOWED_IMPORTERS].sort());
  });
  it("send.ts is imported only by execute.ts, and execute.ts only by the submit route", () => {
    const importing = (name: string) => NON_TEST.filter((f) => new RegExp(`from\\s+["'][^"']*/${name}["']`).test(stripComments(read(f)))).sort();
    // qa/send is imported only by qa/execute; live/send (the public broadcaster) only by the execution submit route.
    const importingPath = (re: RegExp) => NON_TEST.filter((f) => re.test(stripComments(read(f)))).sort();
    expect(importingPath(/from\s+["'](\.\/|[^"']*\/qa\/)send["']/)).toEqual(["apps/web/src/server/qa/execute.ts"]);
    expect(importingPath(/from\s+["'][^"']*live\/send["']/)).toEqual(["apps/web/src/app/api/v1/execution/submit/route.ts"]);
    expect(importing("execute").filter((f) => f.includes("/qa/") === false || f.endsWith("route.ts"))).toEqual(["apps/web/src/app/api/v1/qa/submit/route.ts"]);
  });
  it("no client component imports server code or the QA modules", () => {
    const client = NON_TEST.filter((f) => /^\s*["']use client["']/.test(read(f)));
    expect(client.length).toBeGreaterThan(10);
    for (const f of client) expect(stripComments(read(f)), f).not.toMatch(/server\/(qa|execution|lending|perps|live)/);
  });
});

describe("Intelligence code is read-only", () => {
  it("recognises the existing intelligence surface (guards against the matcher silently matching nothing)", () => {
    expect(NON_TEST.some((f) => INTELLIGENCE.test(f) && f.includes("intelligence"))).toBe(true);
  });
  const FORBIDDEN_SYMBOLS = /\b(liveBroadcastMainnet|issueTicket|verifyTicket|evaluateLive|qaExecute|qaBroadcastMainnet|qaGate|QaGate|engageKill|forkSendTransaction|validateSignedAgainstPrepared|prepareSwap|prepareLending|preparePerpIncrease|putPrepared|getPrepared|signTransaction|signAllTransactions|signMessage|sendTransaction|sendRawTransaction|VersionedTransaction|Keypair)\b/;
  const FORBIDDEN_ENDPOINTS = /\/api\/v1\/(qa|execution|transactions\/send|lending\/prepare|perps\/prepare)/;
  const FORBIDDEN_IMPORTS = /from\s+["'][^"']*(server\/(execution|lending|perps|qa|live)|\/qa\/|\/live\/)[^"']*["']/;
  it("no signing, sending, preparing or QA symbol, endpoint or module appears in Intelligence files", () => {
    for (const f of intelligenceFiles) {
      const src = stripComments(read(f));
      expect(src, `${f} symbol`).not.toMatch(FORBIDDEN_SYMBOLS);
      expect(src, `${f} endpoint`).not.toMatch(FORBIDDEN_ENDPOINTS);
      expect(src, `${f} import`).not.toMatch(FORBIDDEN_IMPORTS);
    }
  });
  it("Intelligence files do not use the wallet signer hooks and never construct POSTs to execution routes", () => {
    for (const f of intelligenceFiles) {
      const src = stripComments(read(f));
      expect(src, f).not.toMatch(/useWallet\s*\(\s*\)[\s\S]{0,200}sign|wallet\.adapter/);
      expect(src, f).not.toMatch(/method:\s*["']POST["'][\s\S]{0,200}\/api\/v1\/(execution|qa|lending|perps)/);
    }
  });
});

describe("the QA surface fails closed", () => {
  it("the QA submit route answers 404 before touching any prepared transaction unless QA mode is on", () => {
    const src = read("apps/web/src/app/api/v1/qa/submit/route.ts");
    expect(src.indexOf("!gate.cfg.enabled")).toBeGreaterThan(-1);
    expect(src.indexOf("!gate.cfg.enabled")).toBeLessThan(src.indexOf("getPrepared("));
    expect(src).toMatch(/status: 404/);
  });
  it("the general submit route never reaches the QA gate (QA does not widen it); mainnet goes only through the live broadcaster", () => {
    const src = read("apps/web/src/app/api/v1/execution/submit/route.ts");
    expect(src).toMatch(/p\.target !== "fork"[\s\S]*BROADCAST_DISABLED[\s\S]*status: 403/);
    expect(src).not.toMatch(/qa/i);
    expect(src).toMatch(/liveBroadcastMainnet\(/);
  });
  it("the broadcaster consumes the authorization before any network call and verifies the signer, hash and cluster", () => {
    const src = read("apps/web/src/server/qa/send.ts");
    const body = src.slice(src.indexOf("export async function qaBroadcastMainnet"));
    const order = ["auth.gate.consume(auth)", "validateSignedAgainstPrepared", "numRequiredSignatures", "assertMainnet", '"sendTransaction"'].map((m) => body.indexOf(m));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("QaAuthorization can only be minted by QaGate.authorize (module-private WeakSet, frozen object)", () => {
    const src = read("apps/web/src/server/qa/gate.ts");
    expect(src).toMatch(/const ISSUED = new WeakSet/);
    expect(src.match(/ISSUED\.add\(/g)).toHaveLength(1);
    expect(src).toMatch(/Object\.freeze\(/);
  });
  it("the QA ledger and kill file are never committed", () => {
    expect(read(".gitignore")).toMatch(/^\.qa\/$/m);
  });
  it("QA code contains no key material handling", () => {
    for (const f of NON_TEST.filter((x) => x.includes("server/qa/") || x === "scripts/qa-ledger.ts")) {
      expect(stripComments(read(f)), f).not.toMatch(/Keypair|secretKey|privateKey|mnemonic|seed phrase|process\.env\.[A-Z_]*(KEY|SECRET)/i);
    }
  });
});
