import { rpc } from "./rpc";

/**
 * Settlement reconciliation from the confirmed transaction's metadata
 * (getTransaction pre/post balances): what ACTUALLY moved for the wallet,
 * compared with what was quoted. Classification is carried explicitly.
 */
export type ExecutionClassification = "FORK" | "MAINNET_SETTLED";

export interface ExecutionReceipt {
  classification: ExecutionClassification;
  cluster: string;
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
  feeLamports: string;
  computeUnitsConsumed: number | null;
  wallet: string;
  inputMint: string;
  outputMint: string;
  quotedInAtomic: string;
  quotedOutAtomic: string;
  minimumOutAtomic: string;
  actualInAtomic: string;
  actualOutAtomic: string;
  /** (quotedOut - actualOut) / quotedOut in bps; negative = better than quoted. */
  shortfallBps: string;
  minimumRespected: boolean;
  walletLamportDelta: string;
  rentLockedLamports: string;
  messageHash: string;
  reconciledAt: number;
}

const WSOL = "So11111111111111111111111111111111111111112";

interface TxMeta {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances: { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }[];
    postTokenBalances: { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }[];
    computeUnitsConsumed?: number;
    loadedAddresses?: { writable: string[]; readonly: string[] };
  };
  transaction: { message: { accountKeys: string[] } };
}

export async function fetchTransactionMeta(url: string, signature: string, fetchImpl: typeof fetch = fetch): Promise<TxMeta | null> {
  return rpc<TxMeta | null>(url, "getTransaction", [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }], fetchImpl);
}

export function reconcile(t: TxMeta, p: { classification: ExecutionClassification; cluster: string; signature: string; wallet: string; inputMint: string; outputMint: string; quotedInAtomic: string; quotedOutAtomic: string; minimumOutAtomic: string; messageHash: string; now: number }): ExecutionReceipt {
  const m = t.meta;
  const keys = [...t.transaction.message.accountKeys, ...(m.loadedAddresses?.writable ?? []), ...(m.loadedAddresses?.readonly ?? [])];
  const tokenDelta = (mint: string) => {
    let pre = 0n, post = 0n;
    for (const b of m.preTokenBalances) if (b.owner === p.wallet && b.mint === mint) pre += BigInt(b.uiTokenAmount.amount);
    for (const b of m.postTokenBalances) if (b.owner === p.wallet && b.mint === mint) post += BigInt(b.uiTokenAmount.amount);
    return post - pre;
  };
  const walletIdx = keys.indexOf(p.wallet);
  const lamDelta = BigInt(m.postBalances[walletIdx] ?? 0) - BigInt(m.preBalances[walletIdx] ?? 0);
  const fee = BigInt(m.fee);
  // Rent locked in token accounts the wallet newly owns after the tx (e.g. a created output ATA).
  const preIdx = new Set(m.preTokenBalances.filter((b) => b.owner === p.wallet).map((b) => b.accountIndex));
  let rent = 0n;
  for (const b of m.postTokenBalances) if (b.owner === p.wallet && !preIdx.has(b.accountIndex)) rent += BigInt(m.postBalances[b.accountIndex] ?? 0);

  const nativeIn = p.inputMint === WSOL;
  const nativeOut = p.outputMint === WSOL;
  // WSOL legs are wrapped/unwrapped inside the tx; measure them through the wallet's lamports.
  const actualIn = nativeIn ? -(lamDelta + fee + rent) + tokenDelta(WSOL) * -1n : -tokenDelta(p.inputMint);
  const actualOut = nativeOut ? lamDelta + fee + rent + tokenDelta(WSOL) : tokenDelta(p.outputMint);
  const q = BigInt(p.quotedOutAtomic);
  const shortfall = q > 0n ? ((q - actualOut) * 10_000n * 100n) / q : 0n; // centi-bps
  return {
    classification: p.classification,
    cluster: p.cluster,
    signature: p.signature,
    slot: t.slot,
    blockTime: t.blockTime,
    err: m.err,
    feeLamports: fee.toString(),
    computeUnitsConsumed: m.computeUnitsConsumed ?? null,
    wallet: p.wallet,
    inputMint: p.inputMint,
    outputMint: p.outputMint,
    quotedInAtomic: p.quotedInAtomic,
    quotedOutAtomic: p.quotedOutAtomic,
    minimumOutAtomic: p.minimumOutAtomic,
    actualInAtomic: actualIn.toString(),
    actualOutAtomic: actualOut.toString(),
    shortfallBps: (Number(shortfall) / 100).toFixed(2),
    minimumRespected: actualOut >= BigInt(p.minimumOutAtomic),
    walletLamportDelta: lamDelta.toString(),
    rentLockedLamports: rent.toString(),
    messageHash: p.messageHash,
    reconciledAt: p.now,
  };
}

/** Generic wallet balance changes by mint from a confirmed transaction (lending, perps, swaps). */
export function walletDeltas(t: TxMeta, wallet: string): { lamports: string; feeLamports: string; tokens: { mint: string; delta: string }[] } {
  const m = t.meta;
  const keys = [...t.transaction.message.accountKeys, ...(m.loadedAddresses?.writable ?? []), ...(m.loadedAddresses?.readonly ?? [])];
  const i = keys.indexOf(wallet);
  const mints = new Map<string, bigint>();
  for (const b of m.preTokenBalances) if (b.owner === wallet) mints.set(b.mint, (mints.get(b.mint) ?? 0n) - BigInt(b.uiTokenAmount.amount));
  for (const b of m.postTokenBalances) if (b.owner === wallet) mints.set(b.mint, (mints.get(b.mint) ?? 0n) + BigInt(b.uiTokenAmount.amount));
  return { lamports: (BigInt(m.postBalances[i] ?? 0) - BigInt(m.preBalances[i] ?? 0)).toString(), feeLamports: String(m.fee), tokens: [...mints].filter(([, d]) => d !== 0n).map(([mint, d]) => ({ mint, delta: d.toString() })) };
}
export type { TxMeta };
