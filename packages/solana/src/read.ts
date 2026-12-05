export const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";
/**
 * Read-only Solana RPC surface for AXIOR Intelligence. Only allow-listed query methods can be called;
 * there is no way to submit, sign or simulate a transaction from this module (enforced by tests/security/intelligence-readonly.test.ts).
 */
export const READ_METHODS = ["getMultipleAccounts", "getAccountInfo", "getTokenLargestAccounts", "getTokenSupply", "getBalance", "getTokenAccountsByOwner", "getSignaturesForAddress", "getSlot"] as const;
export type ReadMethod = (typeof READ_METHODS)[number];

export async function readRpc<T>(url: string, method: ReadMethod, params: unknown[] = [], fetchImpl: typeof fetch = fetch): Promise<T> {
  if (!(READ_METHODS as readonly string[]).includes(method)) throw new Error(`RPC method ${method} is not read-only`);
  const r = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  if (!r.ok) throw new Error(`RPC ${method} HTTP ${r.status}`);
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
  return j.result as T;
}

export interface ReadAccount { pubkey: string; owner: string; lamports: bigint; data: Uint8Array; executable: boolean }
export async function readAccounts(url: string, pubkeys: string[], fetchImpl: typeof fetch = fetch): Promise<(ReadAccount | null)[]> {
  if (!pubkeys.length) return [];
  const r = await readRpc<{ value: ({ owner: string; lamports: number; data: [string, string]; executable: boolean } | null)[] }>(url, "getMultipleAccounts", [pubkeys, { encoding: "base64", commitment: "confirmed" }], fetchImpl);
  return r.value.map((a, i) => (a ? { pubkey: pubkeys[i]!, owner: a.owner, lamports: BigInt(a.lamports), data: Uint8Array.from(Buffer.from(a.data[0], "base64")), executable: a.executable } : null));
}

export async function readTokenLargestAccounts(url: string, mint: string, fetchImpl: typeof fetch = fetch) {
  return (await readRpc<{ value: { address: string; amount: string; decimals: number; uiAmountString: string }[] }>(url, "getTokenLargestAccounts", [mint, { commitment: "confirmed" }], fetchImpl)).value;
}

export async function readTokenSupply(url: string, mint: string, fetchImpl: typeof fetch = fetch) {
  return (await readRpc<{ value: { amount: string; decimals: number; uiAmountString: string } }>(url, "getTokenSupply", [mint, { commitment: "confirmed" }], fetchImpl)).value;
}

export async function readWalletTokens(url: string, owner: string, fetchImpl: typeof fetch = fetch) {
  const progs = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
  const [bal, ...lists] = await Promise.all([
    readRpc<{ value: number }>(url, "getBalance", [owner, { commitment: "confirmed" }], fetchImpl),
    ...progs.map((p) => readRpc<{ value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number; uiAmountString: string } } } } } }[] }>(url, "getTokenAccountsByOwner", [owner, { programId: p }, { encoding: "jsonParsed", commitment: "confirmed" }], fetchImpl)),
  ]);
  const tokens = lists.flatMap((l, i) => l.value.map((a) => ({ mint: a.account.data.parsed.info.mint, programId: progs[i]!, amountAtomic: a.account.data.parsed.info.tokenAmount.amount, decimals: a.account.data.parsed.info.tokenAmount.decimals, uiAmount: Number(a.account.data.parsed.info.tokenAmount.uiAmountString) }))).filter((t) => t.amountAtomic !== "0");
  return { lamports: BigInt(bal.value), tokens, fetchedAt: Date.now() };
}
