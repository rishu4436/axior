import "server-only";
import { Dec } from "@axior/financial-engine";
import {
  JLP_ASSETS,
  JUPITER_PERPS_KEEPER_SIGNER,
  USDC_CUSTODY,
  buildClose,
  buildIncrease,
  fetchOpenPositions,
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
import { VersionedTransaction } from "@solana/web3.js";
import { PERPS_ALLOWLIST, getMultipleAccounts, inspectTransaction, messageHashOf, simulateTransaction, rpc } from "@axior/solana";
import { ctx } from "./context";
import { liveConfig } from "./live/policy";
import { decidePerpLive } from "./live/perps-policy";
import { issueTicket } from "./live/ticket";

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

const TICKET_TTL_MS = 60_000;

/** Which required signers already carry a (non-zero) signature in Jupiter's built transaction. */
function presignedOf(b64: string): string[] {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  const n = tx.message.header.numRequiredSignatures;
  return tx.message.staticAccountKeys.slice(0, n).map((k, i) => ({ k: k.toBase58(), s: tx.signatures[i] })).filter((x) => x.s && x.s.some((b) => b !== 0)).map((x) => x.k);
}

/** Inspect (program allowlist incl. Jupiter Perps; fee payer = wallet), simulate on mainnet, and evaluate live gates. */
async function inspectSimulateEvaluate(tx: string | null, wallet: string, gate: Omit<Parameters<typeof decidePerpLive>[1], "inspectionOk" | "simulationOk" | "keeperPresigned">, ticketBody: (h: string, jupiterSigners: string[], presigned: string[]) => Parameters<typeof issueTicket>[0] | null) {
  let inspection: ReturnType<typeof inspectTransaction> | null = null;
  let simulation: Awaited<ReturnType<typeof simulateTransaction>> | null = null;
  let jupiterSigners: string[] = [];
  let presigned: string[] = [];
  let messageHash: string | null = null;
  if (tx) {
    inspection = inspectTransaction(tx, { expectedFeePayer: wallet, allowAdditionalSigners: true, allowlist: PERPS_ALLOWLIST });
    jupiterSigners = inspection.requiredSigners.filter((s) => s !== wallet);
    presigned = presignedOf(tx).filter((s) => s !== wallet);
    messageHash = await messageHashOf(VersionedTransaction.deserialize(Buffer.from(tx, "base64")));
    simulation = await simulateTransaction(ctx().rpcUrl, tx).catch((e) => ({ ok: false, err: String(e), logs: [], unitsConsumed: null, slot: null, previewOnly: true as const }));
  }
  const cfg = liveConfig();
  const d = decidePerpLive(cfg, { ...gate, inspectionOk: !!inspection?.ok, simulationOk: !!simulation?.ok, keeperPresigned: presigned.includes(JUPITER_PERPS_KEEPER_SIGNER) });
  if (!tx) d.reasons.unshift("Jupiter returned no transaction for this request");
  let ticket: string | undefined;
  let ticketExpiresAt: number | undefined;
  if (tx && d.eligible && messageHash) {
    const body = ticketBody(messageHash, jupiterSigners, presigned);
    if (body) { ticket = issueTicket(body, ctx().env.EXECUTION_TICKET_SECRET!); ticketExpiresAt = body.exp; }
  }
  return {
    inspection: inspection && { ...inspection, computeUnitPriceMicroLamports: inspection.computeUnitPriceMicroLamports?.toString() ?? null, maxPriorityFeeLamports: inspection.maxPriorityFeeLamports?.toString() ?? null, baseFeeLamports: inspection.baseFeeLamports.toString() },
    simulation,
    messageHash,
    keeper: { jupiterSigners, presigned, keeperPresigned: presigned.includes(JUPITER_PERPS_KEEPER_SIGNER) },
    live: { enabled: cfg.enabled, eligible: d.eligible && !!ticket, maxCollateralUsd: cfg.maxTxUsd, reasons: d.reasons, ticket, ticketExpiresAt },
  };
}

/**
 * Prepare an increase-position request via Jupiter's v2 API, inspect it and simulate it on mainnet (sigVerify off).
 * Status is PREPARED_NOT_SUBMITTED. When every live gate passes, an HMAC ticket lets the user's own signature be sent
 * to Jupiter's execute endpoint (server/live/perps-send.ts). Nothing here signs or submits.
 */
export async function preparePerpIncrease(req: PerpPrepareRequest) {
  const built = await buildIncrease(req);
  const q = built.quote;
  const u = (x: string) => Dec.fromAtomic(BigInt(x), 6).toString(6);
  const collateralUsd = req.inputToken === "USDC" ? Number(req.inputTokenAmount) / 1e6 : null;
  const ev = await inspectSimulateEvaluate(built.serializedTxBase64, req.walletAddress, { action: "increase-position", collateralUsd, leverage: Number(req.leverage), inputToken: req.inputToken }, (h, jupiterSigners, presigned) => ({
    v: 1, kind: "perps", wallet: req.walletAddress, messageHash: h, notionalUsd: (collateralUsd ?? 0).toFixed(2), exp: Date.now() + TICKET_TTL_MS,
    perps: { action: "increase-position", positionPubkey: built.positionPubkey, asset: req.asset, side: req.side, collateralUsd: (collateralUsd ?? 0).toFixed(2), sizeUsd: u(q.positionSizeUsd), leverage: q.leverage, jupiterSigners, presigned },
  }));
  return {
    classification: "LIVE_DATA" as const,
    status: "PREPARED_NOT_SUBMITTED" as const,
    action: "increase-position" as const,
    positionPubkey: built.positionPubkey,
    unsignedTx: built.serializedTxBase64,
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
    ...ev,
    keeper: { ...ev.keeper, submission: "Signed by you, then sent to Jupiter's execute endpoint, where Jupiter's executor co-signs and its keeper executes. Until that transaction is observed confirmed on-chain, the status is \"waiting for keeper\"." },
  };
}

/** Prepare closing an ENTIRE open position (proceeds in USDC). Same inspection, simulation and ticket gates. */
export async function preparePerpClose(req: { walletAddress: string; positionPubkey: string; maxSlippageBps: string }) {
  const open = await fetchOpenPositions(req.walletAddress);
  const pos = open.find((p) => p.positionPubkey === req.positionPubkey);
  if (!pos) throw Object.assign(new Error("Position not found among this wallet's open Jupiter Perps positions"), { status: 404 });
  const built = await buildClose({ positionPubkey: req.positionPubkey, receiveToken: "USDC", maxSlippageBps: req.maxSlippageBps });
  const q = built.quote;
  const u = (x: string) => Dec.fromAtomic(BigInt(x), 6).toString(6);
  const asset = JLP_ASSETS.find((a) => a.mint === pos.marketMint)?.asset ?? "?";
  const ev = await inspectSimulateEvaluate(built.serializedTxBase64, req.walletAddress, { action: "decrease-position", collateralUsd: null, leverage: null }, (h, jupiterSigners, presigned) => ({
    v: 1, kind: "perps", wallet: req.walletAddress, messageHash: h, notionalUsd: u(q.transferAmountUsd), exp: Date.now() + TICKET_TTL_MS,
    perps: { action: "decrease-position", positionPubkey: req.positionPubkey, asset, side: q.side, collateralUsd: pos.collateral, sizeUsd: u(q.sizeUsdDelta), leverage: pos.leverage, jupiterSigners, presigned },
  }));
  return {
    classification: "LIVE_DATA" as const,
    status: "PREPARED_NOT_SUBMITTED" as const,
    action: "decrease-position" as const,
    positionPubkey: built.positionPubkey,
    unsignedTx: built.serializedTxBase64,
    quote: { side: q.side, sizeUsd: u(q.sizeUsdDelta), closeFeeUsd: u(q.closeFeeUsd), borrowFeeUsd: u(q.outstandingBorrowFeeUsd), priceImpactFeeUsd: u(q.priceImpactFeeUsd), totalFeeUsd: u(q.totalFeeUsd), pnlAfterFeesUsd: u(q.pnlAfterFeesUsd.replace(/^-/, "")), pnlNegative: q.pnlAfterFeesUsd.startsWith("-"), pnlAfterFeesPercent: q.pnlAfterFeesPercent, receiveUsdc: u(q.transferAmountUsd) },
    txMetadata: built.txMetadata ?? null,
    ...ev,
  };
}

/**
 * Honest request status. SUBMITTED_WAITING_FOR_KEEPER until the transaction is observed on-chain:
 * FILLED only when the confirmed transaction (err null) carries Jupiter's keeper signature; FAILED on an on-chain
 * error; EXPIRED_UNSEEN once the keeper deadline plus a grace period passes without the transaction appearing.
 */
export async function perpRequestStatus(txid: string, submittedAt: number) {
  const st = await rpc<{ value: ({ slot: number; err: unknown; confirmationStatus: string } | null)[] }>(ctx().rpcUrl, "getSignatureStatuses", [[txid], { searchTransactionHistory: true }]).catch(() => null);
  const s = st?.value[0] ?? null;
  if (!s || (s.confirmationStatus !== "confirmed" && s.confirmationStatus !== "finalized")) {
    const deadline = Number((await getPerpMarkets().catch(() => null))?.markets[0]?.maxRequestExecutionSec ?? 45);
    const expired = Number.isFinite(submittedAt) && Date.now() > submittedAt + (deadline + 90) * 1000;
    return { txid, status: expired ? ("EXPIRED_UNSEEN" as const) : ("SUBMITTED_WAITING_FOR_KEEPER" as const), slot: s?.slot ?? null, err: s?.err ?? null, keeperSigned: null, checkedAt: Date.now() };
  }
  if (s.err) return { txid, status: "FAILED" as const, slot: s.slot, err: s.err, keeperSigned: null, checkedAt: Date.now() };
  const tx = await rpc<{ meta: { err: unknown }; transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>(ctx().rpcUrl, "getTransaction", [txid, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]).catch(() => null);
  const keeperSigned = !!tx?.transaction.message.accountKeys.some((k) => k.signer && k.pubkey === JUPITER_PERPS_KEEPER_SIGNER);
  return { txid, status: tx && !tx.meta.err && keeperSigned ? ("FILLED" as const) : ("SUBMITTED_WAITING_FOR_KEEPER" as const), slot: s.slot, err: null, keeperSigned: tx ? keeperSigned : null, checkedAt: Date.now() };
}

export async function getPerpPositions(wallet: string) {
  return fetchPositions(wallet);
}

export async function getOpenPerpPositions(wallet: string) {
  return fetchOpenPositions(wallet);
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
