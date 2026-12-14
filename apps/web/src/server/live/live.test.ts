import { describe, expect, it, vi } from "vitest";
import { Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { resolveLive, loadServerEnv, type LiveConfig } from "@axior/config";
import { inspectSemantics, messageHashOf } from "@axior/solana";

vi.mock("server-only", () => ({}));
vi.mock("../context", () => ({ ctx: () => { throw new Error("ctx not available in unit tests"); } }));

const { issueTicket, verifyTicket, TicketError } = await import("./ticket");
const { RateLimiter } = await import("./ratelimit");
const { decideLive, valuableDiffs } = await import("./policy");
const { liveBroadcastMainnet, LiveRefused } = await import("./send");

const SECRET = "s".repeat(40);
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const on: LiveConfig = { enabled: true, perpsEnabled: true, reason: "on", maxTxUsd: "100", maxSlippageBps: 300, submitPerMin: 6 };
const off: LiveConfig = { ...on, enabled: false, reason: "Mainnet broadcast is switched off" };

function tx(payer: Keypair, extraSigner?: Keypair) {
  const ixs = [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: payer.publicKey, lamports: 1 })];
  if (extraSigner) ixs.push(SystemProgram.transfer({ fromPubkey: extraSigner.publicKey, toPubkey: payer.publicKey, lamports: 1 }));
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", instructions: ixs }).compileToV0Message();
  return new VersionedTransaction(msg);
}
const b64 = (t: VersionedTransaction) => Buffer.from(t.serialize()).toString("base64");
function rpcMock(genesis = MAINNET_GENESIS) {
  const calls: string[] = [];
  const f = (async (_u: string, init: { body: string }) => {
    const { method } = JSON.parse(init.body) as { method: string };
    calls.push(method);
    const result = method === "getGenesisHash" ? genesis : method === "sendTransaction" ? "SIG111" : null;
    return { ok: true, json: async () => ({ result }) };
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("live config (kill switch)", () => {
  it("is off by default, off without a ticket secret, on only with flag + secret", () => {
    expect(resolveLive(loadServerEnv({})).enabled).toBe(false);
    expect(resolveLive(loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true" })).enabled).toBe(false);
    expect(resolveLive(loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true", EXECUTION_TICKET_SECRET: "short" })).enabled).toBe(false);
    expect(resolveLive(loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true", EXECUTION_TICKET_SECRET: SECRET })).enabled).toBe(true);
    expect(resolveLive(loadServerEnv({ MAINNET_BROADCAST_ENABLED: "false", EXECUTION_TICKET_SECRET: SECRET })).enabled).toBe(false);
  });
  it("defaults guardrails conservatively and clamps them to hard ceilings", () => {
    const d = resolveLive(loadServerEnv({}));
    expect(d.maxTxUsd).toBe("100");
    expect(d.maxSlippageBps).toBe(300);
    expect(d.submitPerMin).toBe(6);
    const c = resolveLive(loadServerEnv({ LIVE_MAX_TX_USD: "999999", LIVE_MAX_SLIPPAGE_BPS: "5000", LIVE_SUBMIT_PER_MIN: "1000" }));
    expect(c.maxTxUsd).toBe("100");
    expect(c.maxSlippageBps).toBe(500);
    expect(c.submitPerMin).toBe(60);
  });
  it("never mixes public broadcast with the QA environment; autonomous execution stays refused", () => {
    expect(() => loadServerEnv({ MAINNET_BROADCAST_ENABLED: "true", QA_MODE: "true" })).toThrow(/not permitted/);
    expect(() => loadServerEnv({ AUTONOMOUS_EXECUTION_ENABLED: "true" })).toThrow(/not permitted/);
  });
});

describe("execution tickets", () => {
  const body = { v: 1 as const, kind: "swap" as const, wallet: "W", messageHash: "H", notionalUsd: "2.00", exp: Date.now() + 60_000 };
  it("round-trips and rejects tampering, a wrong secret and expiry", () => {
    const t = issueTicket(body, SECRET);
    expect(verifyTicket(t, SECRET).messageHash).toBe("H");
    const [p, s] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...body, messageHash: "EVIL" })).toString("base64url");
    expect(() => verifyTicket(`${forged}.${s}`, SECRET)).toThrow(TicketError);
    expect(() => verifyTicket(`${p}.${s}x`, SECRET)).toThrow(TicketError);
    expect(() => verifyTicket(t, "t".repeat(40))).toThrow(TicketError);
    expect(() => verifyTicket(t, SECRET, body.exp)).toThrow(/expired/);
    expect(() => verifyTicket("garbage", SECRET)).toThrow(TicketError);
    expect(() => issueTicket(body, "short")).toThrow();
  });
});

describe("guardrails", () => {
  it("issues nothing when off, when inspection or simulation failed, over the cap, over slippage, or unpriced", () => {
    const ok = { inspectionOk: true, simulationOk: true, notionalMicro: 2_000_000n, slippageBps: 50 };
    expect(decideLive(on, ok).eligible).toBe(true);
    expect(decideLive(off, ok).eligible).toBe(false);
    expect(decideLive(on, { ...ok, inspectionOk: false }).eligible).toBe(false);
    expect(decideLive(on, { ...ok, simulationOk: false }).eligible).toBe(false);
    expect(decideLive(on, { ...ok, notionalMicro: 100_000_001n }).reasons.join()).toMatch(/per-transaction limit/);
    expect(decideLive(on, { ...ok, notionalMicro: null }).reasons.join()).toMatch(/fails closed/);
    expect(decideLive(on, { ...ok, slippageBps: 301 }).reasons.join()).toMatch(/Slippage/);
  });
  it("only server-derived protocol receipt tokens are excluded from valuation; other tokens stay (and fail closed if unpriced)", () => {
    const diffs = [
      { account: "w", kind: "lamports" as const, before: "10", after: "5", delta: "-5" },
      { account: "a", kind: "token" as const, mint: "USDC", before: "2", after: "0", delta: "-2" },
      { account: "b", kind: "token" as const, mint: "jlUSDC", before: "0", after: "2", delta: "2" },
      { account: "c", kind: "token" as const, mint: "OTHER", before: "0", after: "1", delta: "1" },
    ];
    expect(valuableDiffs(diffs, ["jlUSDC"]).map((d) => d.mint ?? "SOL")).toEqual(["SOL", "USDC", "OTHER"]);
    expect(valuableDiffs(diffs).length).toBe(4);
  });
  it("rate limiter blocks after the limit within a window and resets after it", () => {
    const r = new RateLimiter(2, 1000);
    expect(r.take("a", 0).ok).toBe(true);
    expect(r.take("a", 1).ok).toBe(true);
    expect(r.take("a", 2).ok).toBe(false);
    expect(r.take("b", 2).ok).toBe(true);
    expect(r.take("a", 1001).ok).toBe(true);
  });
});

describe("public mainnet broadcaster", () => {
  const kp = Keypair.generate();
  async function prepared(t = tx(kp)) {
    const messageHash = await messageHashOf(t);
    return { t, ticket: issueTicket({ v: 1, kind: "swap", wallet: kp.publicKey.toBase58(), messageHash, notionalUsd: "2.00", exp: Date.now() + 60_000 }, SECRET) };
  }
  it("sends only the exact ticketed message signed by the ticketed wallet, after a mainnet genesis check", async () => {
    const { t, ticket } = await prepared();
    t.sign([kp]);
    const { f, calls } = rpcMock();
    const r = await liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket, signedBase64: b64(t), rpcUrl: "https://rpc", fetchImpl: f });
    expect(r.signature).toBe("SIG111");
    expect(calls).toEqual(["getGenesisHash", "sendTransaction"]);
  });
  it("refuses with no network call: kill switch off, forged ticket, different message, unsigned, wrong signer", async () => {
    const { t, ticket } = await prepared();
    t.sign([kp]);
    const { f, calls } = rpcMock();
    await expect(liveBroadcastMainnet({ cfg: off, secret: SECRET, ticket, signedBase64: b64(t), rpcUrl: "x", fetchImpl: f })).rejects.toBeInstanceOf(LiveRefused);
    await expect(liveBroadcastMainnet({ cfg: on, secret: "z".repeat(40), ticket, signedBase64: b64(t), rpcUrl: "x", fetchImpl: f })).rejects.toBeInstanceOf(TicketError);
    const other = tx(kp);
    other.message.recentBlockhash = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
    other.sign([kp]);
    await expect(liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket, signedBase64: b64(other), rpcUrl: "x", fetchImpl: f })).rejects.toThrow(/mismatch/);
    const unsigned = (await prepared()).t;
    await expect(liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket, signedBase64: b64(unsigned), rpcUrl: "x", fetchImpl: f })).rejects.toThrow();
    const mallory = Keypair.generate();
    const two = tx(kp, mallory);
    const p2 = await prepared(two);
    two.sign([kp, mallory]);
    await expect(liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket: p2.ticket, signedBase64: b64(two), rpcUrl: "x", fetchImpl: f })).rejects.toThrow(/only signer/);
    expect(calls).toEqual([]);
  });
  it("refuses a non-mainnet RPC before sending", async () => {
    const { t, ticket } = await prepared();
    t.sign([kp]);
    const { f, calls } = rpcMock("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    await expect(liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket, signedBase64: b64(t), rpcUrl: "x", fetchImpl: f })).rejects.toThrow(/not mainnet-beta/);
    expect(calls).toEqual(["getGenesisHash"]);
  });
  it("negative allowlist test: an instruction to a non-allowlisted program is blocked by inspection, so no ticket can be issued", async () => {
    const evil = new PublicKey(Keypair.generate().publicKey);
    const ix = new TransactionInstruction({ programId: evil, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: true }], data: Buffer.from([1, 2, 3]) });
    const msg = new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", instructions: [ix] }).compileToV0Message();
    const insp = await inspectSemantics(new VersionedTransaction(msg), { wallet: kp.publicKey.toBase58(), mints: [], tables: new Map() });
    expect(insp.ok).toBe(false);
    expect(insp.findings.some((x) => x.severity === "block" && x.code === "UNKNOWN_PROGRAM")).toBe(true);
    expect(decideLive(on, { inspectionOk: insp.ok, simulationOk: true, notionalMicro: 1_000_000n }).eligible).toBe(false);
  });
});
