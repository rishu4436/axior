import { z } from "zod";
import { AddressLookupTableAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { resolveTradableMint } from "@axior/asset-registry";
import { JUPITER_BASE, validateQuoteRequest, type QuoteRequest } from "./jupiter";
import { decodeLookupTable, type LookupTableState } from "./semantics";

/**
 * Jupiter Swap V2 `/build` (developers.jup.ag): returns the swap as raw instructions
 * plus lookup-table addresses instead of an assembled transaction. AXIOR uses it to
 * PREPARE transactions itself (blockhash from the target cluster, tables verified on-chain).
 * Unlike `/order`, `/build` does not reject takers that hold no mainnet balance, which
 * is what lets locally funded Surfpool test wallets exercise the real Jupiter program.
 */
const ixSchema = z.object({
  programId: z.string(),
  accounts: z.array(z.object({ pubkey: z.string(), isSigner: z.boolean(), isWritable: z.boolean() })),
  data: z.string(),
});
export const buildSchema = z.object({
  inputMint: z.string(),
  outputMint: z.string(),
  inAmount: z.string(),
  outAmount: z.string(),
  otherAmountThreshold: z.string(),
  swapMode: z.string(),
  slippageBps: z.number(),
  priceImpactPct: z.string().nullable().optional(),
  routePlan: z.array(z.object({ percent: z.number().optional(), swapInfo: z.object({ label: z.string().optional(), ammKey: z.string().optional(), inputMint: z.string(), outputMint: z.string() }) })),
  computeBudgetInstructions: z.array(ixSchema).default([]),
  setupInstructions: z.array(ixSchema).default([]),
  swapInstruction: ixSchema,
  cleanupInstruction: ixSchema.nullable().optional(),
  otherInstructions: z.array(ixSchema).default([]),
  tipInstruction: ixSchema.nullable().optional(),
  addressesByLookupTableAddress: z.record(z.string(), z.array(z.string())).nullable().optional(),
});
export type JupiterBuild = z.infer<typeof buildSchema>;

export async function getJupiterBuild(r: QuoteRequest & { taker: string }, opts: { apiKey?: string; fetchImpl?: typeof fetch } = {}): Promise<JupiterBuild> {
  validateQuoteRequest(r);
  const qs = new URLSearchParams({ inputMint: r.inputMint, outputMint: r.outputMint, amount: r.amount, slippageBps: String(r.slippageBps ?? 50), taker: r.taker });
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.apiKey) headers["x-api-key"] = opts.apiKey;
  const res = await (opts.fetchImpl ?? fetch)(`${JUPITER_BASE}/build?${qs}`, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Jupiter /build ${res.status}: ${(body as any)?.error ?? "error"}`);
  const b = buildSchema.parse(body);
  if (b.inputMint !== r.inputMint || b.outputMint !== r.outputMint) throw new Error("Jupiter /build mints do not match the request");
  if (b.inAmount !== r.amount) throw new Error("Jupiter /build inAmount does not match the request");
  if (b.slippageBps !== (r.slippageBps ?? 50)) throw new Error("Jupiter /build slippage does not match the request");
  resolveTradableMint(b.inputMint, r.admitted);
  resolveTradableMint(b.outputMint, r.admitted);
  return b;
}

const toIx = (i: z.infer<typeof ixSchema>) =>
  new TransactionInstruction({ programId: new PublicKey(i.programId), keys: i.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(i.data, "base64") });

/**
 * Assemble an unsigned v0 transaction. Lookup tables are taken from the ON-CHAIN
 * state the caller fetched (never from Jupiter's response); Jupiter's claimed
 * addresses must match the on-chain tables exactly or assembly is refused.
 */
export function assembleSwapTransaction(b: JupiterBuild, payer: string, recentBlockhash: string, tables: Map<string, LookupTableState>): VersionedTransaction {
  const claimed = b.addressesByLookupTableAddress ?? {};
  const altAccounts: AddressLookupTableAccount[] = [];
  for (const [addr, addrs] of Object.entries(claimed)) {
    const t = tables.get(addr);
    if (!t) throw new Error(`Lookup table ${addr} was not loaded from the cluster`);
    if (addrs.length > t.addresses.length || addrs.some((a, i) => t.addresses[i] !== a)) throw new Error(`Lookup table ${addr}: Jupiter's addresses do not match on-chain state`);
    altAccounts.push(new AddressLookupTableAccount({ key: new PublicKey(addr), state: { deactivationSlot: BigInt(t.deactivationSlot), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: t.authority ? new PublicKey(t.authority) : undefined, addresses: t.addresses.map((a) => new PublicKey(a)) } }));
  }
  const ixs = [
    ...b.computeBudgetInstructions,
    ...b.setupInstructions,
    b.swapInstruction,
    ...(b.cleanupInstruction ? [b.cleanupInstruction] : []),
    ...b.otherInstructions,
  ].map(toIx);
  const msg = new TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash, instructions: ixs }).compileToV0Message(altAccounts);
  return new VersionedTransaction(msg);
}

export { decodeLookupTable };

/** Generic: assemble venue-provided raw instructions into an unsigned v0 tx using on-chain-verified tables. */
export interface RawIx { programId: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string }
export function assembleFromInstructions(ixs: RawIx[], payer: string, recentBlockhash: string, tables: Map<string, LookupTableState>, tableAddrs: string[]): VersionedTransaction {
  const altAccounts = tableAddrs.map((addr) => {
    const t = tables.get(addr);
    if (!t) throw new Error(`Lookup table ${addr} was not loaded from the cluster`);
    return new AddressLookupTableAccount({ key: new PublicKey(addr), state: { deactivationSlot: BigInt(t.deactivationSlot), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: t.authority ? new PublicKey(t.authority) : undefined, addresses: t.addresses.map((a) => new PublicKey(a)) } });
  });
  const msg = new TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash, instructions: ixs.map(toIx) }).compileToV0Message(altAccounts);
  return new VersionedTransaction(msg);
}
