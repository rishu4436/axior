import "server-only";
import { byMint, isReviewedMint, type AssetRecord } from "@axior/asset-registry";
import { decodeMint } from "@axior/solana/token2022";
import { readAccounts } from "@axior/solana/read";
import { ctx } from "./context";
import { jupiterSearch, validMint } from "./discovery";
import { mintWarnings, unreviewedRecord, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type MintFacts, type UnreviewedToken } from "@/lib/unreviewed";

export class AdmissionError extends Error {}

const g = globalThis as unknown as { __axiorAdmit?: Map<string, { at: number; v: UnreviewedToken }> };
const cache = (g.__axiorAdmit ??= new Map());
const TTL = 60_000;

/**
 * Admit a mint that is NOT in AXIOR's reviewed registry for user-signed spot swaps:
 *  1. it must be a valid mint address returned (exact match) by Jupiter Tokens V2 search;
 *  2. the mint account is read from Solana mainnet RPC and must be owned by SPL Token or Token-2022;
 *  3. decimals / token program come from chain only; mint controls become visible warnings.
 * Routability is proven later by Jupiter /build (no route → hard block) and simulation (fail → hard block).
 */
export async function admitMint(mint: string): Promise<UnreviewedToken> {
  if (!validMint(mint)) throw new AdmissionError("Not a valid Solana mint address");
  if (isReviewedMint(mint)) throw new AdmissionError("Mint is in AXIOR's reviewed registry; it does not need admission");
  const reg = byMint(mint);
  if (reg && (reg.verification === "MISMATCH" || reg.verification === "FAILED")) throw new AdmissionError(`AXIOR's registry marks this mint ${reg.verification}; it is blocked`);
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const [search, accs] = await Promise.all([jupiterSearch(mint), readAccounts(ctx().rpcUrl, [mint])]);
  const j = search.rows.find((r) => r.mint === mint);
  if (!j) throw new AdmissionError(search.error ? `Jupiter token search unavailable (${search.error})` : "Jupiter token search does not return this mint; it cannot be traded");
  const acc = accs[0];
  if (!acc) throw new AdmissionError("No account at this mint address on Solana mainnet");
  if (acc.owner !== TOKEN_PROGRAM && acc.owner !== TOKEN_2022_PROGRAM) throw new AdmissionError("Account is not owned by the SPL Token or Token-2022 program");
  const d = decodeMint(acc.data);
  const m: MintFacts = {
    program: acc.owner, decimals: d.decimals, mintAuthority: d.mintAuthority, freezeAuthority: d.freezeAuthority, extensions: d.extensions,
    transferFee: d.transferFee ? { olderBps: d.transferFee.olderBps, newerBps: d.transferFee.newerBps, newerMaxFee: d.transferFee.newerMaxFee } : null,
    transferHookProgram: d.transferHookProgram, permanentDelegate: d.permanentDelegate, nonTransferable: d.nonTransferable,
    defaultAccountState: d.defaultAccountState, pausable: d.pausable ? { paused: d.pausable.paused } : null,
  };
  const jf = { symbol: j.symbol, name: j.name, decimals: j.decimals, liquidityUsd: j.liquidityUsd, isVerified: j.isVerified, organicScoreLabel: j.organicScoreLabel };
  const warnings = mintWarnings(m, jf);
  const v: UnreviewedToken = { mint, reviewed: false, record: unreviewedRecord(mint, m, jf, warnings), warnings, liquidityUsd: j.liquidityUsd, checkedAt: Date.now(), sources: ["Solana RPC getMultipleAccounts (mint account)", "Jupiter Tokens V2 search"] };
  cache.set(mint, { at: Date.now(), v });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return v;
}

/** Admit every non-reviewed mint in a pair. Reviewed mints pass through untouched. */
export async function admitPair(mints: string[]): Promise<{ admitted: AssetRecord[]; tokens: UnreviewedToken[] }> {
  const tokens = await Promise.all(mints.filter((x) => x && !isReviewedMint(x)).map(admitMint));
  return { admitted: tokens.map((t) => t.record), tokens };
}
