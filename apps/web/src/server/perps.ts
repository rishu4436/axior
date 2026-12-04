import "server-only";
import { Dec } from "@axior/financial-engine";
import {
  JLP_ASSETS,
  JUPITER_PERPS_KEEPER_SIGNER,
  USDC_CUSTODY,
  buildIncrease,
  custodyUtilization,
  decodeCustody,
  fetchMarketStats,
  fetchPoolInfo,
  fetchPositions,
  fetchTradeByTx,
  hourlyBorrowRate,
  jupiterLiquidationPrice,
  linearImpactFeeBps,
  bpsOf,
  reconcilePerpTrade,
  type Custody,
  type IncreaseRequest,
  type PoolInfo,
} from "@axior/perps";
import { getMultipleAccounts, inspectTransaction, simulateTransaction, rpc } from "@axior/solana";
import { ctx } from "./context";

export type PerpAsset = "SOL" | "ETH" | "BTC";

export interface PerpMarket {
  asset: PerpAsset;
  mint: string;
  custody: string;
  markPrice: string | null;
  change24hPct: string | null;
  volume24hUsd: string | null;
  /** Fractions per hour, derived on-chain from the custody jump-rate curve. */
  longBorrowRatePerHour: string;
  shortBorrowRatePerHour: string;
  /** API-reported %/h, shown as a cross-check. */
  api: { longBorrowRatePercent: string; shortBorrowRatePercent: string } | null;
  rateCheck: "MATCH" | "MISMATCH" | "API_UNAVAILABLE";
  longUtilization: string;
  shortUtilization: string;
  baseFeeBps: string;
  tradeImpactFeeScalar: string;
  maxPriceImpactFeePercent: string | null;
  openingMaxLeverage: string;
  protocolMaxLeverage: string;
  availableLiquidityUsd: { long: string | null; short: string | null };
  maxRequestExecutionSec: string | null;
  permissions: Custody["permissions"];
}
export interface PerpSnapshot {
  markets: PerpMarket[];
  fetchedAt: number;
  sources: { name: string; ok: boolean; error?: string }[];
}

const g = globalThis as unknown as { __axiorPerps?: { at: number; data: PerpSnapshot; custodies: Map<string, Custody> } };
/** Opening limit published by Jupiter (v2 API docs: "Max leverage for SOL is 250.0"; docs: 250x trading maximum). */
const OPENING_MAX_LEVERAGE = "250";

export async function getPerpMarkets(): Promise<PerpSnapshot & { custodies: Map<string, Custody> }> {
  if (g.__axiorPerps && Date.now() - g.__axiorPerps.at < 20_000) return { ...g.__axiorPerps.data, custodies: g.__axiorPerps.custodies };
  const sources: PerpSnapshot["sources"] = [];
  const keys = [...JLP_ASSETS.map((a) => a.custody), USDC_CUSTODY];
  const accs = await getMultipleAccounts(ctx().rpcUrl, keys);
  sources.push({ name: "solana-rpc:custody accounts", ok: accs.every(Boolean) });
  const custodies = new Map<string, Custody>();
  keys.forEach((k, i) => {
    const a = accs[i];
    if (a) custodies.set(k, decodeCustody(a.data));
  });
  const usdc = custodies.get(USDC_CUSTODY);
  if (!usdc) throw new Error("Jupiter Perps USDC custody unavailable from RPC");
  const shortRate = hourlyBorrowRate(usdc);
  const apis = await Promise.allSettled(JLP_ASSETS.map(async (a) => ({ pool: await fetchPoolInfo(a.mint), stats: await fetchMarketStats(a.mint) })));
  const apiOk = apis.filter((x) => x.status === "fulfilled").length;
  sources.push({ name: "perps-api:/v1/pool-info,/v1/market-stats", ok: apiOk > 0, error: apiOk < apis.length ? `${apis.length - apiOk} asset(s) failed` : undefined });
  const markets: PerpMarket[] = [];
  JLP_ASSETS.forEach((a, i) => {
    const c = custodies.get(a.custody);
    if (!c) return;
    const r = apis[i]!;
    const api = r.status === "fulfilled" ? r.value : null;
    const longRate = hourlyBorrowRate(c);
    const close = (x: Dec, apiPct: string) => x.mul("100").sub(apiPct).abs().lte("0.00005");
    markets.push({
      asset: a.asset,
      mint: a.mint,
      custody: a.custody,
      markPrice: api?.stats.price ?? null,
      change24hPct: api?.stats.priceChange24H ?? null,
      volume24hUsd: api?.stats.volume ?? null,
      longBorrowRatePerHour: longRate.toString(10),
      shortBorrowRatePerHour: shortRate.toString(10),
      api: api ? { longBorrowRatePercent: api.pool.longBorrowRatePercent, shortBorrowRatePercent: api.pool.shortBorrowRatePercent } : null,
      rateCheck: !api ? "API_UNAVAILABLE" : close(longRate, api.pool.longBorrowRatePercent) && close(shortRate, api.pool.shortBorrowRatePercent) ? "MATCH" : "MISMATCH",
      longUtilization: custodyUtilization(c).toString(6),
      shortUtilization: custodyUtilization(usdc).toString(6),
      baseFeeBps: c.increasePositionBps.toString(),
      tradeImpactFeeScalar: c.tradeImpactFeeScalar.toString(),
      maxPriceImpactFeePercent: api?.pool.maxPriceImpactFeePercent ?? null,
      openingMaxLeverage: OPENING_MAX_LEVERAGE,
      protocolMaxLeverage: (Number(c.maxLeverageBps) / 10_000).toString(),
      availableLiquidityUsd: { long: api?.pool.longAvailableLiquidity ?? null, short: api?.pool.shortAvailableLiquidity ?? null },
      maxRequestExecutionSec: api?.pool.maxRequestExecutionSec ?? null,
      permissions: c.permissions,
    });
  });
  const data: PerpSnapshot = { markets, fetchedAt: Date.now(), sources };
  g.__axiorPerps = { at: Date.now(), data, custodies };
  return { ...data, custodies };
}

