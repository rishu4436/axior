import { describe, expect, it } from "vitest";
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { MAINNET_GENESIS_HASH, messageHashOf } from "@axior/solana";
import { loadServerEnv, resolveQa, QA_HARD_TOTAL_CAP_USD, type QaConfig } from "@axior/config";
import { QaGate, QaDenied, fmtUsd, notionalMicro, toMicro, type QaAuthorization } from "./gate";
import { MemoryLedger } from "./ledger";
import { qaBroadcastMainnet } from "./send";
import { qaExecute } from "./execute";
import { legsFromDiffs } from "./pricing";

const owner = Keypair.generate();
const OWNER = owner.publicKey.toBase58();
const BH = "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi";
const cfg = (o: Partial<QaConfig> = {}): QaConfig => ({ enabled: true, allowlist: [OWNER], totalCapUsd: "50", perTxCapUsd: "6", maxTxCount: 20, killSwitch: false, killFile: ".qa/KILL", ledgerPath: ".qa/ledger.jsonl", ...o });

function mk(o: Partial<QaConfig> = {}, kill = { on: false }, t = { now: 1_000_000 }) {
  const ledger = new MemoryLedger();
  const gate = new QaGate(cfg(o), ledger, { killEngaged: () => kill.on, now: () => t.now });
  const authorize = (usd: string, wallet = OWNER, ttlMs = 900_000, stepId = "Q-test") => ledger.append({ type: "step-auth", id: crypto.randomUUID(), at: t.now, stepId, wallet, maxMicro: toMicro(usd).toString(), expiresAt: t.now + ttlMs, ownerRef: "owner said go (test)" });
  return { gate, ledger, kill, t, authorize };
}
const req = (usd: string, wallet = OWNER, ok = true) => ({ wallet, notionalMicro: toMicro(usd), messageHash: "h".repeat(64), simulatedOk: ok });

describe("notional valuation", () => {
  it("values the larger side of the simulated balance changes, includes SOL fees/rent, and adds the safety margin", () => {
    const r = notionalMicro([
      { asset: "SOL", deltaAtomic: -2_039_280n - 5_000n, decimals: 9, priceUsd: "150.000000000000" },
      { asset: "USDC", deltaAtomic: -2_000_000n, decimals: 6, priceUsd: "1.000000000000" },
      { asset: "NVDAx", deltaAtomic: 11_000_000n, decimals: 8, priceUsd: "180.000000000000" },
    ]);
    expect(r.ok).toBe(true);
    // out = 0.306... + 2.00 = 2.306..., in = 19.8 → max is the inflow 0.11 * 180 = 19.80; +5% margin
    if (r.ok) expect(fmtUsd(r.micro)).toBe("20.79");
  });
  it("fails closed when any moving asset has no price", () => {
    const r = notionalMicro([{ asset: "MINT", deltaAtomic: -5n, decimals: 6, priceUsd: null }]);
    expect(r).toEqual({ ok: false, unpriced: ["MINT"] });
  });
  it("legsFromDiffs: an unregistered mint is unpriced", () => {
    const legs = legsFromDiffs([{ account: "a", kind: "token", mint: "NotARealMint1111111111111111111111111111111", before: "0", after: "1", delta: "1" }], { solana: 100 });
    expect(legs[0]!.priceUsd).toBeNull();
  });
});

