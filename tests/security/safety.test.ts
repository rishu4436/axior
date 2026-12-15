import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path/posix";
import { loadServerEnv, resolveLive } from "../../packages/config/src/env";
import { canTransition } from "../../packages/solana/src/lifecycle";
import { forkSendTransaction, NotAForkError } from "../../packages/solana/src/fork";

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
  it("refuses to boot with autonomous execution or with public broadcast mixed into QA; broadcast is fail-closed without a ticket secret", () => {
    expect(() => loadServerEnv({ AUTONOMOUS_EXECUTION_ENABLED: "true" })).toThrow();
    expect(() => loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true", QA_MODE: "true" })).toThrow();
    expect(resolveLive(loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true" })).enabled).toBe(false);
    expect(() => loadServerEnv({})).not.toThrow();
  });

  it("has no mainnet send path; signing and sending are confined to the fork-gated files", () => {
    // Forbidden everywhere in app + packages.
    const forbidden = [/\bsendRawTransaction\b/, /\bsignAllTransactions\s*\(/, /swap\/v2\/execute['"`]/, /\bKeypair\.from/, /\bKeypair\.generate/];
    const hits = SOURCES.flatMap((f) => forbidden.filter((re) => re.test(readFileSync(f, "utf8"))).map((re) => `${f}: ${re}`));
    expect(hits).toEqual([]);
    // The sendTransaction RPC method may appear ONLY in the fork module, the restricted-QA broadcaster
    // (apps/web/src/server/qa/send.ts) and the public user-signed broadcaster (apps/web/src/server/live/send.ts:
    // kill switch, HMAC ticket bound to the inspected message, single wallet signer, mainnet genesis check).
    const send = SOURCES.filter((f) => /["']sendTransaction["']|\bsendTransaction\s*\(/.test(readFileSync(f, "utf8"))).sort();
    expect(send).toEqual(["apps/web/src/server/live/send.ts", "apps/web/src/server/qa/send.ts", "packages/solana/src/fork.ts"]);
    // Wallet signature requests may appear ONLY in the two execution panels (submit is server-gated to the fork).
    const sign = SOURCES.filter((f) => /\bsignTransaction\s*\(/.test(readFileSync(f, "utf8"))).sort();
    expect(sign).toEqual(["apps/web/src/components/lending/LendingExecution.tsx", "apps/web/src/components/perps/PerpsTicket.tsx", "apps/web/src/components/trade/LiveExecution.tsx"]);
  });

  it("perps: the ONLY Jupiter /transaction/execute call is the ticket-gated user-signed path; server prep never signs", () => {
    const hits = SOURCES.filter((f) => /transaction\/execute/.test(readFileSync(f, "utf8").replace(/^\s*(\*|\/\/).*$/gm, "")));
    expect(hits).toEqual(["apps/web/src/server/live/perps-send.ts"]);
    const raw = readFileSync("apps/web/src/server/live/perps-send.ts", "utf8");
    const send = raw.slice(raw.indexOf("export async function livePerpsExecute"));
    // kill switch first, then HMAC ticket, then signature/hash binding, all before the network call
    const i = (re: RegExp) => send.search(re);
    expect(i(/cfg\.enabled/)).toBeGreaterThan(-1);
    expect(i(/cfg\.enabled/)).toBeLessThan(i(/verifyTicket\(/));
    expect(i(/verifyTicket\(/)).toBeLessThan(i(/validatePartiallySigned\(/));
    expect(i(/validatePartiallySigned\(/)).toBeLessThan(i(/transaction\/execute/));
    expect(raw).not.toMatch(/\.sign\(|Keypair|sendTransaction/);
    const perps = readFileSync("apps/web/src/server/perps.ts", "utf8");
    expect(perps).not.toMatch(/\.sign\(|Keypair|sendTransaction|forkSend|transaction\/execute/);
    expect(perps).toMatch(/PREPARED_NOT_SUBMITTED/);
    expect(perps).toMatch(/decidePerpLive/);
  });

  it("paper trading is isolated: the demo engine imports only the financial engine and has no network, wallet or signing path", () => {
    const files = SOURCES.filter((f) => f.startsWith(join("packages", "paper-trading", "src")));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
      for (const i of imports) expect(i === "@axior/financial-engine" || i.startsWith("./"), `${f} imports ${i}`).toBe(true);
      expect(src).not.toMatch(/fetch\(|@solana\/|sendTransaction|\.sign\(|Keypair/);
    }
  });

  it("protection alerts never trade: monitors import no order/position mutators and make no network or signing calls", () => {
    const files = SOURCES.filter((f) => f.startsWith(join("packages", "alerts", "src")) || f.includes(join("components", "alerts")));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/\b(spotMarketOrder|placeLimitOrder|openPerp|closePerp|openLoan|repayLoan|closeLoan|leveragedBuy|updateDemo|sendTransaction|signTransaction)\b/);
    }
    for (const f of files.filter((x) => x.startsWith("packages"))) expect(readFileSync(f, "utf8"), f).not.toMatch(/fetch\(|@solana\//);
  });

  it("lending prepare never signs and the submit route refuses non-fork prepared transactions", () => {
    const lend = readFileSync("apps/web/src/server/lending.ts", "utf8");
    expect(lend).not.toMatch(/\.sign\(|Keypair|sendTransaction/);
    expect(lend).toMatch(/evaluateLive\(/);
    const submit = readFileSync("apps/web/src/app/api/v1/execution/submit/route.ts", "utf8");
    expect(submit).toMatch(/p\.target !== "fork"/);
  });

  it("fork send asserts a loopback Surfpool before any RPC call", async () => {
    const src = readFileSync("packages/solana/src/fork.ts", "utf8");
    const fn = src.slice(src.indexOf("export async function forkSendTransaction"));
    expect(fn.indexOf("assertForkTarget")).toBeGreaterThan(-1);
    expect(fn.indexOf("assertForkTarget")).toBeLessThan(fn.indexOf('"sendTransaction"'));
    let called = 0;
    const f = (async () => { called++; return { ok: true, json: async () => ({ result: "x" }) }; }) as unknown as typeof fetch;
    await expect(forkSendTransaction("https://api.mainnet-beta.solana.com", "AA==", f)).rejects.toBeInstanceOf(NotAForkError);
    await expect(forkSendTransaction("https://rpc.example.com:8899", "AA==", f)).rejects.toBeInstanceOf(NotAForkError);
    expect(called).toBe(0);
    // A loopback endpoint that is not a Surfnet (cheatcode errors) is refused too.
    const notSurfnet = (async () => ({ ok: true, json: async () => ({ error: { code: -32601, message: "Method not found" } }) })) as unknown as typeof fetch;
    await expect(forkSendTransaction("http://127.0.0.1:8899", "AA==", notSurfnet)).rejects.toBeInstanceOf(NotAForkError);
  });

  it("refuses a non-loopback FORK_RPC_URL", () => {
    expect(() => loadServerEnv({ FORK_RPC_URL: "https://api.mainnet-beta.solana.com" })).toThrow(/loopback/);
    expect(() => loadServerEnv({ FORK_RPC_URL: "http://127.0.0.1:8899" })).not.toThrow();
  });

  it("the public mainnet submit checks the kill switch and rate limit before broadcasting, and only via the live broadcaster", () => {
    const src = readFileSync("apps/web/src/app/api/v1/execution/submit/route.ts", "utf8");
    const fn = src.slice(src.indexOf("async function submitMainnet"));
    const order = ["!cfg.enabled", "BROADCAST_DISABLED", "lim.ip.take", "liveBroadcastMainnet("].map((m) => fn.indexOf(m));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const send = readFileSync("apps/web/src/server/live/send.ts", "utf8");
    const body = send.slice(send.indexOf("export async function liveBroadcastMainnet"));
    const steps = ["opts.cfg.enabled", "verifyTicket(", "validateSignedAgainstPrepared(", "numRequiredSignatures", "assertMainnet(", '"sendTransaction"'].map((m) => body.indexOf(m));
    expect(steps.every((i) => i > -1)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it("the execution submit route refuses mainnet (without a ticket) and policy-blocked transactions", () => {
    const src = readFileSync("apps/web/src/app/api/v1/execution/submit/route.ts", "utf8");
    expect(src).toMatch(/p\.target !== "fork"[\s\S]*BROADCAST_DISABLED[\s\S]*status: 403/);
    expect(src).toMatch(/!p\.policy\.canSign[\s\S]*POLICY_BLOCKED/);
    expect(src).toContain("validateSignedAgainstPrepared");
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
    const allClient = client.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(allClient).not.toMatch(/PYTH_HERMES_API_KEY/);
  });

  it("no provider API key literals are committed", () => {
    const hits = SOURCES.filter((f) => /CG-[A-Za-z0-9]{20,}|x-api-key['"]?\s*:\s*['"][A-Za-z0-9-]{16,}/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
