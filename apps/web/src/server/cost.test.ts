import { describe, expect, it, vi } from "vitest";
import { Dec } from "@axior/financial-engine";
import { USDC_MINT, WSOL_MINT } from "@axior/asset-registry";

const quote = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("./jupiter", () => ({ jupiterOrder: quote }));
vi.mock("./lending", () => ({
  getLendingMarkets: async () => ({ borrow: [{
    venue: "jupiter-lend", id: "1", collateral: { mint: WSOL_MINT }, debt: { mint: USDC_MINT },
    maxLtv: 0.8, liquidationThreshold: 0.85, borrowRate: 0.0468, collateralSupplyApr: 0.0346,
  }] }),
}));
vi.mock("./perps", () => ({
  getPerpMarkets: async () => ({ sources: [], markets: [{
    asset: "SOL", markPrice: "100", openingMaxLeverage: "250", permissions: { allowIncreasePosition: true },
    longBorrowRatePerHour: "0.00001", baseFeeBps: "6",
  }] }),
  estimatePerpOpen: () => ({ baseFeeUsd: Dec.from("0.6"), linearImpactFeeUsd: Dec.from("0.1"), liquidationPrice: Dec.from("60") }),
}));

const { buildCostComparison } = await import("./cost");
const compare = (leverage: string) => buildCostComparison({ asset: "SOL", side: "long", notionalUsd: Dec.from("1000"), leverage: Dec.from(leverage) });

describe("holding cost comparison", () => {
  it("leaves incomplete routes visible but never ranks their partial totals", async () => {
    quote.mockRejectedValue(new Error("no quote"));
    const r = await compare("3");
    expect(r.ranking["7"]?.map((row) => row.id)).toEqual(["perp"]);
    const lend = r.strategies.find((s) => s.id === "lend")!;
    expect(lend.liquidationPrice).toBeNull();
    expect(lend.horizons[0]!.missing.length).toBeGreaterThan(0);
    expect(lend.notes.join(" ")).toMatch(/cannot be estimated/);
    expect((await compare("1")).ranking["7"]).toEqual([]);
  });

  it("checks LTV against collateral delivered by the quote", async () => {
    quote.mockResolvedValueOnce({ outAmountAtomic: "9990000000" }) // 9.99 SOL worth $999
      .mockResolvedValueOnce({ inAmountAtomic: "9990000000", outAmountAtomic: "998000000" });
    const r = await compare("5"); // debt $800 > $999 × 80%
    expect(r.strategies.find((s) => s.id === "lend")).toMatchObject({ feasible: false, infeasibleReason: expect.stringMatching(/LTV/) });
    expect(r.ranking["7"]?.map((row) => row.id)).not.toContain("lend");
  });
});
