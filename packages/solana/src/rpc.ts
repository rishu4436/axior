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