/** Deterministic AXIOR estimate for opening a position (no wallet needed). */
export function estimatePerpOpen(m: PerpMarket, side: "long" | "short", sizeUsd: Dec, collateralUsd: Dec, entryPrice: Dec) {
  const scalar = BigInt(m.tradeImpactFeeScalar);
  const implBps = linearImpactFeeBps(sizeUsd, scalar);
  const base = bpsOf(sizeUsd, BigInt(m.baseFeeBps));
  const impact = implBps === null ? Dec.ZERO : bpsOf(sizeUsd, implBps);
  const openFees = base.add(impact);
  const collateralAfterFees = collateralUsd.sub(openFees);
  const liq = jupiterLiquidationPrice({ side, entryPrice, collateralUsd: collateralAfterFees, sizeUsd, closeFeeUsd: openFees, borrowFeeUsd: Dec.ZERO });
  return { baseFeeUsd: base, linearImpactBps: implBps, linearImpactFeeUsd: impact, collateralAfterFeesUsd: collateralAfterFees, liquidationPrice: liq };
}

export interface PerpPrepareRequest extends IncreaseRequest {}

/**
 * Prepare (never submit) an increase-position request via Jupiter's v2 API, inspect the returned
 * transaction and simulate it on mainnet (sigVerify off). The transaction requires two Jupiter
 * signatures (keeper, pre-signed; and Jupiter's executor, added only inside Jupiter's
 * /transaction/execute). AXIOR never calls /transaction/execute, and a prepared request is
 * never a completed trade.
 */
export async function preparePerpIncrease(req: PerpPrepareRequest) {
  const built = await buildIncrease(req);
  const tx = built.serializedTxBase64;
  let inspection: ReturnType<typeof inspectTransaction> | null = null;
  let simulation: Awaited<ReturnType<typeof simulateTransaction>> | null = null;
  let jupiterSigners: string[] = [];
  if (tx) {
    inspection = inspectTransaction(tx, { expectedFeePayer: req.walletAddress, allowAdditionalSigners: true });
    jupiterSigners = inspection.requiredSigners.filter((s) => s !== req.walletAddress);
    simulation = await simulateTransaction(ctx().rpcUrl, tx).catch((e) => ({ ok: false, err: String(e), logs: [], unitsConsumed: null, slot: null, previewOnly: true as const }));
  }
  const q = built.quote;
  const u = (x: string) => Dec.fromAtomic(BigInt(x), 6).toString(6);
  return {
    classification: "LIVE_DATA" as const,
    status: "PREPARED_NOT_SUBMITTED" as const,
    positionPubkey: built.positionPubkey,
    quote: {
      side: q.side,
      entryPriceUsd: u(q.averagePriceUsd),
      sizeUsd: u(q.positionSizeUsd),
      collateralUsd: u(q.positionCollateralUsd),
      leverage: q.leverage,
      liquidationPriceUsd: u(q.liquidationPriceUsd),
      openFeeUsd: u(q.openFeeUsd),
      priceImpactFeeBps: q.priceImpactFeeBps,
      priceImpactFeeUsd: u(q.priceImpactFeeUsd),
      outstandingBorrowFeeUsd: u(q.outstandingBorrowFeeUsd),
    },
    txMetadata: built.txMetadata ?? null,
    inspection: inspection && { ...inspection, computeUnitPriceMicroLamports: inspection.computeUnitPriceMicroLamports?.toString() ?? null, maxPriorityFeeLamports: inspection.maxPriorityFeeLamports?.toString() ?? null, baseFeeLamports: inspection.baseFeeLamports.toString() },
    simulation,
    keeper: {
      jupiterSigners,
      keeperPresigned: jupiterSigners.includes(JUPITER_PERPS_KEEPER_SIGNER),
      submission: "Only Jupiter's own execute endpoint can add the executor signature and submit. AXIOR does not call it (mainnet broadcast disabled), so this request is prepared, inspected and simulated only.",
    },
  };
}

export async function getPerpPositions(wallet: string) {
  return fetchPositions(wallet);
}

/** Settlement reconciliation for an executed fill: API fill vs on-chain status vs AXIOR's fee model. */
export async function reconcilePerpFill(wallet: string, txid: string) {
  const [trade, snap] = await Promise.all([fetchTradeByTx(txid, wallet), getPerpMarkets()]);
  if (!trade) return { found: false as const };
  const a = JLP_ASSETS.find((x) => x.mint === trade.mint);
  const c = a ? snap.custodies.get(a.custody) : undefined;
  const tx = await rpc<{ meta: { err: unknown; fee: number }; slot: number; blockTime: number | null; transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>(
    ctx().rpcUrl,
    "getTransaction",
    [txid, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
  ).catch(() => null);
  return {
    found: true as const,
    classification: "LIVE_DATA" as const,
    trade,
    onChain: tx ? { slot: tx.slot, blockTime: tx.blockTime, err: tx.meta.err, feeLamports: tx.meta.fee, signers: tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey) } : null,
    checks: c ? reconcilePerpTrade(trade, { baseFeeBps: c.increasePositionBps, tradeImpactFeeScalar: c.tradeImpactFeeScalar }) : [],
  };
}

export type { PoolInfo };
