import { z } from "zod";

/**
 * Jupiter Perpetuals REST API (perps-api.jup.ag; spec at /v2/docs). Keyless.
 * Units (per spec + verified 2026-12-04):
 *   pool-info *BorrowRatePercent: percent PER HOUR (docs: "Borrow Rate shown … (% / hr)").
 *   pool-info openFeePercent: percent of size. maxRequestExecutionSec: keeper deadline.
 *   v2 quote fields: USD × 1e6 integers; sizeTokenDelta in token atomic units.
 *   /v1/trades fields: formatted decimal USD strings (2 dp).
 */
export const PERPS_API = "https://perps-api.jup.ag";
type Fetch = typeof fetch;

export const poolInfoSchema = z.object({
  longAvailableLiquidity: z.string(),
  longBorrowRatePercent: z.string(),
  longUtilizationPercent: z.string(),
  shortAvailableLiquidity: z.string(),
  shortBorrowRatePercent: z.string(),
  shortUtilizationPercent: z.string(),
  openFeePercent: z.string(),
  maxRequestExecutionSec: z.string(),
  maxPriceImpactFeePercent: z.string(),
});
export type PoolInfo = z.infer<typeof poolInfoSchema>;

export const marketStatsSchema = z.object({
  price: z.string(),
  priceChange24H: z.string(),
  priceHigh24H: z.string(),
  priceLow24H: z.string(),
  volume: z.string(),
});
export type MarketStats = z.infer<typeof marketStatsSchema>;

export const quoteSchema = z.object({
  averagePriceUsd: z.string(),
  collateralUsdDelta: z.string(),
  leverage: z.string(),
  liquidationPriceUsd: z.string(),
  openFeeUsd: z.string(),
  outstandingBorrowFeeUsd: z.string(),
  positionCollateralUsd: z.string(),
  positionSizeUsd: z.string(),
  priceImpactFeeBps: z.string(),
  priceImpactFeeUsd: z.string(),
  side: z.enum(["long", "short"]),
  sizeUsdDelta: z.string(),
  sizeTokenDelta: z.string(),
});
export const increaseResponseSchema = z.object({
  positionPubkey: z.string(),
  quote: quoteSchema,
  serializedTxBase64: z.string().nullable(),
  txMetadata: z.object({ blockhash: z.string(), lastValidBlockHeight: z.string(), transactionFeeLamports: z.string(), accountRentLamports: z.string() }).partial().nullable().optional(),
  requireKeeperSignature: z.boolean().nullish(),
});
export type IncreaseResponse = z.infer<typeof increaseResponseSchema>;

export const tradeSchema = z.object({
  mint: z.string(),
  positionName: z.string(),
  side: z.enum(["long", "short"]),
  action: z.string(),
  orderType: z.string(),
  collateralUsdDelta: z.string(),
  price: z.string(),
  size: z.string(),
  baseFee: z.string(),
  borrowFee: z.string(),
  liquidationFee: z.string(),
  priceImpactFee: z.string(),
  fee: z.string(),
  pnl: z.string().nullable(),
  txHash: z.string(),
  createdTime: z.number(),
  updatedTime: z.number(),
  positionPubkey: z.string(),
  owner: z.string(),
  transactionFeeLamports: z.string().nullable(),
  priorityFeeLamports: z.string().nullable(),
});
export type PerpTrade = z.infer<typeof tradeSchema>;

