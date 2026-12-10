import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/jupiter-order-sol-usdc.json";
import { inspectTransaction, DEFAULT_ALLOWLIST, PROGRAMS, getJupiterOrder, validateQuoteRequest, isQuoteExpired, QuoteValidationError, canTransition, transition, isTerminal, simulateTransaction, assertMainnet, MAINNET_GENESIS_HASH } from "./index";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TAKER = fixture.request.taker as string;
const TX = fixture.body.transaction as string;

describe("transaction inspection (real Jupiter /swap/v2/order fixture)", () => {
  it("accepts the real SOL->USDC swap: allowlisted programs, wallet is sole signer and fee payer", () => {
    const r = inspectTransaction(TX, { expectedFeePayer: TAKER });
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.feePayer).toBe(TAKER);
    expect(r.requiredSigners).toEqual([TAKER]);
    expect(r.instructions.map((i) => i.programId)).toContain(PROGRAMS.JUPITER_SWAP_V6);
    expect(r.computeUnitLimit).toBeGreaterThan(0);
    expect(r.baseFeeLamports).toBe(5000n);
    expect(r.sizeBytes).toBeLessThanOrEqual(1232);
  });
  it("rejects when the fee payer is not the connected wallet (transaction substitution)", () => {
    const r = inspectTransaction(TX, { expectedFeePayer: "C4ekKWsid4ZnVzaS9WZdmm9XaaL6LhxiGM1iHgx7Mhnk" });
    expect(r.ok).toBe(false);
    expect(r.issues.join()).toMatch(/Fee payer/);
  });
  it("rejects programs that are not allowlisted", () => {
    const strict = new Set([...DEFAULT_ALLOWLIST].filter((p) => p !== PROGRAMS.JUPITER_SWAP_V6));
    const r = inspectTransaction(TX, { expectedFeePayer: TAKER, allowlist: strict });
    expect(r.ok).toBe(false);
    expect(r.issues.join()).toMatch(/not on the AXIOR allowlist/);
  });
  it("rejects malformed payloads", () => {
    expect(() => inspectTransaction(Buffer.from("garbage").toString("base64"), { expectedFeePayer: TAKER })).toThrow();
  });
});

