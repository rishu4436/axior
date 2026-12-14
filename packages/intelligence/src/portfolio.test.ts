import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures";
import { preTradeAssessment, walletActivity, walletComposition, walletPerformance, walletTransfers, type ValuedHolding } from "./analytics";
import type { SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/test", fetchedAt: "2026-12-05T08:37:00.000Z" };
const d = (n: string) => (fixture(n) as { data: any }).data;
const h = (p: Partial<ValuedHolding>): ValuedHolding => ({ mint: "m", assetId: null, symbol: null, category: "crypto", issuerId: null, issuerName: null, amount: 1, priceUsd: 1, ...p });

describe("portfolio intelligence (P4)", () => {
  it("keeps concentration invariant when the same asset spans multiple accounts", () => {
    const sol = h({ mint: "wrapped", symbol: "SOL", assetId: "sol", priceUsd: 50 });
    const split = walletComposition("w", [sol, sol], [S]);
    const combined = walletComposition("w", [{ ...sol, amount: 2 }], [S]);
    expect(split.value).toEqual(combined.value);
    expect(split.value).toMatchObject({ valuedHoldings: 1, totalUsd: 100, hhi: 10000, top1Pct: 100 });
    expect(split.table!.rows).toEqual(combined.table!.rows);
    expect(sol.amount).toBe(1);
    const other = h({ mint: "other", symbol: "SOL", category: "unverified", priceUsd: null });
    const mixed = walletComposition("w", [sol, other, other], [S]);
    expect(mixed.value).toMatchObject({ totalUsd: 50, valuedHoldings: 1, unpricedHoldings: 1 });
    expect(mixed.table!.rows.at(-1)![5]).toBeNull();
  });

  it("composition: weights, HHI, category and issuer exposure; unpriced tokens listed but never valued", () => {
    const f = walletComposition("w", [
      h({ mint: "a", symbol: "SOL", amount: 10, priceUsd: 60 }),
      h({ mint: "b", symbol: "USDC", category: "stablecoin", amount: 200, priceUsd: 1 }),
      h({ mint: "c", symbol: "NVDAx", category: "tokenized_equity", issuerId: "backed", issuerName: "Backed Assets", amount: 1, priceUsd: 200 }),
      h({ mint: "x", symbol: null, category: "unverified", amount: 1e9, priceUsd: null }),
    ], [S]);
    const v = f.value as any;
    expect(v.totalUsd).toBe(1000);
    expect(v.top1Pct).toBeCloseTo(60);
    expect(v.hhi).toBeCloseTo((0.36 + 0.04 + 0.04) * 10_000);
    expect(v.issuerPct["Backed Assets"]).toBeCloseTo(20);
    expect(v.unpricedHoldings).toBe(1);
    expect(f.availability).toBe("PARTIAL");
    expect(f.table!.rows.at(-1)![5]).toBeNull();
  });
  it("composition with no verified price is PARTIAL, not a zero portfolio", () => {
    const f = walletComposition("w", [h({ category: "unverified", priceUsd: null })], [S]);
    expect(f.value).toBeNull();
    expect(f.availability).toBe("PARTIAL");
  });
  it("performance: CoinGecko P&L shown as CoinGecko's, empty wallet is EMPTY not zero", () => {
    const f = walletPerformance("w", d("wallet-pnl"), S);
    expect((f.value as any).realizedUsd).toBeCloseTo(68995208.05, 1);
    expect(f.title).toMatch(/CoinGecko/);
    const e = walletPerformance("w", { data: { attributes: { total_tokens: 0, token_stats: [] } } }, S);
    expect(e.availability).toBe("EMPTY");
    expect(e.value).toBeNull();
  });
  it("activity: recent trades with volume and source timestamp", () => {
    const f = walletActivity("w", d("wallet-trades"), S);
    expect((f.value as any).trades).toBeGreaterThan(0);
    expect(f.sources[0]!.sourceTimestamp).toMatch(/^2026-12-0/);
  });
  it("pre-trade: small order has no size cautions; large order is flagged; never blocks", () => {
    const pools = d("token-pools-nvdax");
    const base = { subject: "nvdax", symbol: "NVDAx", mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", category: "tokenized_equity" as const, side: "buy" as const, pools, refPriceUsd: 135, refAt: "2026-12-05T08:37:00.000Z", nowMs: Date.parse("2026-12-05T08:38:00.000Z"), sources: [S] };
    const small = preTradeAssessment({ ...base, sizeUsd: 100 });
    expect((small.value as any).flags.filter((x: any) => x.level === "caution")).toEqual([]);
    expect(small.availability).toBe("AVAILABLE");
    const big = preTradeAssessment({ ...base, sizeUsd: 500_000, quotePriceUsd: 138, usSessionOpen: false });
    const codes = (big.value as any).flags.map((x: any) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["size_vs_reserves", "impact_estimate", "quote_vs_reference", "market_closed"]));
    expect((big.value as any).quoteVsRefBps).toBeCloseTo(222.2, 0);
    expect(big.caveats[0]).toMatch(/never blocks/);
  });
  it("pre-trade without pools or price is EMPTY with explicit flag", () => {
    const f = preTradeAssessment({ subject: "x", symbol: "X", category: "crypto", side: "sell", sizeUsd: 10, pools: null, refPriceUsd: null, refAt: null, sources: [] });
    expect(f.availability).toBe("EMPTY");
    expect((f.value as any).flags[0].code).toBe("no_pool_data");
  });
  it("stablecoin peg deviation is a caution", () => {
    const f = preTradeAssessment({ subject: "usdc", symbol: "USDC", category: "stablecoin", side: "buy", sizeUsd: 10, pools: d("token-pools-usdc"), refPriceUsd: 0.99, refAt: new Date().toISOString(), sources: [S] });
    expect((f.value as any).flags.map((x: any) => x.code)).toContain("peg_deviation");
  });
  it("pool price is read from the token's own side (USDC is the quote token in its top pools)", () => {
    const f = preTradeAssessment({ subject: "usdc", symbol: "USDC", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", category: "stablecoin", side: "buy", sizeUsd: 10, pools: d("token-pools-usdc"), refPriceUsd: 1, refAt: new Date().toISOString(), sources: [S] });
    expect(Math.abs((f.value as any).poolVsRefBps)).toBeLessThan(50);
    const unknown = preTradeAssessment({ subject: "usdc", symbol: "USDC", category: "stablecoin", side: "buy", sizeUsd: 10, pools: d("token-pools-usdc"), refPriceUsd: 1, refAt: new Date().toISOString(), sources: [S] });
    expect((unknown.value as any).poolVsRefBps).toBeNull();
  });
});

describe("wallet transfers (§10.1)", () => {
  const W = "WaLLet1111111111111111111111111111111111111";
  const raw = { data: [
    { attributes: { block_timestamp: "2026-12-08T10:00:00Z", tx_hash: "t1", token_address: "M1", amount: "5", from_address: "X", to_address: W, symbol: "USDC" } },
    { attributes: { block_timestamp: "2026-12-08T11:00:00Z", tx_hash: "t2", token_address: "M1", amount: "2", from_address: W, to_address: "Y", symbol: "USDC" } },
    { attributes: { block_timestamp: "2026-12-08T12:00:00Z", tx_hash: "t3", direction: "IN", token_address: "M2", amount: "1", from_address: "Z", to_address: "Q" } },
  ] };
  it("separates in/out and never treats transfers as trades", () => {
    const f = walletTransfers("w", raw, S, W);
    expect(f.value).toMatchObject({ transfers: 3, in: 2, out: 1, unknown: 0, newest: "2026-12-08T12:00:00Z" });
    expect(f.method).toMatch(/never counted as buys, sells or P&L/);
  });
  it("empty is EMPTY, not zero", () => expect(walletTransfers("w", { data: [] }, S, W).availability).toBe("EMPTY"));
});
