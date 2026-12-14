import { beforeEach, describe, expect, it, vi } from "vitest";
import { JUPITER_PERPS_KEEPER_SIGNER } from "@axior/perps";
import { signatureId, type PerpRequest } from "../../lib/perp-request";

const { rpc, fetchTradeByTx } = vi.hoisted(() => ({ rpc: vi.fn(), fetchTradeByTx: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../context", () => ({ ctx: () => ({ rpcUrl: "local-mock" }) }));
vi.mock("@axior/solana", async (orig) => ({ ...(await orig<typeof import("@axior/solana")>()), rpc }));
vi.mock("@axior/perps", async (orig) => ({ ...(await orig<typeof import("@axior/perps")>()), fetchTradeByTx }));
const { perpRequestStatus } = await import("../perps");

const request: PerpRequest = { txid: "tx", wallet: "owner", action: "increase-position", positionPubkey: "position", submittedAt: Date.now() };
const confirmation = { value: [{ confirmationStatus: "confirmed", slot: 123, err: null }] };
const trade = { txHash: "tx", owner: "owner", action: "Increase", positionPubkey: "position", size: "20.00", orderType: "Market" };
function confirmed(keeper = JUPITER_PERPS_KEEPER_SIGNER) {
  const accountKeys = [{ pubkey: "owner", signer: true }, { pubkey: keeper, signer: true }];
  rpc.mockResolvedValueOnce(confirmation).mockResolvedValueOnce({ meta: { err: null }, transaction: { message: { accountKeys } } });
}

describe("perpetual order tracking", () => {
  beforeEach(() => { rpc.mockReset(); fetchTradeByTx.mockReset(); });
  it("retains the public signature ID including leading zeroes", () => {
    const sig = new Uint8Array(64);
    expect(() => signatureId(sig)).toThrow();
    sig[63] = 58;
    expect(signatureId(sig)).toBe("1".repeat(63) + "21");
    expect(signatureId(new Uint8Array(64).fill(1))).toBe("2AXDGYSE4f2sz7tvMMzyHvUfcoJmxudvdhBcmiUSo6ijwfYmfZYsKRxboQMPh3R4kUhXRVdtSXFXMheka4Rc4P2");
  });
  it.each([["increase-position", "Increase"], ["decrease-position", "Decrease"]] as const)("confirms %s only with a matching indexed trade", async (action, indexedAction) => {
    confirmed();
    fetchTradeByTx.mockResolvedValue({ ...trade, action: indexedAction });
    expect(await perpRequestStatus({ ...request, action })).toMatchObject({ status: "FILLED", keeperSigned: true });
  });
  it.each([null, { owner: "other" }, { positionPubkey: "other" }, { action: "Decrease" }, { txHash: "other" }, { size: "0" }, { orderType: "Liquidation" }])("waits for index evidence on missing or mismatched trade %o", async (change) => {
    confirmed();
    fetchTradeByTx.mockResolvedValue(change ? { ...trade, ...change } : null);
    expect(await perpRequestStatus(request)).toMatchObject({ status: "AWAITING_INDEX" });
  });
  it("withholds fills on RPC outages and missing keeper signatures", async () => {
    rpc.mockRejectedValueOnce(new Error("timeout"));
    expect((await perpRequestStatus(request)).status).toBe("UNKNOWN");
    confirmed("unexpected");
    expect((await perpRequestStatus(request)).status).toBe("UNKNOWN");
    expect(fetchTradeByTx).not.toHaveBeenCalled();
  });
  it("reports a confirmed failure separately from an unobserved request", async () => {
    rpc.mockResolvedValueOnce({ value: [{ confirmationStatus: "confirmed", slot: 123, err: "failed" }] });
    expect((await perpRequestStatus(request)).status).toBe("FAILED");
    rpc.mockResolvedValue({ value: [null] });
    expect((await perpRequestStatus(request)).status).toBe("SUBMITTED_WAITING_FOR_KEEPER");
    expect((await perpRequestStatus({ ...request, submittedAt: 1 })).status).toBe("EXPIRED_UNSEEN");
  });
});