describe("QaGate.evaluate / authorize", () => {
  it("refuses everything when QA is off (the default)", () => {
    const g = new QaGate(cfg({ enabled: false }), new MemoryLedger(), { killEngaged: () => false });
    const e = g.evaluate(req("1"));
    expect(e.allowed).toBe(false);
    expect(e.codes).toEqual(["QA_DISABLED"]);
    expect(() => g.authorize(req("1"))).toThrow(QaDenied);
  });
  it("requires an owner authorization for each transaction, and it is single-use", () => {
    const { gate, authorize } = mk();
    expect(gate.evaluate(req("2")).codes).toContain("NO_OWNER_AUTHORIZATION");
    authorize("2.50");
    const a = gate.authorize(req("2"));
    expect(a.stepId).toBe("Q-test");
    gate.record({ type: "settle", id: a.id, at: 1, signature: "s", slot: 1, outcome: "MAINNET_SETTLED" });
    expect(gate.evaluate(req("2")).codes).toEqual(["NO_OWNER_AUTHORIZATION"]); // consumed
  });
  it("an authorization covers only up to its own USD maximum and only its wallet; it expires", () => {
    const { gate, authorize, t } = mk();
    authorize("1.00");
    expect(gate.evaluate(req("1.50")).codes).toContain("NO_OWNER_AUTHORIZATION");
    const other = Keypair.generate().publicKey.toBase58();
    expect(gate.evaluate(req("0.5", other)).codes).toEqual(expect.arrayContaining(["WALLET_NOT_ALLOWLISTED", "NO_OWNER_AUTHORIZATION"]));
    t.now += 1_000_000; // beyond the 15 min ttl
    expect(gate.evaluate(req("0.5")).codes).toContain("NO_OWNER_AUTHORIZATION");
  });
  it("enforces the per-transaction cap, the cumulative total cap and the tx-count cap", () => {
    const { gate, ledger, authorize } = mk({ totalCapUsd: "10", perTxCapUsd: "6", maxTxCount: 2 });
    authorize("6");
    expect(gate.evaluate(req("6.50")).codes).toContain("PER_TX_CAP");
    const a = gate.authorize(req("6"));
    gate.record({ type: "settle", id: a.id, at: 1, signature: "s", slot: 1, outcome: "MAINNET_SETTLED" });
    authorize("6");
    expect(gate.evaluate(req("5")).codes).toContain("TOTAL_CAP"); // 6 + 5 > 10
    expect(gate.evaluate(req("4")).allowed).toBe(true); // 6 + 4 = 10
    const b = gate.authorize(req("4"));
    gate.record({ type: "settle", id: b.id, at: 2, signature: "s2", slot: 2, outcome: "MAINNET_SETTLED" });
    expect(gate.status().remainingUsd).toBe("0.00");
    authorize("1");
    expect(gate.evaluate(req("0.5")).codes).toEqual(expect.arrayContaining(["TX_COUNT_CAP", "TOTAL_CAP"]));
    expect(ledger.load().filter((e) => e.type === "reserve")).toHaveLength(2);
  });
  it("the hard ceiling cannot be exceeded even by a hand-built config", () => {
    const { gate } = mk({ totalCapUsd: "500", perTxCapUsd: "400" });
    expect(fmtUsd(gate.totalCapMicro)).toBe(`${QA_HARD_TOTAL_CAP_USD}.00`);
    expect(fmtUsd(gate.perTxCapMicro)).toBe(`${QA_HARD_TOTAL_CAP_USD}.00`);
  });
  it("blocks a second transaction while one is in flight or has an unknown outcome", () => {
    const { gate, authorize } = mk();
    authorize("2"); authorize("2");
    const a = gate.authorize(req("2"));
    expect(gate.evaluate(req("2")).codes).toContain("TX_IN_FLIGHT");
    gate.record({ type: "unknown", id: a.id, at: 1, signature: "s", note: "no confirmation" });
    expect(gate.evaluate(req("2")).codes).toContain("UNRESOLVED_TX");
    gate.record({ type: "release", id: a.id, at: 2, reason: "owner verified not landed" });
    expect(gate.evaluate(req("2")).allowed).toBe(true);
    expect(gate.status().committedUsd).toBe("0.00");
  });
  it("kill switch (flag or file) refuses authorize and is reported", () => {
    const { gate, authorize, kill } = mk();
    authorize("2");
    kill.on = true;
    expect(gate.evaluate(req("2")).codes).toContain("KILL_SWITCH");
    expect(() => gate.authorize(req("2"))).toThrow(QaDenied);
    expect(gate.status().killed).toBe(true);
    expect(mk({ killSwitch: true }).gate.status().killed).toBe(true);
  });
  it("refuses a transaction that did not pass inspection+simulation and one with unknown notional", () => {
    const { gate, authorize } = mk();
    authorize("2");
    expect(gate.evaluate(req("1", OWNER, false)).codes).toContain("TX_NOT_SIMULATED_OK");
    expect(gate.evaluate({ wallet: OWNER, notionalMicro: null, simulatedOk: true }).codes).toContain("NOTIONAL_UNKNOWN");
  });
});