describe("Jupiter quote validation", () => {
  it("validates assets and amounts against the verified registry", () => {
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: SOL, amount: "1" })).toThrow(/differ/);
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: USDC, amount: "0" })).toThrow(QuoteValidationError);
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: USDC, amount: "1.5" })).toThrow(QuoteValidationError);
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: USDC, amount: "100", slippageBps: 5000 })).toThrow(/Slippage/);
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: USDC, amount: "100", taker: "0xabc" })).toThrow(/base58/);
    // a mint that is not in the verified registry (malicious token claiming a symbol) is refused
    expect(() => validateQuoteRequest({ inputMint: SOL, outputMint: "C4ekKWsid4ZnVzaS9WZdmm9XaaL6LhxiGM1iHgx7Mhnk", amount: "100" })).toThrow(/not in the AXIOR verified registry/);
    // Unreviewed mints resolve only when the server admitted them, and only against USDC or SOL.
    const X = "C4ekKWsid4ZnVzaS9WZdmm9XaaL6LhxiGM1iHgx7Mhnk";
    const adm = [{ id: `mint:${X}`, network: "solana" as const, mint: X, tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", decimals: 6, symbol: "X", name: "X", coingeckoId: null, coingeckoRwaId: null, issuerId: null, underlying: null, categories: ["SPL_TOKEN" as const], transferRestrictions: null, verification: "UNVERIFIED" as const, sources: [], verificationNotes: [], lastVerifiedAt: null, icon: null }];
    expect(() => validateQuoteRequest({ inputMint: USDC, outputMint: X, amount: "100", admitted: adm })).not.toThrow();
    expect(() => validateQuoteRequest({ inputMint: X, outputMint: SOL, amount: "100", admitted: adm })).not.toThrow();
    expect(() => validateQuoteRequest({ inputMint: X, outputMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", amount: "100", admitted: adm })).toThrow(/USDC or SOL/);
  });
  it("normalizes a real /order response and computes a floored minimum received", async () => {
    const fakeFetch = (async () => ({ ok: true, status: 200, json: async () => fixture.body })) as unknown as typeof fetch;
    const q = await getJupiterOrder({ inputMint: SOL, outputMint: USDC, amount: "10000000", slippageBps: 50, taker: TAKER }, { fetchImpl: fakeFetch, now: () => 1000 });
    expect(q.outAmountAtomic).toBe(fixture.body.outAmount);
    expect(BigInt(q.minimumReceivedAtomic)).toBe((BigInt(fixture.body.outAmount) * 9950n) / 10000n);
    expect(q.outputAsset.symbol).toBe("USDC");
    expect(q.transaction).toBe(TX);
    expect(q.expiresAt).toBe(31_000);
    expect(isQuoteExpired(q, 30_999)).toBe(false);
    expect(isQuoteExpired(q, 31_000)).toBe(true);
  });
  it("rejects a compromised response whose route does not match the request", async () => {
    const bad = { ...fixture.body, routePlan: [{ ...fixture.body.routePlan[0], swapInfo: { ...fixture.body.routePlan[0]!.swapInfo, inputMint: USDC } }] };
    const f = (async () => ({ ok: true, status: 200, json: async () => bad })) as unknown as typeof fetch;
    await expect(getJupiterOrder({ inputMint: SOL, outputMint: USDC, amount: "10000000" }, { fetchImpl: f })).rejects.toThrow(/mismatch/);
    const bad2 = { ...fixture.body, inAmount: "999" };
    const f2 = (async () => ({ ok: true, status: 200, json: async () => bad2 })) as unknown as typeof fetch;
    await expect(getJupiterOrder({ inputMint: SOL, outputMint: USDC, amount: "10000000" }, { fetchImpl: f2 })).rejects.toThrow(/inAmount/);
  });
  it("surfaces the router's reason when no transaction can be built", async () => {
    const body = { ...fixture.body, transaction: "", errorCode: 1, errorMessage: "Insufficient funds" };
    const f = (async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;
    const q = await getJupiterOrder({ inputMint: SOL, outputMint: USDC, amount: "10000000", taker: TAKER }, { fetchImpl: f });
    expect(q.transaction).toBeNull();
    expect(q.transactionUnavailableReason).toMatch(/Insufficient funds/);
  });
});

describe("RPC safety", () => {
  it("simulation request disables sig verification and replaces blockhash; never sends", async () => {
    let sent: any;
    const f = (async (_u: string, init: any) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ result: { context: { slot: 1 }, value: { err: null, logs: ["ok"], unitsConsumed: 5 } } }) }; }) as unknown as typeof fetch;
    const r = await simulateTransaction("http://rpc", TX, f);
    expect(sent.method).toBe("simulateTransaction");
    expect(sent.params[1]).toMatchObject({ sigVerify: false, replaceRecentBlockhash: true });
    expect(r).toMatchObject({ ok: true, unitsConsumed: 5, previewOnly: true });
  });
  it("network identity check rejects a non-mainnet RPC", async () => {
    const f = (g: string) => (async () => ({ ok: true, status: 200, json: async () => ({ result: g }) })) as unknown as typeof fetch;
    await expect(assertMainnet("http://x", f(MAINNET_GENESIS_HASH))).resolves.toBeUndefined();
    await expect(assertMainnet("http://x", f("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"))).rejects.toThrow(/not mainnet/);
  });
});

describe("execution lifecycle", () => {
  it("allows the happy path and forbids skipping signature", () => {
    let r = { id: "1", idempotencyKey: "k", state: "DRAFT" as const, history: [] } as any;
    for (const s of ["QUOTED", "VALIDATED", "AWAITING_SIGNATURE", "SIGNED", "SUBMITTED", "CONFIRMING", "CONFIRMED", "SETTLED"] as const) r = transition(r, s, 1);
    expect(r.state).toBe("SETTLED");
    expect(isTerminal("SETTLED")).toBe(true);
    expect(canTransition("VALIDATED", "SUBMITTED")).toBe(false);
  });
  it("a timeout (UNKNOWN) can never become a new submission", () => {
    expect(canTransition("UNKNOWN", "SUBMITTED")).toBe(false);
    expect(canTransition("UNKNOWN", "SIGNED")).toBe(false);
    expect(canTransition("UNKNOWN", "RECONCILIATION_REQUIRED")).toBe(true);
  });
});
