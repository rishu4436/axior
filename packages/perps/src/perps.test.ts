import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import custodiesFx from "./__fixtures__/custodies.json";
import tradesFx from "./__fixtures__/trades.json";
import buildFx from "./__fixtures__/increase-build.json";
import {
  JLP_ASSETS,
  JUPITER_PERPS_KEEPER_SIGNER,
  JUPITER_PERPS_PROGRAM,
  USDC_CUSTODY,
  bpsOf,
  borrowFeeUsd,
  custodyUtilization,
  decodeCustody,
  fetchOpenPositions,
  hourlyBorrowRate,
  impliedHourlyBorrowRate,
  jupiterLiquidationPrice,
  linearImpactFeeBps,
  reconcilePerpTrade,
  tradeSchema,
} from "./index";

const raw = (k: string) => Buffer.from((custodiesFx.custodies as Record<string, { dataBase64: string; owner: string }>)[k]!.dataBase64, "base64");
const sol = JLP_ASSETS[0]!;

describe("open position completeness", () => {
  const wallet = tradesFx.trader;
  const position = {
    positionPubkey: tradesFx.increase.positionPubkey, marketMint: sol.mint, side: "long",
    size: "20", collateral: "10", leverage: "2", entryPrice: "100", markPrice: "95",
    liquidationPrice: "51", pnlAfterFeesUsd: "-1.01", createdTime: 1, updatedTime: 2,
  };
  const read = (dataList: unknown[]) => fetchOpenPositions(wallet, async () => Response.json({ dataList }));

  it("distinguishes a verified empty wallet from an entirely unreadable list", async () => {
    expect(await read([])).toEqual({ positions: [], unreadableCount: 0 });
    expect(await read([null, { side: "long" }])).toEqual({ positions: [], unreadableCount: 2 });
  });

  it("keeps a valid position available to close even when other rows cannot be verified", async () => {
    const valid = { ...position, owner: wallet };
    expect(await read([{ ...position, size: "" }, valid, { ...position, owner: sol.mint }, { ...position, markPrice: "NaN" }]))
      .toEqual({ positions: [valid], unreadableCount: 3 });
    expect(await read([position])).toEqual({ positions: [position], unreadableCount: 0 });
  });

  it("does not report an empty wallet if Jupiter changes its response envelope", async () => {
    await expect(fetchOpenPositions(wallet, async () => Response.json({}))).rejects.toThrow();
  });
});

describe("Jupiter Perps custody decoding (captured mainnet accounts)", () => {
  it("decodes mint, decimals, fees, permissions for every JLP custody", () => {
    for (const a of JLP_ASSETS) {
      const c = decodeCustody(raw(a.custody));
      expect((custodiesFx.custodies as Record<string, { owner: string }>)[a.custody]!.owner).toBe(JUPITER_PERPS_PROGRAM);
      expect(c.mint).toBe(a.mint);
      expect(c.isStable).toBe(false);
      expect(c.increasePositionBps).toBe(6n); // = documented 0.06% base fee
      expect(c.decreasePositionBps).toBe(6n);
      expect(c.maxLeverageBps).toBe(5_000_000n); // 500x protocol limit (docs)
      expect(c.permissions.allowIncreasePosition).toBe(true);
    }
    expect(decodeCustody(raw(sol.custody)).decimals).toBe(9);
    const usdc = decodeCustody(raw(USDC_CUSTODY));
    expect(usdc.isStable).toBe(true);
    expect(usdc.mint).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  });

  it("derives long borrow rates that reproduce perps-api pool-info (%/hour, within the API's display precision: ±0.00005 %/h, ±0.01 pp utilization)", () => {
    const pi = custodiesFx.poolInfo as Record<string, { longBorrowRatePercent: string; longUtilizationPercent: string; openFeePercent: string }>;
    for (const a of JLP_ASSETS) {
      const c = decodeCustody(raw(a.custody));
      const pctPerHour = hourlyBorrowRate(c).mul("100");
      expect(pctPerHour.toString(4)).toBe(pi[a.asset]!.longBorrowRatePercent);
      expect(custodyUtilization(c).mul("100").toString(2, "TRUNC")).toBe(pi[a.asset]!.longUtilizationPercent);
      expect(Dec.from(c.increasePositionBps).div("100").toString(2)).toBe(Dec.from(pi[a.asset]!.openFeePercent).toString(2));
    }
  });

  it("derives the short borrow rate from the USDC custody including JLP Loans debt", () => {
    const usdc = decodeCustody(raw(USDC_CUSTODY));
    const pi = (custodiesFx.poolInfo as Record<string, { shortBorrowRatePercent: string; shortUtilizationPercent: string }>).SOL!;
    expect(usdc.debt > 0n).toBe(true);
    expect(custodyUtilization(usdc).mul("100").sub(pi.shortUtilizationPercent).abs().lte("0.01")).toBe(true);
    expect(hourlyBorrowRate(usdc).mul("100").sub(pi.shortBorrowRatePercent).abs().lte("0.00005")).toBe(true);
  });
});