/* ── broadcast ── */
const WSOL = "So11111111111111111111111111111111111111112";
async function signedTransfer(from = owner) {
  const msg = new TransactionMessage({ payerKey: from.publicKey, recentBlockhash: BH, instructions: [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1_000 })] }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  const hash = await messageHashOf(tx);
  tx.sign([from]);
  return { b64: Buffer.from(tx.serialize()).toString("base64"), hash };
}
function rpcMock(opts: { genesis?: string; sendError?: string; confirm?: "confirmed" | "failed" | "never"; metaErr?: unknown } = {}) {
  const calls: string[] = [];
  const f = (async (_url: string, init: { body: string }) => {
    const { method } = JSON.parse(init.body) as { method: string };
    calls.push(method);
    const ok = (result: unknown) => ({ ok: true, json: async () => ({ result }) });
    switch (method) {
      case "getGenesisHash": return ok(opts.genesis ?? MAINNET_GENESIS_HASH);
      case "sendTransaction": return opts.sendError ? { ok: true, json: async () => ({ error: { code: -32002, message: opts.sendError } }) } : ok("5".repeat(88));
      case "getSignatureStatuses": return ok({ value: [opts.confirm === "never" ? null : opts.confirm === "failed" ? { slot: 9, err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed" } : { slot: 9, err: null, confirmationStatus: "confirmed" }] });
      case "getTransaction": return ok({ slot: 9, blockTime: 1, meta: { err: opts.metaErr ?? null, fee: 5000, preBalances: [10_000_000, 0], postBalances: [9_994_000, 1_000], preTokenBalances: [], postTokenBalances: [] }, transaction: { message: { accountKeys: [OWNER, "11111111111111111111111111111111"] } } });
      default: return ok(null);
    }
  }) as unknown as typeof fetch;
  return { f, calls };
}

const RPC = "https://rpc.example";
async function authed(o: { usd?: string; hashOverride?: string } = {}, tx?: { b64: string; hash: string }) {
  const env = mk();
  const t = tx ?? (await signedTransfer());
  env.authorize(o.usd ?? "2");
  const auth = env.gate.authorize({ ...req(o.usd ?? "2"), messageHash: o.hashOverride ?? t.hash });
  return { ...env, auth, ...t };
}

describe("qaBroadcastMainnet refuses before any send", () => {
  it("rejects a forged authorization object (same shape, not issued by the gate)", async () => {
    const { gate, b64, hash } = await authed();
    const forged = { id: "x", wallet: OWNER, messageHash: hash, stepId: "s", notionalMicro: 1n, expiresAt: Date.now() + 1e9, gate } as unknown as QaAuthorization;
    const m = rpcMock();
    await expect(qaBroadcastMainnet({ auth: forged, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/not an authorization issued/);
    await expect(qaBroadcastMainnet({ auth: { ...forged, gate: mk().gate }, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/not an authorization issued/);
    expect(m.calls).toEqual([]);
  });
  it("is single-use: the second broadcast with the same authorization is refused", async () => {
    const { auth, b64 } = await authed();
    const m = rpcMock();
    await qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f });
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/already used/);
    expect(m.calls.filter((c) => c === "sendTransaction")).toHaveLength(1);
  });
  it("refuses an expired authorization", async () => {
    const { auth, b64, t } = await authed();
    t.now += 121_000;
    const m = rpcMock();
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/expired/);
    expect(m.calls).toEqual([]);
  });
  it("honours the kill switch engaged AFTER authorization and signing", async () => {
    const { auth, b64, kill } = await authed();
    kill.on = true;
    const m = rpcMock();
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/kill switch/);
    expect(m.calls).toEqual([]);
  });
  it("refuses signed bytes that differ from the inspected message", async () => {
    const { auth } = await authed();
    const other = await signedTransfer(); // a different transaction signed by the same wallet
    const m = rpcMock();
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: other.b64, fetchImpl: m.f })).rejects.toThrow(/message hash mismatch/);
    expect(m.calls).toEqual([]);
  });
  it("refuses an unsigned or wrongly signed transaction and a non-allowlisted signer", async () => {
    const stranger = Keypair.generate();
    const sTx = await signedTransfer(stranger);
    const { auth } = await authed({ hashOverride: sTx.hash }, sTx); // hash matches, but the signer is not the allowlisted wallet
    const m = rpcMock();
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: sTx.b64, fetchImpl: m.f })).rejects.toThrow(/only signer must be the allowlisted wallet/);
    const msg = new TransactionMessage({ payerKey: owner.publicKey, recentBlockhash: BH, instructions: [SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: stranger.publicKey, lamports: 1 })] }).compileToV0Message();
    const unsigned = new VersionedTransaction(msg);
    const e2 = await authed({ hashOverride: await messageHashOf(unsigned) }, { b64: Buffer.from(unsigned.serialize()).toString("base64"), hash: "" });
    await expect(qaBroadcastMainnet({ auth: e2.auth, rpcUrl: RPC, signedBase64: e2.b64, fetchImpl: m.f })).rejects.toThrow(/Signature verification failed/);
    expect(m.calls).toEqual([]);
  });
  it("refuses an RPC that is not mainnet-beta", async () => {
    const { auth, b64 } = await authed();
    const m = rpcMock({ genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" });
    await expect(qaBroadcastMainnet({ auth, rpcUrl: RPC, signedBase64: b64, fetchImpl: m.f })).rejects.toThrow(/not mainnet-beta/);
    expect(m.calls).toEqual(["getGenesisHash"]);
  });
});

