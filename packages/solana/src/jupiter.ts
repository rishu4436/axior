import { z } from "zod";
import { isReviewedMint, resolveTradableMint, SOL_MINT, USDC_MINT, type AssetRecord } from "@axior/asset-registry";
import { minimumReceived } from "@axior/financial-engine";

/**
 * Jupiter Swap API V2 (developers.jup.ag/docs/swap). Verified 2026-12-04:
 *   GET https://api.jup.ag/swap/v2/order   — quote; with `taker`, an assembled tx
 *   GET https://api.jup.ag/swap/v2/build   — instructions for custom txs
 *   POST /swap/v2/execute                  — managed landing (NOT USED: AXIOR never broadcasts at this milestone)
 * Keyless access: 0.5 RPS. Optional x-api-key header for higher limits.
 */
export const JUPITER_BASE = "https://api.jup.ag/swap/v2";

const orderSchema = z.object({
  inAmount: z.string(),
  outAmount: z.string(),
  otherAmountThreshold: z.string().optional(),
  swapMode: z.string().optional(),
  slippageBps: z.number().optional(),
  priceImpactPct: z.string().nullable().optional(),
  routePlan: z.array(z.object({ percent: z.number().optional(), bps: z.number().nullable().optional(), swapInfo: z.object({ ammKey: z.string().optional(), label: z.string().optional(), inputMint: z.string(), outputMint: z.string(), inAmount: z.string().optional(), outAmount: z.string().optional() }) })).default([]),
  feeBps: z.number().optional(),
  feeMint: z.string().optional(),
  router: z.string().optional(),
  swapType: z.string().optional(),
  requestId: z.string().optional(),
  transaction: z.string().nullable().optional(),
  gasless: z.boolean().optional(),
  prioritizationFeeLamports: z.number().optional(),
  signatureFeeLamports: z.number().optional(),
  rentFeeLamports: z.number().optional(),
  errorCode: z.number().optional(),
  errorMessage: z.string().optional(),
  error: z.string().optional(),
  inUsdValue: z.number().optional(),
  outUsdValue: z.number().optional(),
  swapUsdValue: z.number().optional(),
});
export type JupiterOrder = z.infer<typeof orderSchema>;

export interface QuoteRequest {
  inputMint: string;
  outputMint: string;
  /** Atomic input amount as a decimal integer string. */
  amount: string;
  slippageBps?: number;
  taker?: string;
  /**
   * Server-admitted unreviewed mints (on-chain mint read + Jupiter search). Never from client input.
   * An unreviewed mint may only trade against USDC or SOL so the reviewed leg sizes the USD cap.
   */
  admitted?: AssetRecord[];
}

export interface NormalizedQuote {
  provider: "jupiter-swap-v2";
  inputAsset: Pick<AssetRecord, "id" | "symbol" | "mint" | "decimals">;
  outputAsset: Pick<AssetRecord, "id" | "symbol" | "mint" | "decimals">;
  inAmountAtomic: string;
  outAmountAtomic: string;
  /** AXIOR-computed protective minimum (floor) at the requested slippage; Jupiter's own threshold also returned. */
  minimumReceivedAtomic: string;
  jupiterThresholdAtomic: string | null;
  slippageBps: number;
  priceImpactPct: string | null;
  feeBps: number | null;
  feeMint: string | null;
  router: string | null;
  route: { label: string; percent: number | null; inputMint: string; outputMint: string }[];
  requestId: string | null;
  transaction: string | null;
  transactionUnavailableReason: string | null;
  gasless: boolean | null;
  quotedAt: number;
  /** Quotes are short-lived; AXIOR treats them as expired after 30s. */
  expiresAt: number;
}

export const QUOTE_TTL_MS = 30_000;

export class QuoteValidationError extends Error {}

