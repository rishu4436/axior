import { beforeEach, describe, expect, it, vi } from "vitest";
import { USDC_MINT } from "@axior/asset-registry";
import { JLP_ASSETS, increaseResponseSchema } from "@axior/perps";
import capture from "../../../../../packages/perps/src/__fixtures__/increase-build.json";

const { buildClose, buildIncrease, fetchOpenPositions, liveConfig } = vi.hoisted(() => ({
  buildClose: vi.fn(), buildIncrease: vi.fn(), fetchOpenPositions: vi.fn(), liveConfig: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../context", () => ({ ctx: () => ({}) }));
vi.mock("./policy", () => ({ liveConfig }));
vi.mock("@axior/perps", async (orig) => ({ ...(await orig<typeof import("@axior/perps")>()), buildClose, buildIncrease, fetchOpenPositions }));
const { preparePerpClose, preparePerpIncrease } = await import("../perps");

const { positionPubkey, request: { walletAddress } } = capture;
const increase = { ...capture.request, asset: "SOL", side: "long", inputToken: "USDC" } as const;
const close = { walletAddress, positionPubkey, maxSlippageBps: "100" };
const position = { positionPubkey, marketMint: JLP_ASSETS[0]!.mint, side: "long", collateral: "20", leverage: "2" };
const quote = {
  transferTokenMint: USDC_MINT, transferAmountToken: "19822000", transferAmountUsd: "19821000",
  sizeUsdDelta: "40000000", side: "long", closeFeeUsd: "24000", outstandingBorrowFeeUsd: "20",
  priceImpactFeeUsd: "4000", totalFeeUsd: "28020", pnlAfterFeesUsd: "-179000", pnlAfterFeesPercent: "-0.895",
};

describe("Jupiter responses before inspection or ticket issue", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    liveConfig.mockReturnValue({ enabled: false, perpsEnabled: false, maxTxUsd: "100", maxSlippageBps: 300 });
    fetchOpenPositions.mockResolvedValue({ positions: [position], unreadableCount: 1 });
    buildIncrease.mockResolvedValue(increaseResponseSchema.parse({ ...capture, serializedTxBase64: null }));
  });
  it("accepts the captured wallet, market and side, with no authority to sign a missing transaction", async () => {
    const p = await preparePerpIncrease(increase);
    expect(p.live.eligible).toBe(false);
    expect(p.positionPubkey).toBe(positionPubkey);
  });
  it.each([{ asset: "BTC" }, { walletAddress: USDC_MINT }, { side: "short" }] as const)("rejects a different position %j", async (change) => {
    await expect(preparePerpIncrease({ ...increase, ...change })).rejects.toMatchObject({ code: "POSITION_MISMATCH" });
    expect(liveConfig).not.toHaveBeenCalled();
  });
  it("fails closed when the quoted leverage exceeds the beta maximum", async () => {
    buildIncrease.mockResolvedValue({ positionPubkey, quote: { ...capture.quote, leverage: "20.01" } });
    await expect(preparePerpIncrease(increase)).rejects.toMatchObject({ code: "INVALID_EXPOSURE" });
  });
  it("uses the USDC token amount even when its USD equivalent differs", async () => {
    buildClose.mockResolvedValue({ positionPubkey, quote, serializedTxBase64: null });
    const p = await preparePerpClose(close);
    expect(Number(p.quote.receiveUsdc)).toBe(19.822);
    expect(p.live.ticket).toBeUndefined();
  });
  it.each([
    { positionPubkey: "other", quote },
    { positionPubkey, quote: { ...quote, side: "short" } },
    { positionPubkey, quote: { ...quote, transferTokenMint: position.marketMint } },
    { positionPubkey, quote: { ...quote, transferAmountToken: "-1" } },
  ])("refuses inconsistent position or payout data before inspection", async (response) => {
    buildClose.mockResolvedValue(response);
    await expect(preparePerpClose(close)).rejects.toMatchObject({ status: 422 });
    expect(liveConfig).not.toHaveBeenCalled();
  });
  it("distinguishes incomplete position data from a closed position", async () => {
    fetchOpenPositions.mockResolvedValue({ positions: [], unreadableCount: 1 });
    await expect(preparePerpClose(close)).rejects.toMatchObject({ code: "INCOMPLETE_POSITIONS" });
    expect(buildClose).not.toHaveBeenCalled();
  });
});
