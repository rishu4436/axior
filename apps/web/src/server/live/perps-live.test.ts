import { describe, expect, it, vi } from "vitest";
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import type { LiveConfig } from "@axior/config";
import { messageHashOf } from "@axior/solana";

const keys = vi.hoisted(() => ({ keeper: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@axior/perps", async (orig) => ({ ...(await orig<typeof import("@axior/perps")>()), get JUPITER_PERPS_KEEPER_SIGNER() { return keys.keeper; } }));

const { decidePerpLive, perpReadiness } = await import("./perps-policy");
const { issueTicket } = await import("./ticket");
const { livePerpsExecute, PerpsRefused } = await import("./perps-send");
const { liveBroadcastMainnet } = await import("./send");

const SECRET = "p".repeat(40);
const on: LiveConfig = { enabled: true, perpsEnabled: true, reason: "on", maxTxUsd: "100", maxSlippageBps: 300, submitPerMin: 6 };
const off: LiveConfig = { ...on, enabled: false, reason: "Mainnet broadcast is switched off" };
const user = Keypair.generate(), keeper = Keypair.generate(), executor = Keypair.generate();
keys.keeper = keeper.publicKey.toBase58();

function perpTx(lamports = 1) {
  const ixs = [user, keeper, executor].map((k) => SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: user.publicKey, lamports }));
  const t = new VersionedTransaction(new TransactionMessage({ payerKey: user.publicKey, recentBlockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", instructions: ixs }).compileToV0Message());
  t.sign([keeper]);
  return t;
}
const b64 = (t: VersionedTransaction) => Buffer.from(t.serialize()).toString("base64");
async function ticketFor(t: VersionedTransaction, o: { presigned?: string[]; kind?: "perps" | "swap"; close?: boolean } = {}) {
  return issueTicket({ v: 1, kind: o.kind ?? "perps", wallet: user.publicKey.toBase58(), messageHash: await messageHashOf(t), notionalUsd: "10.00", exp: Date.now() + 60_000,
    perps: { action: o.close ? "decrease-position" : "increase-position", positionPubkey: "Pos111", asset: "SOL", side: "long", collateralUsd: "10.00", sizeUsd: "20", leverage: "2", jupiterSigners: [keeper.publicKey.toBase58(), executor.publicKey.toBase58()], presigned: o.presigned ?? [keeper.publicKey.toBase58()] } }, SECRET);
}
function execMock() {
  const calls: { url: string; body: { action: string; serializedTxBase64: string } }[] = [];
  const f = (async (url: string, init: { body: string }) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ action: "increase-position", txid: "5".repeat(88) }), { status: 200 }); }) as unknown as typeof fetch;
  return { f, calls };
}

describe("perps live policy", () => {
  const base = { action: "increase-position" as const, inspectionOk: true, simulationOk: true, keeperPresigned: true, slippageBps: 100, collateralUsd: 10, leverage: 2, inputToken: "USDC" };
  it("pauses increases independently and leaves wallet-approved closes available", () => {
    const paused = { ...on, perpsEnabled: false };
    expect(perpReadiness(paused)).toMatchObject({ open: false, close: true });
    expect(perpReadiness(off)).toMatchObject({ open: false, close: false });
    expect(perpReadiness(on)).toMatchObject({ open: true, close: true, maxLeverage: 20, maxCollateralUsd: "100" });
    expect(decidePerpLive(paused, base).eligible).toBe(false);
    expect(decidePerpLive(paused, { ...base, action: "decrease-position" }).eligible).toBe(true);
  });
  it("eligible at $10 USDC collateral, 2x, with inspection + simulation + keeper pre-sign", () => expect(decidePerpLive(on, base)).toEqual({ eligible: true, reasons: [] }));
  it("refuses: kill switch, < $10, > cap, leverage > 20x, non-USDC, failed simulation, no keeper", () => {
    expect(decidePerpLive(off, base).eligible).toBe(false);
    expect(decidePerpLive(on, { ...base, collateralUsd: 9.99 }).reasons.join()).toMatch(/below the \$10/);
    expect(decidePerpLive(on, { ...base, collateralUsd: 100.01 }).reasons.join()).toMatch(/exceeds the per-transaction limit/);
    expect(decidePerpLive(on, { ...base, leverage: 25 }).reasons.join()).toMatch(/beta limit/);
    expect(decidePerpLive(on, { ...base, inputToken: "SOL" }).reasons.join()).toMatch(/USDC only/);
    expect(decidePerpLive(on, { ...base, simulationOk: false }).reasons.join()).toMatch(/simulation/);
    expect(decidePerpLive(on, { ...base, keeperPresigned: false }).reasons.join()).toMatch(/keeper/);
  });
  it.each(["increase-position", "decrease-position"] as const)("respects the operator slippage limit for %s", (action) => {
    expect(decidePerpLive(on, { ...base, action, slippageBps: 301 }).reasons.join()).toMatch(/Slippage/);
    expect(decidePerpLive(on, { ...base, action, slippageBps: NaN }).eligible).toBe(false);
    expect(decidePerpLive(on, { ...base, action, slippageBps: 300 }).eligible).toBe(true);
  });
  it("close requests skip collateral/leverage checks but keep every other gate", () => {
    expect(decidePerpLive(on, { action: "decrease-position", inspectionOk: true, simulationOk: true, keeperPresigned: true, slippageBps: 100, collateralUsd: null, leverage: null }).eligible).toBe(true);
    expect(decidePerpLive(off, { action: "decrease-position", inspectionOk: true, simulationOk: true, keeperPresigned: true, slippageBps: 100, collateralUsd: null, leverage: null }).eligible).toBe(false);
  });
});