export function validateQuoteRequest(r: QuoteRequest): void {
  if (r.inputMint === r.outputMint) throw new QuoteValidationError("Input and output asset must differ");
  if (!/^[1-9]\d*$/.test(r.amount)) throw new QuoteValidationError("Amount must be a positive integer in atomic units");
  if (BigInt(r.amount) > 10n ** 24n) throw new QuoteValidationError("Amount exceeds maximum input");
  const s = r.slippageBps ?? 50;
  if (!Number.isInteger(s) || s < 1 || s > 1000) throw new QuoteValidationError("Slippage must be between 1 and 1000 bps");
  if (r.taker !== undefined && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.taker)) throw new QuoteValidationError("Taker must be a base58 Solana address");
  resolveTradableMint(r.inputMint, r.admitted);
  resolveTradableMint(r.outputMint, r.admitted);
  const unrev = [r.inputMint, r.outputMint].filter((m) => !isReviewedMint(m));
  if (unrev.length) {
    const other = unrev.length === 2 ? null : r.inputMint === unrev[0] ? r.outputMint : r.inputMint;
    if (other !== USDC_MINT && other !== SOL_MINT) throw new QuoteValidationError("Tokens not reviewed by AXIOR can only be swapped against USDC or SOL");
  }
}

export async function getJupiterOrder(r: QuoteRequest, opts: { apiKey?: string; fetchImpl?: typeof fetch; now?: () => number } = {}): Promise<NormalizedQuote> {
  validateQuoteRequest(r);
  const inA = resolveTradableMint(r.inputMint, r.admitted);
  const outA = resolveTradableMint(r.outputMint, r.admitted);
  const slippageBps = r.slippageBps ?? 50;
  const qs = new URLSearchParams({ inputMint: r.inputMint, outputMint: r.outputMint, amount: r.amount, slippageBps: String(slippageBps) });
  if (r.taker) qs.set("taker", r.taker);
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.apiKey) headers["x-api-key"] = opts.apiKey;
  const f = opts.fetchImpl ?? fetch;
  const res = await f(`${JUPITER_BASE}/order?${qs}`, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Jupiter /order ${res.status}: ${(body as any)?.error ?? (body as any)?.errorMessage ?? "error"}`);
  const o = orderSchema.parse(body);
  // Defensive: response must echo the requested assets.
  const first = o.routePlan[0]?.swapInfo;
  if (o.inAmount !== r.amount) throw new Error("Jupiter response inAmount does not match request");
  if (first && first.inputMint !== r.inputMint) throw new Error("Jupiter route input mint mismatch");
  const last = o.routePlan[o.routePlan.length - 1]?.swapInfo;
  if (last && last.outputMint !== r.outputMint) throw new Error("Jupiter route output mint mismatch");
  const now = (opts.now ?? Date.now)();
  const tx = o.transaction ?? null;
  return {
    provider: "jupiter-swap-v2",
    inputAsset: { id: inA.id, symbol: inA.symbol, mint: inA.mint, decimals: inA.decimals },
    outputAsset: { id: outA.id, symbol: outA.symbol, mint: outA.mint, decimals: outA.decimals },
    inAmountAtomic: o.inAmount,
    outAmountAtomic: o.outAmount,
    minimumReceivedAtomic: minimumReceived(BigInt(o.outAmount), slippageBps).toString(),
    jupiterThresholdAtomic: o.otherAmountThreshold ?? null,
    slippageBps: o.slippageBps ?? slippageBps,
    priceImpactPct: o.priceImpactPct ?? null,
    feeBps: o.feeBps ?? null,
    feeMint: o.feeMint ?? null,
    router: o.router ?? null,
    route: o.routePlan.map((p) => ({ label: p.swapInfo.label ?? "unknown", percent: p.percent ?? null, inputMint: p.swapInfo.inputMint, outputMint: p.swapInfo.outputMint })),
    requestId: o.requestId ?? null,
    transaction: tx && tx.length ? tx : null,
    transactionUnavailableReason: !r.taker ? "No wallet connected (quote only)" : tx === "" ? `${o.router ?? "router"} could not build a transaction (code ${o.errorCode ?? "?"}: ${o.errorMessage ?? "unknown"})` : null,
    gasless: o.gasless ?? null,
    quotedAt: now,
    expiresAt: now + QUOTE_TTL_MS,
  };
}

export function isQuoteExpired(q: Pick<NormalizedQuote, "expiresAt">, now = Date.now()): boolean {
  return now >= q.expiresAt;
}
