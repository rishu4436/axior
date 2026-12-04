/**
 * Capture real Jupiter Perps data for offline tests (packages/perps/src/__fixtures__):
 *  - custody accounts (raw, from mainnet RPC) for SOL/ETH/BTC/USDC
 *  - perps-api pool-info for SOL/ETH/BTC (cross-check of the on-chain borrow-rate derivation)
 *  - one public trader's executed Increase + Decrease/Liquidation fills from /v1/trades, plus the
 *    on-chain status of those transactions (settlement reconciliation evidence; read-only)
 *  - one v2 increase build for the same public trader (quote + a structural summary of the
 *    returned transaction: signers, programs). Nothing is signed or sent.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { getMultipleAccounts, rpc } from "../packages/solana/src/index";
import { JLP_ASSETS, USDC_CUSTODY, buildIncrease, fetchPoolInfo, fetchTrades } from "../packages/perps/src/index";
import { VersionedTransaction } from "@solana/web3.js";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const TRADER = process.argv[2] ?? "6hfJes2DEhRduFYCzMwk1pakYEHoeqAT8GkP5uDYDu54"; // public top trader from /v1/top-traders
const dir = "packages/perps/src/__fixtures__";
mkdirSync(dir, { recursive: true });
const capturedAt = new Date().toISOString();

const keys = [...JLP_ASSETS.map((a) => a.custody), USDC_CUSTODY];
const accs = await getMultipleAccounts(RPC, keys);
const custodies: Record<string, { owner: string; dataBase64: string }> = {};
keys.forEach((k, i) => {
  const a = accs[i];
  if (!a) throw new Error(`custody ${k} missing`);
  custodies[k] = { owner: a.owner, dataBase64: Buffer.from(a.data).toString("base64") };
});
const pools: Record<string, unknown> = {};
for (const a of JLP_ASSETS) pools[a.asset] = await fetchPoolInfo(a.mint);
writeFileSync(`${dir}/custodies.json`, JSON.stringify({ capturedAt, rpc: RPC.includes("mainnet-beta") ? "public mainnet-beta" : "configured mainnet RPC", custodies, poolInfo: pools }, null, 1));

const trades = await fetchTrades(TRADER);
const inc = trades.find((t) => t.action === "Increase" && t.orderType === "Market");
const dec = inc && trades.find((t) => t.positionPubkey === inc.positionPubkey && t.action === "Decrease" && t.createdTime > inc.createdTime);
const chain: Record<string, unknown> = {};
for (const t of [inc, dec].filter(Boolean) as typeof trades) {
  const tx = await rpc<{ meta: { err: unknown; fee: number }; slot: number; blockTime: number; transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>(RPC, "getTransaction", [t.txHash, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "finalized" }]);
  chain[t.txHash] = tx
    ? { slot: tx.slot, blockTime: tx.blockTime, err: tx.meta.err, feeLamports: tx.meta.fee, signers: tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey) }
    : null;
}
writeFileSync(`${dir}/trades.json`, JSON.stringify({ capturedAt, trader: TRADER, increase: inc ?? null, decrease: dec ?? null, onChain: chain }, null, 1));

const built = await buildIncrease({ asset: "SOL", inputToken: "USDC", inputTokenAmount: "10000000", side: "long", leverage: "3", maxSlippageBps: "100", walletAddress: TRADER });
let txSummary: Record<string, unknown> | null = null;
if (built.serializedTxBase64) {
  const tx = VersionedTransaction.deserialize(Buffer.from(built.serializedTxBase64, "base64"));
  const k = tx.message.staticAccountKeys.map((x) => x.toBase58());
  const n = tx.message.header.numRequiredSignatures;
  txSummary = {
    version: tx.version,
    requiredSigners: k.slice(0, n),
    presignedBy: k.slice(0, n).filter((_, i) => tx.signatures[i]!.some((b) => b !== 0)),
    programs: [...new Set(tx.message.compiledInstructions.map((i) => k[i.programIdIndex]))],
    addressLookupTables: tx.message.addressTableLookups.map((l) => l.accountKey.toBase58()),
  };
}
writeFileSync(`${dir}/increase-build.json`, JSON.stringify({ capturedAt, request: { asset: "SOL", inputToken: "USDC", inputTokenAmount: "10000000", side: "long", leverage: "3", maxSlippageBps: "100", walletAddress: TRADER }, positionPubkey: built.positionPubkey, quote: built.quote, txMetadata: built.txMetadata, requireKeeperSignature: built.requireKeeperSignature ?? null, txSummary }, null, 1));
console.log("captured", capturedAt, { inc: inc?.txHash.slice(0, 8), dec: dec?.txHash.slice(0, 8), txSummary });