describe("livePerpsExecute (mocked Jupiter execute; no network, no funds)", () => {
  it("rechecks a pause after preparation, without disabling full closes", async () => {
    const t = perpTx(); const open = await ticketFor(t); const close = await ticketFor(t, { close: true }); t.sign([user]);
    const m = execMock();
    const opts = { cfg: { ...on, perpsEnabled: false }, secret: SECRET, signedBase64: b64(t), fetchImpl: m.f };
    await expect(livePerpsExecute({ ...opts, ticket: open })).rejects.toThrow(/disabled/);
    expect(m.calls).toHaveLength(0);
    await livePerpsExecute({ ...opts, ticket: close });
    expect(m.calls[0]?.body.action).toBe("decrease-position");
  });
  it("sends the user-signed request to Jupiter's execute endpoint with the ticket's action", async () => {
    const t = perpTx(); const tk = await ticketFor(t); t.sign([user]);
    const m = execMock();
    const r = await livePerpsExecute({ cfg: on, secret: SECRET, ticket: tk, signedBase64: b64(t), fetchImpl: m.f });
    expect(r.txid).toHaveLength(88);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.url).toBe("https://perps-api.jup.ag/v2/transaction/execute");
    expect(m.calls[0]!.body.action).toBe("increase-position");
  });
  it("refuses before any network call: kill switch, bad ticket, swap ticket, unsigned, tampered, keeper not pre-signed", async () => {
    const t = perpTx(); const tk = await ticketFor(t); const unsigned = b64(t); t.sign([user]); const signed = b64(t);
    const m = execMock();
    await expect(livePerpsExecute({ cfg: off, secret: SECRET, ticket: tk, signedBase64: signed, fetchImpl: m.f })).rejects.toThrow(/switched off/);
    await expect(livePerpsExecute({ cfg: on, secret: "x".repeat(40), ticket: tk, signedBase64: signed, fetchImpl: m.f })).rejects.toThrow(/invalid/);
    await expect(livePerpsExecute({ cfg: on, secret: SECRET, ticket: await ticketFor(t, { kind: "swap" }), signedBase64: signed, fetchImpl: m.f })).rejects.toThrow(PerpsRefused);
    await expect(livePerpsExecute({ cfg: on, secret: SECRET, ticket: tk, signedBase64: unsigned, fetchImpl: m.f })).rejects.toThrow(/Missing signature/);
    await expect(livePerpsExecute({ cfg: on, secret: SECRET, ticket: await ticketFor(t, { presigned: [] }), signedBase64: signed, fetchImpl: m.f })).rejects.toThrow(/keeper did not pre-sign/);
    const other = perpTx(2); other.sign([user]);
    await expect(livePerpsExecute({ cfg: on, secret: SECRET, ticket: tk, signedBase64: b64(other), fetchImpl: m.f })).rejects.toThrow(/hash mismatch/);
    expect(m.calls).toHaveLength(0);
  });
  it("the spot broadcaster refuses perps tickets", async () => {
    const t = perpTx(); const tk = await ticketFor(t); t.sign([user]);
    await expect(liveBroadcastMainnet({ cfg: on, secret: SECRET, ticket: tk, signedBase64: b64(t), rpcUrl: "http://127.0.0.1:1" })).rejects.toThrow(/perps tickets/);
  });
});
