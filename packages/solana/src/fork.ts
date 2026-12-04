import { VersionedTransaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import { rpc, RpcError, getMultipleAccounts, tokenAccountAmount } from "./rpc";
import { messageHashOf } from "./semantics";

/**
 * Surfpool fork execution (classification: FORK).
 *
 * Surfpool forked from mainnet reports the MAINNET genesis hash, so genesis alone
 * cannot tell a fork from mainnet. A target counts as a fork only if BOTH:
 *   1. the RPC host is loopback (127.0.0.1 / localhost / ::1), and
 *   2. it answers the Surfnet-only cheatcode `surfnet_getSurfnetInfo`.
 * Mainnet RPC providers satisfy neither. This is the ONLY place in AXIOR that calls
 * the `sendTransaction` RPC method, and it refuses any non-fork endpoint.
 */
export function isLoopbackUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
  } catch {
    return false;
  }
}

export class NotAForkError extends Error {}

export async function assertForkTarget(url: string, fetchImpl: typeof fetch = fetch): Promise<{ slot: number }> {
  if (!isLoopbackUrl(url)) throw new NotAForkError(`Refusing ${url}: fork execution requires a loopback Surfpool RPC`);
  try {
    const r = await rpc<{ context: { slot: number } }>(url, "surfnet_getSurfnetInfo", [], fetchImpl);
    return { slot: r.context.slot };
  } catch (e) {
    throw new NotAForkError(`Refusing ${url}: endpoint does not answer surfnet_getSurfnetInfo (${(e as Error).message})`);
  }
}

/** Verify every required signature over the exact message bytes. */
export function verifySignatures(tx: VersionedTransaction): boolean {
  const msg = tx.message.serialize();
  const n = tx.message.header.numRequiredSignatures;
  for (let i = 0; i < n; i++) {
    const sig = tx.signatures[i];
    const key = tx.message.staticAccountKeys[i];
    if (!sig || !key || sig.every((b) => b === 0)) return false;
    if (!ed25519.verify(sig, msg, key.toBytes())) return false;
  }
  return true;
}

/**
 * Validate a wallet-signed transaction against the prepared/inspected one:
 * identical message bytes (hash), all signatures valid.
 */
export async function validateSignedAgainstPrepared(signedBase64: string, preparedMessageHash: string): Promise<VersionedTransaction> {
  const tx = VersionedTransaction.deserialize(Buffer.from(signedBase64, "base64"));
  const h = await messageHashOf(tx);
  if (h !== preparedMessageHash) throw new Error("Signed transaction differs from the inspected transaction (message hash mismatch)");
  if (!verifySignatures(tx)) throw new Error("Signature verification failed");
  return tx;
}

export async function forkSendTransaction(url: string, signedBase64: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  await assertForkTarget(url, fetchImpl);
  return rpc<string>(url, "sendTransaction", [signedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "processed" }], fetchImpl);
}

export async function waitForConfirmation(url: string, signature: string, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<{ status: "confirmed" | "finalized" | "failed" | "timeout"; slot: number | null; err: unknown }> {
  const end = Date.now() + (opts.timeoutMs ?? 30_000);
  while (Date.now() < end) {
    const r = await rpc<{ value: ({ slot: number; err: unknown; confirmationStatus: string } | null)[] }>(url, "getSignatureStatuses", [[signature], { searchTransactionHistory: true }], opts.fetchImpl);
    const s = r.value[0];
    if (s) {
      if (s.err) return { status: "failed", slot: s.slot, err: s.err };
      if (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized") return { status: s.confirmationStatus, slot: s.slot, err: null };
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  return { status: "timeout", slot: null, err: null };
}

/* Surfpool cheatcodes used only to fund LOCAL TEST wallets on the fork. */
export async function forkSetLamports(url: string, account: string, lamports: bigint, fetchImpl: typeof fetch = fetch) {
  await assertForkTarget(url, fetchImpl);
  return rpc(url, "surfnet_setAccount", [account, { lamports: Number(lamports) }], fetchImpl);
}
export async function forkSetTokenBalance(url: string, owner: string, mint: string, amount: bigint, tokenProgram: string, fetchImpl: typeof fetch = fetch) {
  await assertForkTarget(url, fetchImpl);
  return rpc(url, "surfnet_setTokenAccount", [owner, mint, { amount: Number(amount), state: "initialized" }, tokenProgram], fetchImpl);
}

export { RpcError };

/**
 * Surfpool caches each account the first time it is read. Liquidity-pool state then drifts
 * from mainnet and fresh Jupiter routes fail (e.g. "InvalidFirstTickArrayAccount"). Before
 * simulating, AXIOR re-syncs every route account (except the wallet's own accounts) from
 * mainnet with `surfnet_resetAccount`, so the fork reflects current mainnet state.
 */
export async function forkRefreshAccounts(url: string, pubkeys: string[], keep: Set<string>, fetchImpl: typeof fetch = fetch): Promise<number> {
  await assertForkTarget(url, fetchImpl);
  const targets = [...new Set(pubkeys)].filter((k) => !keep.has(k) && !SKIP_REFRESH.has(k));
  await Promise.all(targets.map((k) => rpc(url, "surfnet_resetAccount", [k, { includeOwnedAccounts: false }], fetchImpl).catch(() => undefined)));
  return targets.length;
}
const SKIP_REFRESH = new Set([
  "11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "SysvarRent111111111111111111111111111111111", "SysvarC1ock11111111111111111111111111111111", "So11111111111111111111111111111111111111112",
]);

/**
 * Like forkRefreshAccounts, but never resets the wallet or any token account the wallet owns
 * on the fork (those hold the locally funded test balances and positions created on the fork).
 */
export async function forkRefreshRouteAccounts(url: string, pubkeys: string[], wallet: string, fetchImpl: typeof fetch = fetch, forkDirty: Set<string> = new Set()): Promise<number> {
  // forkDirty: accounts already written by earlier fork transactions in the same flow. Resetting them would
  // mix fork-local and mainnet state (e.g. a position created on the fork vs. a vault counter from mainnet).
  const uniq = [...new Set(pubkeys)].filter((k) => k !== wallet && !SKIP_REFRESH.has(k) && !forkDirty.has(k));
  const keep = new Set<string>([wallet, ...forkDirty]);
  for (let i = 0; i < uniq.length; i += 100) {
    const batch = uniq.slice(i, i + 100);
    const accs = await getMultipleAccounts(url, batch, fetchImpl);
    accs.forEach((a, j) => {
      if (!a) return;
      const isToken = a.owner === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" || a.owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
      if (isToken && a.data.length >= 165) {
        const t = tokenAccountAmount(a.data);
        if (t?.owner === wallet) keep.add(batch[j]!);
      }
    });
  }
  return forkRefreshAccounts(url, uniq, keep, fetchImpl);
}