describe("qaExecute outcomes and ledger bookkeeping", () => {
  const view = (hash: string, usd = "2") => ({ kind: "lending" as const, wallet: OWNER, messageHash: hash, notionalMicro: toMicro(usd), simulatedOk: true, description: "test op" });

  it("labels MAINNET_SETTLED only after confirmation + readable, error-free metadata", async () => {
    const { gate, ledger, authorize } = mk();
    const { b64, hash } = await signedTransfer();
    authorize("2");
    const m = rpcMock();
    const out = await qaExecute(gate, view(hash), b64, RPC, m.f);
    expect(out.status).toBe("MAINNET_SETTLED");
    if (out.status === "MAINNET_SETTLED") expect((out.receipt as { classification: string }).classification).toBe("MAINNET_SETTLED");
    expect(ledger.load().map((e) => e.type)).toEqual(["step-auth", "reserve", "submitted", "settle"]);
    expect(gate.status().committedUsd).toBe("2.00");
  });
  it("a refused gate never touches the network", async () => {
    const { gate } = mk();
    const { b64, hash } = await signedTransfer();
    const m = rpcMock();
    const out = await qaExecute(gate, view(hash), b64, RPC, m.f); // no owner authorization
    expect(out).toMatchObject({ status: "REFUSED", codes: ["NO_OWNER_AUTHORIZATION"] });
    expect(m.calls).toEqual([]);
  });
  it("a preflight rejection frees the reserved cap; an indeterminate send error does not", async () => {
    const a = mk(); const tx = await signedTransfer();
    a.authorize("2");
    const rej = await qaExecute(a.gate, view(tx.hash), tx.b64, RPC, rpcMock({ sendError: "Transaction simulation failed: Blockhash not found" }).f);
    expect(rej).toMatchObject({ status: "BROADCAST_REJECTED", releasedCap: true });
    expect(a.gate.status().committedUsd).toBe("0.00");
    const b = mk();
    b.authorize("2");
    const bad = (async () => { throw new Error("socket hang up"); }) as unknown as typeof fetch;
    const unk = await qaExecute(b.gate, view(tx.hash), tx.b64, RPC, (async (u: string, i: { body: string }) => (JSON.parse(i.body).method === "sendTransaction" ? bad(u) : rpcMock().f(u as never, i as never))) as unknown as typeof fetch);
    expect(unk.status).toBe("UNKNOWN");
    expect(b.gate.status()).toMatchObject({ committedUsd: "2.00", unresolved: 1 });
  });
  it("no confirmation => UNKNOWN, keeps the cap reserved and blocks the next transaction until the owner reconciles", async () => {
    const tx = await signedTransfer();
    const a = mk(); a.authorize("2"); a.authorize("2");
    const out = await qaExecute(a.gate, view(tx.hash), tx.b64, RPC, rpcMock({ confirm: "never" }).f, 20);
    expect(out.status).toBe("UNKNOWN");
    expect(a.gate.status()).toMatchObject({ committedUsd: "2.00", unresolved: 1 });
    const next = await qaExecute(a.gate, view(tx.hash), tx.b64, RPC, rpcMock().f);
    expect(next).toMatchObject({ status: "REFUSED", codes: ["UNRESOLVED_TX"] });
  });
  it("failed on-chain => FAILED_ONCHAIN, never MAINNET_SETTLED", async () => {
    const tx = await signedTransfer();
    const a = mk(); a.authorize("2");
    const out = await qaExecute(a.gate, view(tx.hash), tx.b64, RPC, rpcMock({ confirm: "failed" }).f);
    expect(out.status).toBe("FAILED_ONCHAIN");
    expect(a.ledger.load().find((e) => e.type === "settle")).toMatchObject({ outcome: "FAILED_ONCHAIN" });
    expect(a.gate.status().committedUsd).toBe("2.00");
    const b = mk(); b.authorize("2");
    const out2 = await qaExecute(b.gate, view(tx.hash), tx.b64, RPC, rpcMock({ metaErr: { InstructionError: [0, "Custom"] } }).f);
    expect(out2.status).toBe("FAILED_ONCHAIN");
    expect(b.ledger.load().some((e) => e.type === "settle")).toBe(false);
    expect(b.gate.status().unresolved).toBe(1);
  });
});

