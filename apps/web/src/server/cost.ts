import "server-only";
import { byMint, verifiedAssets } from "@axior/asset-registry";
import {
  DEFAULT_HORIZONS_DAYS,
  Dec,
  breakEvenHours,
  estimateRefinancing,
  projectStrategy,
  rankAlternatives,
  type CostItem,
  type StrategyProjection,
  type StrategySpec,
} from "@axior/financial-engine";
import { JLP_ASSETS } from "@axior/perps";
import type { NormalizedQuote } from "@axior/solana";
import { jupiterOrder } from "./jupiter";
import { getLendingMarkets } from "./lending";
import { estimatePerpOpen, getPerpMarkets, type PerpAsset } from "./perps";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BASE_FEE_LAMPORTS = 5000n; // Solana fee schedule: 5000 lamports per signature
/** Jupiter Perps swap fee base rate for SOL/ETH/BTC ↔ USDC (docs.jup.ag Perps fees: 10 bps, adjusted by pool weightage). */
const PERPS_SWAP_FEE_BASE_BPS = 10n;

export interface CostRequest {
  asset: PerpAsset;
  side: "long" | "short";
  notionalUsd: Dec;
  leverage: Dec;
  /** Uncertainty buffer for refinancing estimates, bps of notional (user parameter, default 10). */
  bufferBps?: Dec;
}

function networkFee(label: string, phase: CostItem["phase"], txCount: number, solUsd: Dec | null): CostItem {
  const lamports = BASE_FEE_LAMPORTS * BigInt(txCount);
  return {
    key: `network-${phase.toLowerCase()}`,
    label,
    phase,
    usd: solUsd ? Dec.fromAtomic(lamports, 9).mul(solUsd) : null,
    kind: solUsd ? "ESTIMATE" : "UNAVAILABLE",
    source: `${txCount} tx × 5000 lamports base fee`,
    note: "Priority fee excluded: it is set at build time by the wallet/route and shown in the transaction inspection.",
  };
}

const serDec = (d: Dec | null | undefined) => (d === null || d === undefined ? null : d.toString(6));
function serialize(p: StrategyProjection) {
  const s = p.spec;
  return {
    id: s.id,
    label: s.label,
    venue: s.venue,
    feasible: s.feasible,
    infeasibleReason: s.infeasibleReason ?? null,
    notionalUsd: serDec(s.notionalUsd),
    capitalUsd: serDec(s.capitalUsd),
    liquidationPrice: serDec(s.liquidationPrice ?? null),
    entry: s.entry.map((i) => ({ ...i, usd: serDec(i.usd) })),
    exit: s.exit.map((i) => ({ ...i, usd: serDec(i.usd) })),
    carry: s.carry.map((c) => ({ ...c, principalUsd: serDec(c.principalUsd), rate: c.rate?.toString(12) ?? null, period: c.period.per === "INTERVAL" ? { per: "INTERVAL", intervalHours: serDec(c.period.intervalHours) } : c.period })),
    notes: s.notes,
    horizons: p.horizons.map((h) => ({
      days: h.days,
      entryUsd: serDec(h.entryUsd),
      exitUsd: serDec(h.exitUsd),
      carryCostUsd: serDec(h.carryCostUsd),
      carryIncomeUsd: serDec(h.carryIncomeUsd),
      totalUsd: serDec(h.totalUsd),
      totalBps: h.totalBps?.toString(2) ?? null,
      missing: h.missing,
      carry: h.carry.map((c) => ({ ...c, usd: serDec(c.usd) })),
    })),
  };
}