describe("fee math and settlement reconciliation against a real executed fill", () => {
  const inc = tradeSchema.parse(tradesFx.increase);
  const dec = tradeSchema.parse(tradesFx.decrease);
  const c = decodeCustody(raw(sol.custody));

  it("reproduces base and linear price-impact fees of the keeper fill to the cent", () => {
    const checks = reconcilePerpTrade(inc, { baseFeeBps: c.increasePositionBps, tradeImpactFeeScalar: c.tradeImpactFeeScalar });
    expect(checks.every((x) => x.match !== false)).toBe(true);
    expect(linearImpactFeeBps(Dec.from(inc.size), c.tradeImpactFeeScalar)).toBe(3n);
  });

  it("the fill settled on-chain with the keeper co-signature", () => {
    const oc = (tradesFx.onChain as Record<string, { err: unknown; signers: string[] } | null>)[inc.txHash]!;
    expect(oc.err).toBeNull();
    expect(oc.signers).toContain(JUPITER_PERPS_KEEPER_SIGNER);
    expect(oc.signers).toContain(inc.owner);
  });

  it("implied borrow rate over the holding period matches the live hourly rate", () => {
    const r = impliedHourlyBorrowRate(Dec.from(dec.size), Dec.from(dec.borrowFee), inc.createdTime, dec.createdTime)!;
    const live = hourlyBorrowRate(c);
    expect(r.sub(live).abs().lt("0.000001")).toBe(true); // within 0.0001 %/h
    expect(borrowFeeUsd(Dec.from(dec.size), r, Dec.from(BigInt(dec.createdTime - inc.createdTime)).div("3600")).toString(2)).toBe(dec.borrowFee);
  });

  it("documented liquidation formula brackets the actual liquidation fill", () => {
    expect(dec.orderType).toBe("Liquidation");
    const size = Dec.from(inc.size);
    const closeFee = bpsOf(size, c.decreasePositionBps).add(bpsOf(size, linearImpactFeeBps(size, c.tradeImpactFeeScalar)!));
    const collateralAfterOpen = Dec.from(inc.collateralUsdDelta).abs().sub(inc.fee);
    const liq = jupiterLiquidationPrice({ side: "long", entryPrice: Dec.from(inc.price), collateralUsd: collateralAfterOpen, sizeUsd: size, closeFeeUsd: closeFee, borrowFeeUsd: Dec.from(dec.borrowFee) });
    const fill = Dec.from(dec.price);
    expect(liq.gte(fill)).toBe(true); // long liquidated once oracle ≤ liq price
    expect(liq.sub(fill).lt("0.15")).toBe(true); // within 0.25% of the fill price
  });

  it("v2 increase build: quote is internally consistent and needs Jupiter's co-signers", () => {
    const q = buildFx.quote;
    const size = Dec.fromAtomic(BigInt(q.positionSizeUsd), 6);
    expect(Dec.fromAtomic(BigInt(q.openFeeUsd), 6).toString(6)).toBe(bpsOf(size, 6n).toString(6, "HALF_UP"));
    expect(BigInt(q.priceImpactFeeBps)).toBe(linearImpactFeeBps(size, c.tradeImpactFeeScalar));
    const s = buildFx.txSummary!;
    expect(s.programs).toContain(JUPITER_PERPS_PROGRAM);
    expect(s.requiredSigners).toHaveLength(3);
    expect(s.presignedBy).toEqual([JUPITER_PERPS_KEEPER_SIGNER]);
    // the user's signature and Jupiter's executor signature are both still missing
    expect(s.requiredSigners.filter((x) => !s.presignedBy.includes(x))).toEqual([buildFx.request.walletAddress, "Ag28fGtwtpnqassHURUBsQ1WfiyaWWzDDNs4Q28qHRjv"]);
  });

  it("liquidation formula reproduces Jupiter's own v2 quote liquidation price", () => {
    const q = buildFx.quote;
    const u = (x: string) => Dec.fromAtomic(BigInt(x), 6);
    const closeFee = u(q.openFeeUsd).add(u(q.priceImpactFeeUsd));
    const liq = jupiterLiquidationPrice({ side: "long", entryPrice: u(q.averagePriceUsd), collateralUsd: u(q.positionCollateralUsd), sizeUsd: u(q.positionSizeUsd), closeFeeUsd: closeFee, borrowFeeUsd: Dec.ZERO });
    expect(liq.sub(u(q.liquidationPriceUsd)).abs().lte("0.01")).toBe(true);
  });
});
