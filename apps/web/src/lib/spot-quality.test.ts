import { describe, expect, it } from "vitest";
import type { Fill } from "@axior/paper-trading";
import type { StoredReceipt } from "../store/app";
import type { ApiOk } from "./api";
import type { PriceMap } from "./types";
import { captureBenchmark, paperSpotQuality, spotQuality } from "./spot-quality";

const now = 1_797_200_000_000;
const usdc = { id: "usdc", coingeckoId: "usd-coin", verification: "VERIFIED" } as const;
const asset = { id: "nvdax", coingeckoId: "nvidia-xstock", verification: "VERIFIED" } as const;
const marks = (age = 10_000, cacheStatus = "HIT"): ApiOk<PriceMap> => ({
  ok: true,
  data: {
    "nvidia-xstock": { usd: 125, lastUpdatedAt: now - age, change24h: null },
    solana: { usd: 100, lastUpdatedAt: now - 20_000, change24h: null },
  },
  meta: { source: "coingecko:/simple/price", fetchedAt: now - 1000, cacheStatus },
});
const receipt: StoredReceipt = {
  classification: "FORK", cluster: "local", signature: "test", slot: 1, wallet: "local", messageHash: "hash",
  inputSymbol: "USDC", inputDecimals: 6, outputSymbol: "NVDAx", outputDecimals: 8, feeLamports: "12000",
  quotedInAtomic: "25000000", quotedOutAtomic: "19950000", minimumOutAtomic: "19800000",
  actualInAtomic: "25000000", actualOutAtomic: "19900000", shortfallBps: "25.06", minimumRespected: true,
  computeUnitsConsumed: null, reconciledAt: now + 20_000,
};

describe("spot execution report", () => {
  it("captures the pre-build price rather than refreshing at settlement and adds only the network fee", () => {
    const snapshot = marks();
    const benchmark = captureBenchmark(usdc, asset, snapshot, now);
    snapshot.data["nvidia-xstock"]!.usd = 999;
    expect(benchmark.market).toEqual({ usd: 125, observedAt: now - 10_000 });
    const q = spotQuality({ ...receipt, benchmark });
    expect(q.quotePrice?.toString(6)).toBe("125.313283");
    expect(q.fillPrice?.toString(6)).toBe("125.628141");
    expect(q.feeUsd?.toString()).toBe("0.0012");
    expect(q.reference?.gap.toString()).toBe("0.125");
    expect(q.reference?.gapBps.toString(3)).toBe("50.251");
    expect(q.reference?.total?.toString()).toBe("0.1262");
  });

  it("inverts the price convention on sells and preserves favorable execution", () => {
    const q = spotQuality({ ...receipt, inputSymbol: "NVDAx", inputDecimals: 8, outputSymbol: "USDC", outputDecimals: 6,
      actualInAtomic: "20000000", actualOutAtomic: "25200000", minimumOutAtomic: "24000000",
      quotedInAtomic: "20000000", quotedOutAtomic: "25000000", benchmark: captureBenchmark(asset, usdc, marks(), now) });
    expect(q.fillPrice?.toString()).toBe("126");
    expect(q.quotePrice?.toString()).toBe("125");
    expect(q.reference?.gapBps.toString()).toBe("-80");
    expect(q.reference?.total?.toString()).toBe("-0.1988");
  });

  it("withholds the reference on stale, future, missing or unverified prices", () => {
    for (const p of [marks(120_000), marks(-10), marks(100, "STALE"), undefined]) {
      expect(captureBenchmark(usdc, asset, p, now).market).toBeNull();
    }
    expect(captureBenchmark(usdc, { ...asset, verification: "UNVERIFIED" }, marks(), now).reason).toBe("UNSUPPORTED");
    const q = spotQuality(receipt);
    expect(q.reference).toBeNull();
    expect(q.output.toString()).toBe("0.199");
    expect(q.min.toString()).toBe("0.198");
    expect(q.fee.toString()).toBe("0.000012");
  });

  it("keeps the price difference but withholds the total without a SOL price", () => {
    const p = marks();
    p.data.solana!.lastUpdatedAt = null;
    const q = spotQuality({ ...receipt, benchmark: captureBenchmark(usdc, asset, p, now) });
    expect(q.reference?.gap.toString()).toBe("0.125");
    expect(q.reference?.total).toBeNull();
  });

  it("accounts for paper fee and shortfall separately and skips perpetuals", () => {
    const fill: Fill = { id: "f", clientOrderId: "o", at: now, symbol: "SOL", assetId: "sol", instrument: "SPOT", side: "BUY",
      referencePrice: "100", quantity: "2", fillPrice: "100.1", fee: "0.2002", realizedPnl: null, priceSource: "coingecko:simple/price", priceObservedAt: now - 1000 };
    expect(paperSpotQuality(fill)?.gapBps.toString()).toBe("10");
    expect(paperSpotQuality(fill)?.total?.toString()).toBe("0.4002");
    expect(paperSpotQuality({ ...fill, side: "SELL" })?.gapBps.toString()).toBe("-10");
    expect(paperSpotQuality({ ...fill, instrument: "PERP", assetId: "btc" })).toBeNull();
  });
});