export async function buildCostComparison(req: CostRequest) {
  const fetchedAt = Date.now();
  const perps = await getPerpMarkets();
  const m = perps.markets.find((x) => x.asset === req.asset);
  if (!m || !m.markPrice) throw new Error(`Jupiter Perps market data for ${req.asset} unavailable`);
  const mark = Dec.from(m.markPrice);
  const solMark = perps.markets.find((x) => x.asset === "SOL")?.markPrice;
  const solUsd = solMark ? Dec.from(solMark) : null;
  const def = JLP_ASSETS.find((a) => a.asset === req.asset)!;
  const N = req.notionalUsd;
  const L = req.leverage;
  const specs: StrategySpec[] = [];
  const priceSource = `Jupiter Perps oracle mark price ${m.markPrice} (perps-api /v1/market-stats)`;

  // ---------- Spot via Jupiter swap (and its quotes, reused by the leveraged-spot leg) ----------
  const spotAsset = byMint(def.mint, verifiedAssets());
  let buy: NormalizedQuote | null = null;
  let sell: NormalizedQuote | null = null;
  let quoteError: string | null = null;
  if (req.side === "long" && spotAsset) {
    try {
      buy = await jupiterOrder({ inputMint: USDC, outputMint: def.mint, amount: N.toAtomic(6, "FLOOR").toString(), slippageBps: 50 });
      sell = await jupiterOrder({ inputMint: def.mint, outputMint: USDC, amount: buy.outAmountAtomic, slippageBps: 50 });
    } catch (e) {
      quoteError = e instanceof Error ? e.message : String(e);
    }
  }
  const qtyBought = buy && spotAsset ? Dec.fromAtomic(BigInt(buy.outAmountAtomic), spotAsset.decimals) : null;
  const entryImpact = qtyBought ? N.sub(qtyBought.mul(mark)) : null;
  const exitImpact = qtyBought && sell ? qtyBought.mul(mark).sub(Dec.fromAtomic(BigInt(sell.outAmountAtomic), 6)) : null;
  const swapEntry = (label: string): CostItem => ({
    key: "swap-entry",
    label,
    phase: "ENTRY",
    usd: entryImpact,
    kind: entryImpact ? "ESTIMATE" : "UNAVAILABLE",
    source: buy ? `Jupiter /order ${N.toString(2)} USDC → ${buy.outAmountAtomic} atomic ${req.asset}, vs ${priceSource}` : quoteError ?? "no quote",
    note: buy?.feeBps ? `Includes Jupiter route fee ${buy.feeBps} bps (already netted in the quoted output).` : undefined,
  });
  const swapExit = (label: string): CostItem => ({
    key: "swap-exit",
    label,
    phase: "EXIT",
    usd: exitImpact,
    kind: exitImpact ? "ESTIMATE" : "UNAVAILABLE",
    source: sell ? `Jupiter /order reverse quote now: ${sell.inAmountAtomic} atomic ${req.asset} → ${sell.outAmountAtomic} atomic USDC` : quoteError ?? "no quote",
    note: "Exit is priced with today's liquidity at today's price; the real exit happens at a future price.",
  });

  if (req.side === "long") {
    specs.push({
      id: "spot",
      label: `Spot ${req.asset} (Jupiter swap)`,
      venue: "Jupiter Swap",
      notionalUsd: N,
      capitalUsd: N,
      entry: [swapEntry("Price impact, spread & route fee (buy)"), networkFee("Network base fee (swap)", "ENTRY", 1, solUsd)],
      exit: [swapExit("Price impact, spread & route fee (sell)"), networkFee("Network base fee (swap)", "EXIT", 1, solUsd)],
      carry: [],
      liquidationPrice: null,
      feasible: !!spotAsset,
      infeasibleReason: spotAsset ? undefined : `${req.asset} (${def.mint}) is not in AXIOR's verified asset registry, so it is not quoted for spot.`,
      notes: ["Requires the full notional as capital; no liquidation risk, no carry."],
    });
  } else {
    specs.push({ id: "spot", label: "Spot", venue: "Jupiter Swap", notionalUsd: N, capitalUsd: N, entry: [], exit: [], carry: [], liquidationPrice: null, feasible: false, infeasibleReason: "Spot cannot express a short exposure.", notes: [] });
  }

  // ---------- Leveraged spot via Jupiter Lend vault (collateral = asset, debt = USDC) ----------
  const lending = await getLendingMarkets().catch(() => null);
  const vault = lending?.borrow.find((b) => b.venue === "jupiter-lend" && b.collateral.mint === def.mint && b.debt.mint === USDC);
  {
    const capital = N.div(L);
    const debt = N.sub(capital);
    // A swap can deliver less collateral than the input notional implies.
    const collateralUsd = qtyBought?.mul(mark, "FLOOR") ?? null;
    const ltv = collateralUsd?.isPositive() ? debt.div(collateralUsd, "CEIL") : null;
    let feasible = req.side === "long" && !!vault && !!spotAsset;
    let reason: string | undefined;
    if (req.side === "short") reason = "Short via lending (borrow the asset against USDC) is not modelled in this comparison.";
    else if (!vault) reason = `No Jupiter Lend ${req.asset}/USDC vault in the live market list.`;
    else if (!spotAsset) reason = `${req.asset} is not in the verified registry.`;
    else if (ltv && ltv.gt(Dec.fromNumberUnsafe(vault.maxLtv))) {
      feasible = false;
      reason = `Leverage ${L.toString(2)}× needs LTV ${ltv.mul("100").toString(1)}% > vault max ${(vault.maxLtv * 100).toFixed(1)}%.`;
    }
    const liq = vault && qtyBought?.isPositive() && vault.liquidationThreshold && debt.isPositive() ? debt.div(qtyBought.mul(Dec.fromNumberUnsafe(vault.liquidationThreshold))) : null;
    specs.push({
      id: "lend",
      label: `Leveraged spot ${req.asset} (Jupiter Lend vault${vault ? ` #${vault.id}` : ""})`,
      venue: "Jupiter Lend",
      notionalUsd: N,
      capitalUsd: capital,
      entry: [swapEntry("Price impact, spread & route fee (buy full notional)"), networkFee("Network base fees (swap + vault operate)", "ENTRY", 2, solUsd)],
      exit: [swapExit("Price impact, spread & route fee (sell to repay)"), networkFee("Network base fees (swap + vault repay/withdraw)", "EXIT", 2, solUsd)],
      carry: vault
        ? [
            { key: "borrow", label: "USDC borrow interest", direction: "COST", principalUsd: debt, rate: vault.borrowRate === null ? null : Dec.fromNumberUnsafe(vault.borrowRate), period: { per: "YEAR" }, kind: "ESTIMATE", source: `Jupiter Lend vault #${vault.id} borrowRate (APR, variable)` },
            ...(vault.collateralSupplyApr !== null && vault.collateralSupplyApr > 0
              ? [{ key: "yield", label: `${req.asset} collateral yield`, direction: "INCOME" as const, principalUsd: collateralUsd ?? N, rate: collateralUsd ? Dec.fromNumberUnsafe(vault.collateralSupplyApr) : null, period: { per: "YEAR" as const }, kind: "ESTIMATE" as const, source: `Jupiter Lend vault #${vault.id} supplyRate (APR, variable)` }]
              : []),
          ]
        : [],
      liquidationPrice: liq,
      feasible,
      infeasibleReason: feasible ? undefined : reason,
      notes: [
        "Costed as one swap of the full notional (equivalent to a flash-loop); a manual borrow→swap→resupply loop takes several transactions and more impact.",
        !ltv ? "The swap quote is unavailable, so opening LTV and liquidation price cannot be estimated."
          : vault?.liquidationThreshold ? `Liquidation price = debt / (qty × liquidation threshold ${(vault.liquidationThreshold * 100).toFixed(0)}%), interest accrual not included.` : "Liquidation threshold unavailable.",
      ],
    });
  }

  // ---------- Jupiter Perps ----------
  {
    const collateral = N.div(L);
    const est = estimatePerpOpen(m, req.side, N, collateral, mark);
    const okLev = L.gte("1.1") && L.lte(m.openingMaxLeverage);
    const allowed = m.permissions.allowIncreasePosition;
    const swapFee = req.side === "long" ? bpsOf(collateral, PERPS_SWAP_FEE_BASE_BPS) : null;
    const rate = Dec.from(req.side === "long" ? m.longBorrowRatePerHour : m.shortBorrowRatePerHour);
    const entry: CostItem[] = [
      { key: "base-open", label: `Open fee (${m.baseFeeBps} bps of size)`, phase: "ENTRY", usd: est.baseFeeUsd, kind: "KNOWN", source: "custody.increasePositionBps (on-chain)" },
      { key: "impact-open", label: `Linear price impact fee (${est.linearImpactBps ?? 0} bps)`, phase: "ENTRY", usd: est.linearImpactFeeUsd, kind: "KNOWN", source: "ceil(size×1e6×1e4 / custody.tradeImpactFeeScalar) (on-chain)" },
    ];
    if (swapFee) entry.push({ key: "swap-collateral", label: `USDC → ${req.asset} collateral swap fee (~${PERPS_SWAP_FEE_BASE_BPS} bps base)`, phase: "ENTRY", usd: swapFee, kind: "ESTIMATE", source: "Jupiter Perps docs: 10 bps base, adjusted by pool weightage (adjustment not modelled)", note: `Avoided by depositing ${req.asset} directly as collateral.` });
    entry.push(networkFee("Network base fee (request)", "ENTRY", 1, solUsd));
    const closeImpact = est.linearImpactFeeUsd;
    specs.push({
      id: "perp",
      label: `Jupiter Perps ${req.side} ${req.asset}`,
      venue: "Jupiter Perps",
      notionalUsd: N,
      capitalUsd: collateral,
      entry,
      exit: [
        { key: "base-close", label: `Close fee (${m.baseFeeBps} bps of size)`, phase: "EXIT", usd: est.baseFeeUsd, kind: "KNOWN", source: "custody.decreasePositionBps (on-chain)" },
        { key: "impact-close", label: "Linear price impact fee (close)", phase: "EXIT", usd: closeImpact, kind: "KNOWN", source: "same formula at close size" },
        networkFee("Network base fee (close)", "EXIT", 1, solUsd),
      ],
      carry: [
        {
          key: "borrow",
          label: `Borrow fee (${rate.mul("100").toString(5)} %/h on full size)`,
          direction: "COST",
          principalUsd: N,
          rate,
          period: { per: "HOUR" },
          kind: "ESTIMATE",
          source: `${req.side === "long" ? `${req.asset}` : "USDC"} custody jump-rate curve at current utilization (on-chain; API cross-check ${m.rateCheck})`,
          note: "Rate moves with pool utilization; projection holds it constant.",
        },
      ],
      liquidationPrice: est.liquidationPrice,
      feasible: okLev && allowed,
      infeasibleReason: !allowed ? "Jupiter has disabled position increases on this custody." : okLev ? undefined : `Leverage must be between 1.1× and ${m.openingMaxLeverage}×.`,
      notes: [
        "JLP markets charge an hourly borrow fee instead of funding; there is no funding interval to assume.",
        "The additive price impact fee (only when a trade pushes the recent long/short imbalance above a threshold) is not modelled; the v2 quote in the prepare step shows Jupiter's actual figure.",
        "Executed by Jupiter keepers: a prepared request is not a trade until the keeper's fill transaction confirms.",
        "Liquidation price: Jupiter docs formula with protocol max leverage 500×, before borrow accrual.",
      ],
    });
  }

  const horizons = DEFAULT_HORIZONS_DAYS;
  const projections = specs.map((s) => projectStrategy(s, horizons));
  const ranking = Object.fromEntries(horizons.map((d) => [d, rankAlternatives(projections, d).filter((r) => r.complete).map((r) => ({ ...r, totalUsd: serDec(r.totalUsd), deltaVsBestUsd: serDec(r.deltaVsBestUsd) }))]));
  const spotSpec = specs.find((s) => s.id === "spot" && s.feasible);
  const perpSpec = specs.find((s) => s.id === "perp" && s.feasible);
  const lendSpec = specs.find((s) => s.id === "lend" && s.feasible);
  const be = (a?: StrategySpec, b?: StrategySpec) => (a && b ? breakEvenHours(a, b)?.toString(1) ?? null : null);
  const buffer = N.mul(req.bufferBps ?? Dec.from("10")).div("10000");
  const feasible = specs.filter((s) => s.feasible);
  const refinancing = feasible.flatMap((from) =>
    feasible
      .filter((to) => to.id !== from.id)
      .flatMap((to) =>
        horizons.map((d) => {
          const r = estimateRefinancing(from, to, d, buffer);
          return {
            fromId: r.fromId,
            toId: r.toId,
            days: d,
            remainingCurrentFinancingUsd: serDec(r.remainingCurrentFinancingUsd),
            alternativeFinancingUsd: serDec(r.alternativeFinancingUsd),
            closeCostsUsd: serDec(r.closeCostsUsd),
            openCostsUsd: serDec(r.openCostsUsd),
            uncertaintyBufferUsd: serDec(r.uncertaintyBufferUsd),
            benefitUsd: serDec(r.benefitUsd),
            missing: r.missing,
          };
        }),
      ),
  );
  return {
    classification: "LIVE_DATA" as const,
    refinancing,
    refinancingPolicy: "Estimate only. AXIOR never migrates a position; the user decides and executes each leg.",
    estimate: true,
    request: { asset: req.asset, side: req.side, notionalUsd: N.toString(2), leverage: L.toString(2) },
    markPrice: m.markPrice,
    strategies: projections.map(serialize),
    ranking,
    breakEvenHours: { perpVsSpot: be(perpSpec, spotSpec), perpVsLend: be(perpSpec, lendSpec), lendVsSpot: be(lendSpec, spotSpec) },
    fetchedAt,
    sources: [...perps.sources, { name: "jupiter-lend + kamino (lending markets)", ok: !!lending }, { name: "jupiter-swap /order", ok: !!buy || req.side === "short" }],
  };
}

function bpsOf(x: Dec, bps: bigint) {
  return x.mul(Dec.from(bps)).div("10000");
}