describe("QA configuration (resolveQa / loadServerEnv)", () => {
  const A = OWNER;
  const base = { QA_MODE: "true", APP_ENV: "qa", QA_WALLET_ALLOWLIST: A };
  it("is OFF by default and QA_* values are ignored while off", () => {
    expect(resolveQa(loadServerEnv({}), {}).enabled).toBe(false);
    expect(resolveQa(loadServerEnv({ QA_WALLET_ALLOWLIST: A, QA_TOTAL_CAP_USD: "9999" }), {}).enabled).toBe(false);
  });
  it("boots with a valid local QA configuration", () => {
    const c = resolveQa(loadServerEnv(base), base);
    expect(c).toMatchObject({ enabled: true, allowlist: [A], totalCapUsd: "50", perTxCapUsd: "6" });
  });
  it("refuses: wrong APP_ENV, production, Vercel, no allowlist, bad address, cap > $50, per-tx > total, fork RPC", () => {
    const bad = (o: Record<string, string>) => expect(() => loadServerEnv({ ...base, ...o })).toThrow(/QA_MODE=true refused/);
    bad({ APP_ENV: "production" });
    bad({ APP_ENV: "development" });
    bad({ VERCEL: "1" });
    bad({ VERCEL_ENV: "preview" });
    bad({ QA_WALLET_ALLOWLIST: "" });
    bad({ QA_WALLET_ALLOWLIST: "not-an-address" });
    bad({ QA_TOTAL_CAP_USD: "50.01" });
    bad({ QA_TOTAL_CAP_USD: "100" });
    bad({ QA_PER_TX_CAP_USD: "60" });
    bad({ QA_TOTAL_CAP_USD: "20", QA_PER_TX_CAP_USD: "21" });
    bad({ FORK_RPC_URL: "http://127.0.0.1:8899" });
  });
  it("QA never relaxes the global broadcast flags", () => {
    expect(() => loadServerEnv({ ...base, MAINNET_BROADCAST_ENABLED: "true" })).toThrow(/not permitted/);
    expect(() => loadServerEnv({ ...base, AUTONOMOUS_EXECUTION_ENABLED: "true" })).toThrow(/not permitted/);
  });
});