export class PerpsApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function getJson(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<unknown> {
  const r = await fetchImpl(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new PerpsApiError(r.status, String(body.code ?? "http_error"), String(body.message ?? body.error ?? r.statusText));
  return body;
}

export async function fetchPoolInfo(mint: string, fetchImpl: Fetch = fetch): Promise<PoolInfo> {
  return poolInfoSchema.parse(await getJson(fetchImpl, `${PERPS_API}/v1/pool-info?mint=${mint}`));
}
export async function fetchMarketStats(mint: string, fetchImpl: Fetch = fetch): Promise<MarketStats> {
  return marketStatsSchema.parse(await getJson(fetchImpl, `${PERPS_API}/v1/market-stats?mint=${mint}`));
}
export async function fetchTrades(walletAddress: string, fetchImpl: Fetch = fetch): Promise<PerpTrade[]> {
  const d = z.object({ dataList: z.array(tradeSchema) }).parse(await getJson(fetchImpl, `${PERPS_API}/v1/trades?walletAddress=${walletAddress}`));
  return d.dataList;
}
export async function fetchTradeByTx(txid: string, walletAddress: string, fetchImpl: Fetch = fetch): Promise<PerpTrade | null> {
  const d = z.object({ dataList: z.array(tradeSchema) }).parse(await getJson(fetchImpl, `${PERPS_API}/v1/trades?walletAddress=${walletAddress}&txid=${txid}`));
  return d.dataList.find((trade) => trade.txHash === txid && trade.owner === walletAddress) ?? null;
}
export async function fetchPositions(walletAddress: string, fetchImpl: Fetch = fetch): Promise<unknown[]> {
  const d = z.object({ dataList: z.array(z.unknown()) }).parse(await getJson(fetchImpl, `${PERPS_API}/v1/positions?walletAddress=${walletAddress}`));
  return d.dataList;
}

export interface IncreaseRequest {
  asset: "SOL" | "ETH" | "BTC";
  inputToken: "USDC" | "SOL" | "ETH" | "BTC";
  /** Atomic units of inputToken. */
  inputTokenAmount: string;
  side: "long" | "short";
  leverage: string;
  maxSlippageBps: string;
  walletAddress: string;
}
/**
 * Builds (does not send) an increase-position transaction via the v2 API.
 * Jupiter requires the wallet to actually hold the input on mainnet.
 * The returned transaction has three required signers: the user, Jupiter's keeper (pre-signed) and Jupiter's
 * executor, which is added only inside Jupiter's execute endpoint (see apps/web/src/server/live/perps-send.ts).
 */
export async function buildIncrease(req: IncreaseRequest, fetchImpl: Fetch = fetch): Promise<IncreaseResponse> {
  const body = await getJson(fetchImpl, `${PERPS_API}/v2/positions/increase`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
  });
  return increaseResponseSchema.parse(body);
}

export const decreaseResponseSchema = z.object({
  positionPubkey: z.string(),
  quote: z.object({
    closeFeeUsd: z.string(),
    collateralUsdDelta: z.string(),
    outstandingBorrowFeeUsd: z.string(),
    pnlAfterFeesUsd: z.string(),
    pnlAfterFeesPercent: z.string(),
    priceImpactFeeBps: z.string(),
    priceImpactFeeUsd: z.string(),
    side: z.enum(["long", "short"]),
    sizeUsdDelta: z.string(),
    totalFeeUsd: z.string(),
    transferAmountToken: z.string(),
    transferAmountUsd: z.string(),
    transferTokenMint: z.string(),
  }),
  serializedTxBase64: z.string().nullable(),
  txMetadata: z.object({ blockhash: z.string(), lastValidBlockHeight: z.string(), transactionFeeLamports: z.string(), accountRentLamports: z.string() }).partial().nullable().optional(),
});
export type DecreaseResponse = z.infer<typeof decreaseResponseSchema>;

/** Builds (does not send) a close-entire-position transaction; proceeds are received in `receiveToken`. */
export async function buildClose(req: { positionPubkey: string; receiveToken: "USDC" | "SOL" | "ETH" | "BTC"; maxSlippageBps: string }, fetchImpl: Fetch = fetch): Promise<DecreaseResponse> {
  const body = await getJson(fetchImpl, `${PERPS_API}/v2/positions/decrease`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...req, entirePosition: true }),
  });
  return decreaseResponseSchema.parse(body);
}

const positionNumber = z.string().refine((s) => s.trim() !== "" && Number.isFinite(Number(s)));
const positionKey = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
/** v1 /positions row (formatted decimal strings, verified live 2026-12-10). */
export const openPositionSchema = z.object({
  positionPubkey: positionKey,
  side: z.enum(["long", "short"]),
  marketMint: positionKey,
  collateralMint: z.string().optional(),
  size: positionNumber,
  collateral: positionNumber,
  entryPrice: positionNumber,
  markPrice: positionNumber,
  liquidationPrice: positionNumber,
  leverage: positionNumber,
  pnlAfterFeesUsd: positionNumber,
  value: z.string().optional(),
  borrowFeesUsd: z.string().optional(),
  createdTime: z.number(),
  updatedTime: z.number(),
}).passthrough();
export type OpenPosition = z.infer<typeof openPositionSchema>;

export const executeResponseSchema = z.object({ action: z.string(), txid: z.string() });

/** Preserve readable positions for closing, and distinguish missing data from an empty wallet. */
export async function fetchOpenPositions(walletAddress: string, fetchImpl: Fetch = fetch) {
  const rows = await fetchPositions(walletAddress, fetchImpl);
  const positions: OpenPosition[] = [];
  for (const row of rows) {
    const parsed = openPositionSchema.safeParse(row);
    if (parsed.success && (parsed.data.owner === undefined || parsed.data.owner === walletAddress)) {
      positions.push(parsed.data);
    }
  }
  return { positions, unreadableCount: rows.length - positions.length };
}
