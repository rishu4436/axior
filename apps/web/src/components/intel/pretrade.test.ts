import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import { liveSpotDraft, preTradeQuery } from "./pretrade";

describe("Order-linked pre-trade checks", () => {
  it("uses the quoted USDC leg and USD per token in both directions", () => {
    const buy = liveSpotDraft("buy", Dec.from("50"), 110, Dec.from("0.5"));
    const sell = liveSpotDraft("sell", Dec.from("0.5"), 110, Dec.from("50"));
    expect(buy).toEqual({ side: "buy", sizeUsd: 50, quotePriceUsd: 100 });
    expect(sell).toEqual({ side: "sell", sizeUsd: 50, quotePriceUsd: 100 });
    expect(preTradeQuery("sol", sell)).toBe("asset=sol&side=sell&sizeUsd=50&quotePriceUsd=100");
    expect(preTradeQuery("sol", buy)).not.toBe(preTradeQuery("sol", sell));
    expect(preTradeQuery("bonk", sell)).not.toBe(preTradeQuery("sol", sell));
  });
  it("keeps the entered size when the quote expires, omitting the expired price", () => {
    expect(liveSpotDraft("buy", Dec.from("70.75"), null, null)).toEqual({ side: "buy", sizeUsd: 70.75 });
    const sell = liveSpotDraft("sell", Dec.from("0.5"), 110, null);
    expect(preTradeQuery("sol", sell)).toBe("asset=sol&side=sell&sizeUsd=55");
    expect(preTradeQuery("sol", liveSpotDraft("sell", Dec.ONE, null, null))).toBeNull();
  });
  it("sends no request for missing, invalid, or out-of-range amounts", () => {
    for (const sizeUsd of [null, 0, -1, 1e9 + 1, NaN, Infinity]) expect(preTradeQuery("sol", { side: "buy", sizeUsd })).toBeNull();
    for (const quotePriceUsd of [0, -1, NaN, Infinity]) expect(preTradeQuery("sol", { side: "buy", sizeUsd: 10, quotePriceUsd })).toBeNull();
  });
});
