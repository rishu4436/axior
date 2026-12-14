import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { decodeMint } from "@axior/solana/token2022";
import { byId } from "@axior/asset-registry";
import { fixture } from "./fixtures";
import {
  backtestFundingCarry, concentration, derivativesPositioning, dexLiquidity, fundamentals, hlCurrent, hlHistory, holderDeltas, holderGrowth, parseTopHolders, parseTrades,
  poolActivity, rwaVenues, stablecoinPeg, supplyBreakdown, technicals, tokenSecurity, topTraders, tradeFlow, underlyingSummary, venueTickers, type FundingPoint,
} from "./analytics";
import { stableStringify, type SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/test", fetchedAt: "2026-12-05T08:37:00.000Z" };
const d = (n: string) => (fixture(n) as { data: any }).data;
const AT = "2026-12-05T09:00:00.000Z";

describe("fundamentals", () => {
  it("computes ratios from /coins/solana and is deterministic", () => {
    const a = fundamentals("sol", d("coin-solana"), S), b = fundamentals("sol", d("coin-solana"), S);
    const v = a.value as any;
    expect(v.marketCapUsd).toBeGreaterThan(0);
    expect(v.fdvToMcap).toBeGreaterThanOrEqual(1);
    expect(v.turnover24h).toBeCloseTo(v.volume24hUsd / v.marketCapUsd, 10);
    expect(a.id).toBe(b.id);
    expect(a.metrics!.find((x) => x.label === "Market cap")!.value).toBe(v.marketCapUsd);
  });
  it("stablecoin peg for USDC uses bps bands, no speculative indicators", () => {
    const f = stablecoinPeg("usdc", d("coin-usd-coin"), S);
    const v = f.value as any;
    expect(Math.abs(v.deviationBps)).toBeLessThan(100);
    expect(["ON_PEG", "MINOR_DEVIATION"]).toContain(v.state);
  });
  it("supply breakdown reads supply_data", () => {
    const f = supplyBreakdown("sol", d("supply-solana"), S);
    expect((f.value as any).circulating_supply).toBeGreaterThan(0);
    expect(f.availability).toBe("PARTIAL"); // non_circulating_supply is null in the capture
  });
  it("withholds values instead of inventing them", () => {
    const f = fundamentals("x", { market_data: {} }, S);
    expect(f.availability).toBe("PARTIAL");
    expect((f.value as any).marketCapUsd).toBeNull();
    expect(f.caveats.join(" ")).toMatch(/Missing/);
  });
});

describe("technicals", () => {
  it("daily state from the captured SOL OHLC range", () => {
    const rows = d("ohlc-range-solana-daily") as [number, number, number, number, number][];
    const f = technicals("sol", rows, S);
    const v = f.value as any;
    expect(v.rsi14).toBeGreaterThanOrEqual(0); expect(v.rsi14).toBeLessThanOrEqual(100);
    expect(v.close).toBe(rows[rows.length - 1]![4]);
    expect(v.maxDrawdown90dPct).toBeLessThanOrEqual(0);
    expect(f.caveats[0]).toMatch(/not a forecast/);
  });
  it("refuses with fewer than 30 bars", () => expect(technicals("x", [[1, 1, 1, 1, 1]], S).value).toBeNull());
});

describe("on-chain flow", () => {
  const trades = parseTrades(d("token-trades-bonk"));
  it("parses trades and sums by side, excluding anomalies", () => {
    expect(trades.length).toBeGreaterThan(10);
    const [flow, large, wallets] = tradeFlow("bonk", trades, S);
    const v = flow!.value as any;
    const clean = trades.filter((t) => !t.anomalous);
    expect(v.buyCount + v.sellCount).toBe(clean.length);
    expect(v.buyUsd).toBeCloseTo(clean.filter((t) => t.side === "buy").reduce((s, t) => s + t.usd, 0), 6);
    expect(v.imbalance).toBeGreaterThanOrEqual(-1); expect(v.imbalance).toBeLessThanOrEqual(1);
    expect((large!.value as any).trades.every((t: any) => t.usd >= (large!.value as any).thresholdUsd)).toBe(true);
    expect(wallets!.caveats[0]).toMatch(/NOT a historical top-trader/);
  });
  it("pool activity sums h24 counts", () => {
    const f = poolActivity("bonk", d("token-pools-bonk").data, S);
    expect((f.value as any).buys).toBeGreaterThan(0);
  });
  it("empty trades → EMPTY, never zeros", () => expect(tradeFlow("x", [], S)[0]!.availability).toBe("EMPTY"));
});

describe("holders and smart money", () => {
  it("concentration from top holders + distribution buckets", () => {
    const f = concentration("bonk", parseTopHolders(d("top-holders-bonk")), d("token-info-bonk"), [S]);
    const v = f.value as any;
    expect(v.top10Pct).toBeCloseTo(40.7814, 3);
    expect(v.holderCount).toBeGreaterThan(100_000);
    expect(f.caveats.join(" ")).toMatch(/unlabelled ≠ individual/);
  });
  it("holder growth from holders chart", () => {
    const f = holderGrowth("bonk", d("holders-chart-bonk"), S);
    expect((f.value as any).latest).toBeGreaterThan(0);
    expect(f.series![0]!.points.length).toBeGreaterThan(5);
  });
  it("holder deltas need two snapshots", () => {
    const cur = parseTopHolders(d("top-holders-bonk"));
    expect(holderDeltas("bonk", null, { at: AT, holders: cur.holders }, S).availability).toBe("NOT_COLLECTED");
    const prev = { at: "2026-12-04T09:00:00Z", holders: cur.holders.slice(1).map((h, i) => (i === 0 ? { ...h, amount: (h.amount ?? 0) + 5 } : h)) };
    const f = holderDeltas("bonk", prev, { at: AT, holders: cur.holders }, S);
    expect((f.value as any).newEntrants).toBe(1);
    expect((f.value as any).distributing).toBe(1);
  });
  it("top traders where supported (NVDAx), labelled unknown otherwise", () => {
    const f = topTraders("nvdax", d("top-traders-nvdax"), S);
    expect((f.value as any).traders.length).toBeGreaterThan(0);
    expect(f.table!.rows.some((r) => r[1] === "unknown")).toBe(true);
  });
  it("BONK top traders fixture is a recorded 404", () => expect((fixture("top-traders-bonk") as any).error.code).toBe("NOT_FOUND"));
});

describe("liquidity and venues", () => {
  it("DEX liquidity sums reserves and reports top-pool share", () => {
    const f = dexLiquidity("bonk", d("token-pools-bonk"), S);
    const v = f.value as any;
    expect(v.totalReserveUsd).toBeGreaterThan(0);
    expect(v.topPoolSharePct).toBeGreaterThan(0); expect(v.topPoolSharePct).toBeLessThanOrEqual(100);
    expect(f.caveats[0]).toMatch(/not executable depth/);
  });
  it("venue tickers compute dispersion and depth", () => {
    const f = venueTickers("bonk", d("tickers-bonk"), S);
    expect((f.value as any).venues).toBeGreaterThan(0);
  });
  it("RWA venues group tokenized products and never claim the underlying price", () => {
    const f = rwaVenues("nvdax", d("rwa-tickers-nvidia"), S, "nvidia-xstock");
    const v = f.value as any;
    expect(v.products.length).toBeGreaterThan(1);
    expect(f.caveats.join(" ")).toMatch(/not the underlying equity price/);
  });
});

describe("derivatives and funding", () => {
  it("cross-venue positioning never annualizes or averages funding", () => {
    const f = derivativesPositioning("sol", d("derivatives"), { coinId: "solana", indexId: "SOL" }, S);
    const v = f.value as any;
    expect(v.venues).toBeGreaterThan(1);
    expect(stableStringify(v)).not.toMatch(/annualized/i);
    expect(f.method).toMatch(/no cross-venue average/);
  });
  it("underlyings summary", () => {
    expect((underlyingSummary("sol", d("underlyings-coins"), "solana", S).value as any).openInterestUsd).toBeGreaterThan(0);
    expect(underlyingSummary("x", d("underlyings-coins"), "not-a-coin", S).availability).toBe("ASSET_UNSUPPORTED");
  });
  const raw = fixture("hl/funding-sol-page1") as unknown as { time: number; fundingRate: string; premium: string }[];
  const pts: FundingPoint[] = raw.map((p) => ({ t: p.time, rate: Number(p.fundingRate), premium: Number(p.premium) }));
  it("Hyperliquid history: hourly coverage and annualization on the venue interval", () => {
    const f = hlHistory("sol", "SOL", pts, AT);
    const v = f.value as any;
    expect(v.points).toBe(pts.length);
    expect(v.last7d.annualizedPct).toBeCloseTo(v.last7d.meanHourly * 8760 * 100, 8);
    expect(v.coveragePct).toBeGreaterThan(90);
  });
  it("Hyperliquid current context", () => {
    const [meta, ctxs] = fixture("hl/meta-and-ctxs") as unknown as [any, any[]];
    const i = meta.universe.findIndex((u: any) => u.name === "SOL");
    const f = hlCurrent("sol", { coin: "SOL", funding: Number(ctxs[i].funding), openInterestBase: Number(ctxs[i].openInterest), markPx: Number(ctxs[i].markPx), oraclePx: Number(ctxs[i].oraclePx), premium: Number(ctxs[i].premium), dayNtlVlm: Number(ctxs[i].dayNtlVlm), maxLeverage: meta.universe[i].maxLeverage }, AT);
    expect((f.value as any).annualizedPct).toBeCloseTo(Number(ctxs[i].funding) * 876000, 6);
    expect(hlCurrent("x", undefined, AT).availability).toBe("ASSET_UNSUPPORTED");
  });
  it("funding carry chart closes at net P&L even when the final fee changes its sign", () => {
    const rates = Array.from({ length: 48 }, (_, i) => ({ t: i * 3_600_000, rate: 0.00005, premium: null }));
    const r = backtestFundingCarry("SOL", rates, { notionalUsd: 10_000, entryThresholdApr: 10, exitThresholdApr: 0, lookbackHours: 24, feeBpsPerSide: 4.5 });
    expect(r).toMatchObject({ trades: 2, fundingPnlUsd: 12, feesUsd: 18, netPnlUsd: -6 });
    expect(r.equity.at(-1)).toEqual([rates.at(-1)!.t, r.netPnlUsd]);
  });
  it("funding carry backtest has no look-ahead and charges fees", () => {
    const flat = Array.from({ length: 100 }, (_, i) => ({ t: i * 3600_000, rate: 0.0001, premium: null }));
    const r = backtestFundingCarry("SOL", flat, { notionalUsd: 10_000, entryThresholdApr: 10, exitThresholdApr: 0, lookbackHours: 24, feeBpsPerSide: 5 });
    // enters at hour index 23 (first full window), accrues from index 24 → 76 hours
    expect(r.hoursInPosition).toBe(76);
    expect(r.fundingPnlUsd).toBeCloseTo(76 * 1, 8);
    expect(r.feesUsd).toBeCloseTo(2 * 2 * 10_000 * 5 / 10_000, 8);
    // perturbing future rates must not change decisions made earlier
    const spiked = flat.map((p, i) => (i >= 90 ? { ...p, rate: -0.01 } : p));
    const r2 = backtestFundingCarry("SOL", spiked, { notionalUsd: 10_000, entryThresholdApr: 10, exitThresholdApr: 0, lookbackHours: 24, feeBpsPerSide: 5 });
    expect(r2.equity[89]![1]).toBeCloseTo(r.equity[89]![1], 8);
    const real = backtestFundingCarry("SOL", pts, { notionalUsd: 10_000, entryThresholdApr: 5, exitThresholdApr: 0, lookbackHours: 24, feeBpsPerSide: 4.5 });
    expect(real.assumptions.join(" ")).toMatch(/not applicable to Jupiter Perps/);
  });
});

describe("token security", () => {
  const nvdax = JSON.parse(readFileSync(resolve(__dirname, "../../solana/src/__fixtures__/rwa-accounts.json"), "utf8")).nvdaxMint;
  const pyusd = fixture("rpc/mint-pyusd") as unknown as { data: string; owner: string };
  const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
  it("regulated xStock controls are ISSUER_CONTROL, not RISK", () => {
    const asset = byId("nvdax")!;
    const f = tokenSecurity({ subject: "nvdax", asset, mint: decodeMint(b64(nvdax.data)), mintOwner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", issuerName: "Backed Assets (JE) Limited", cgInfo: d("token-info-nvdax"), sources: [S] });
    const checks = (f.value as any).checks as { id: string; status: string }[];
    expect(checks.find((c) => c.id === "permanent_delegate")!.status).toBe("ISSUER_CONTROL");
    expect(checks.find((c) => c.id === "honeypot")!.status).toBe("UNKNOWN");
    expect(checks.some((c) => c.status === "RISK")).toBe(false);
  });
  it("the same controls on a token without a disclosed issuer are flagged", () => {
    const f = tokenSecurity({ subject: "x", asset: { categories: ["TOKEN_2022"], issuerId: null, tokenProgram: "", mint: "" }, mint: decodeMint(b64(nvdax.data)), mintOwner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", sources: [S] });
    const checks = (f.value as any).checks as { id: string; status: string }[];
    expect(checks.find((c) => c.id === "permanent_delegate")!.status).toBe("RISK");
    expect(checks.find((c) => c.id === "freeze_authority")!.status).toBe("WARN");
  });
  it("decodes TransferFeeConfig on a live Token-2022 mint (PYUSD)", () => {
    const mi = decodeMint(b64(pyusd.data));
    expect(mi.extensions).toContain("TransferFeeConfig");
    expect(mi.transferFee).not.toBeNull();
    expect(mi.transferFee!.newerBps).toBeGreaterThanOrEqual(0);
    expect(mi.transferFee!.newerBps).toBeLessThanOrEqual(10_000);
    const f = tokenSecurity({ subject: "pyusd", asset: null, mint: mi, mintOwner: pyusd.owner, sources: [S] });
    expect((f.value as any).checks.find((c: any) => c.id === "transfer_fee")).toBeDefined();
  });
  it("GT score never implies safety", () => {
    const f = tokenSecurity({ subject: "bonk", asset: byId("bonk")!, mint: null, mintOwner: null, cgInfo: d("token-info-bonk"), sources: [S] });
    expect(f.availability).toBe("PARTIAL");
    expect(f.table!.rows.find((r) => r[0] === "GeckoTerminal score")![2]).toMatch(/not a safety guarantee/);
  });
});
