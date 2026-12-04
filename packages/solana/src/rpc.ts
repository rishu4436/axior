import { PublicKey } from "@solana/web3.js";
import { MAINNET_GENESIS_HASH } from "./programs";

export const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";

export class RpcError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
  }
}

export async function rpc<T>(url: string, method: string, params: unknown[] = [], fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!res.ok) throw new RpcError(`RPC HTTP ${res.status}`, res.status);
  const j = (await res.json()) as { result?: T; error?: { code: number; message: string } };
  if (j.error) throw new RpcError(j.error.message, j.error.code);
  return j.result as T;
}

/** Validate that an RPC endpoint is actually Solana mainnet-beta. */
export async function assertMainnet(url: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const g = await rpc<string>(url, "getGenesisHash", [], fetchImpl);
  if (g !== MAINNET_GENESIS_HASH) throw new RpcError(`RPC ${url} is not mainnet-beta (genesis ${g})`);
}

export interface SimulationResult {
  ok: boolean;
  err: unknown;
  logs: string[];
  unitsConsumed: number | null;
  slot: number | null;
  /** Always true here: sigVerify disabled, blockhash replaced — this is a preview, not an execution. */
  previewOnly: true;
}

/**
 * Simulate (never send) a transaction. Uses sigVerify=false and
 * replaceRecentBlockhash=true so an unsigned transaction can be previewed.
 * There is intentionally NO sendTransaction function anywhere in AXIOR's
 * codebase at this milestone.
 */
export async function simulateTransaction(url: string, base64: string, fetchImpl: typeof fetch = fetch): Promise<SimulationResult> {
  const r = await rpc<{ context: { slot: number }; value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }>(
    url,
    "simulateTransaction",
    [base64, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "processed" }],
    fetchImpl,
  );
  return { ok: r.value.err === null, err: r.value.err, logs: r.value.logs ?? [], unitsConsumed: r.value.unitsConsumed ?? null, slot: r.context.slot, previewOnly: true };
}

export interface TokenBalance {
  mint: string;
  programId: string;
  amountAtomic: string;
  decimals: number;
  uiAmountString: string;
}

export async function getWalletBalances(url: string, owner: string, fetchImpl: typeof fetch = fetch) {
  const [lamports, spl, t22] = await Promise.all([
    rpc<{ value: number }>(url, "getBalance", [owner, { commitment: "confirmed" }], fetchImpl),
    rpc<{ value: any[] }>(url, "getTokenAccountsByOwner", [owner, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed", commitment: "confirmed" }], fetchImpl),
    rpc<{ value: any[] }>(url, "getTokenAccountsByOwner", [owner, { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }, { encoding: "jsonParsed", commitment: "confirmed" }], fetchImpl),
  ]);
  const toBal = (programId: string) => (a: any): TokenBalance => {
    const info = a.account.data.parsed.info;
    return { mint: info.mint, programId, amountAtomic: info.tokenAmount.amount, decimals: info.tokenAmount.decimals, uiAmountString: info.tokenAmount.uiAmountString };
  };
  const tokens = [...spl.value.map(toBal("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")), ...t22.value.map(toBal("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"))].filter((t) => t.amountAtomic !== "0");
  return { lamports: BigInt(lamports.value), tokens, fetchedAt: Date.now() };
}

export interface RawAccount { pubkey: string; owner: string; lamports: bigint; data: Uint8Array; executable: boolean }

export async function getMultipleAccounts(url: string, pubkeys: string[], fetchImpl: typeof fetch = fetch): Promise<(RawAccount | null)[]> {
  if (pubkeys.length === 0) return [];
  const r = await rpc<{ value: ({ owner: string; lamports: number; data: [string, string]; executable: boolean } | null)[] }>(url, "getMultipleAccounts", [pubkeys, { encoding: "base64", commitment: "confirmed" }], fetchImpl);
  return r.value.map((a, i) => (a ? { pubkey: pubkeys[i]!, owner: a.owner, lamports: BigInt(a.lamports), data: Uint8Array.from(Buffer.from(a.data[0], "base64")), executable: a.executable } : null));
}

export async function getLatestBlockhash(url: string, fetchImpl: typeof fetch = fetch): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const r = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(url, "getLatestBlockhash", [{ commitment: "confirmed" }], fetchImpl);
  return r.value;
}

export interface BalanceDiff { account: string; kind: "lamports" | "token"; mint?: string; before: string; after: string; delta: string }

/** SPL token account layout: mint 0..32, owner 32..64, amount u64 at 64. */
export function tokenAccountAmount(data: Uint8Array): { mint: string; owner: string; amount: bigint } | null {
  if (data.length < 72) return null;
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(data[64 + i]!);
  return { mint: new PublicKey(data.slice(0, 32)).toBase58(), owner: new PublicKey(data.slice(32, 64)).toBase58(), amount: v };
}

/**
 * Simulate and return post-state for the watched accounts so AXIOR can compute the
 * exact balance changes the transaction would cause (pre-state read just before).
 */
export async function simulateWithBalanceDiff(url: string, base64: string, watch: { account: string; kind: "lamports" | "token" }[], opts: { sigVerify?: boolean; replaceRecentBlockhash?: boolean } = {}, fetchImpl: typeof fetch = fetch) {
  const pre = await getMultipleAccounts(url, watch.map((w) => w.account), fetchImpl);
  const r = await rpc<{ context: { slot: number }; value: { err: unknown; logs: string[] | null; unitsConsumed?: number; accounts?: ({ lamports: number; data: [string, string]; owner: string } | null)[] } }>(
    url,
    "simulateTransaction",
    [base64, { encoding: "base64", sigVerify: opts.sigVerify ?? false, replaceRecentBlockhash: opts.replaceRecentBlockhash ?? true, commitment: "processed", accounts: { encoding: "base64", addresses: watch.map((w) => w.account) } }],
    fetchImpl,
  );
  const diffs: BalanceDiff[] = r.value.err !== null ? [] : watch.map((w, i) => {
    const before = pre[i];
    const after = r.value.accounts?.[i] ?? null;
    if (w.kind === "lamports") {
      const b = before?.lamports ?? 0n;
      const a = after ? BigInt(after.lamports) : 0n;
      return { account: w.account, kind: "lamports", before: b.toString(), after: a.toString(), delta: (a - b).toString() };
    }
    const b = before ? tokenAccountAmount(before.data) : null;
    const a = after ? tokenAccountAmount(Uint8Array.from(Buffer.from(after.data[0], "base64"))) : null;
    const bv = b?.amount ?? 0n;
    const av = a?.amount ?? 0n;
    return { account: w.account, kind: "token", mint: a?.mint ?? b?.mint, before: bv.toString(), after: av.toString(), delta: (av - bv).toString() };
  });
  return { ok: r.value.err === null, err: r.value.err, logs: r.value.logs ?? [], unitsConsumed: r.value.unitsConsumed ?? null, slot: r.context.slot, diffs };
}
