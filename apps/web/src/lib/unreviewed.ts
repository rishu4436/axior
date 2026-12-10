/**
 * Unreviewed-token trading (owner decision 2026-12-10: "if jupiter enable trade we can swap").
 * Pure warning derivation from the ON-CHAIN mint account and Jupiter Tokens V2 metadata. Warnings never block;
 * only "Jupiter has no route" and "simulation failed" block, and every existing execution gate still applies.
 */
import type { AssetRecord } from "@axior/asset-registry";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
/** Below this Jupiter-reported liquidity the ticket shows a low-liquidity warning. */
export const LOW_LIQUIDITY_USD = 50_000;

export interface MintWarning { code: string; message: string }
export interface MintFacts {
  program: string;
  decimals: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: string[];
  transferFee: { olderBps: number; newerBps: number; newerMaxFee: string } | null;
  transferHookProgram: string | null;
  permanentDelegate: string | null;
  nonTransferable: boolean;
  defaultAccountState: number | null;
  pausable: { paused: boolean } | null;
}
export interface JupFacts { symbol: string; name: string; decimals: number | null; liquidityUsd: number | null; isVerified: boolean | null; organicScoreLabel: string | null; icon?: string | null }

export interface UnreviewedToken {
  mint: string;
  reviewed: false;
  record: AssetRecord;
  warnings: MintWarning[];
  liquidityUsd: number | null;
  checkedAt: number;
  sources: string[];
}

export function mintWarnings(m: MintFacts, j: JupFacts): MintWarning[] {
  const w: MintWarning[] = [{ code: "NOT_REVIEWED", message: "Not reviewed by AXIOR. Identity, issuer and contract risk are unchecked; only on-chain mint controls were read." }];
  if (m.mintAuthority) w.push({ code: "MINT_AUTHORITY", message: `Mint authority is active (${m.mintAuthority}): supply can be increased at any time.` });
  if (m.freezeAuthority) w.push({ code: "FREEZE_AUTHORITY", message: `Freeze authority is active (${m.freezeAuthority}): your token account can be frozen.` });
  if (m.program === TOKEN_2022_PROGRAM) {
    const bps = Math.max(m.transferFee?.olderBps ?? 0, m.transferFee?.newerBps ?? 0);
    if (m.transferFee && bps > 0) w.push({ code: "TRANSFER_FEE", message: `Token-2022 transfer fee up to ${(bps / 100).toFixed(2)}% on every transfer (you receive less than the gross amount).` });
    else if (m.transferFee) w.push({ code: "TRANSFER_FEE", message: "Token-2022 transfer-fee extension present (currently 0%, the authority can raise it)." });
    if (m.transferHookProgram) w.push({ code: "TRANSFER_HOOK", message: `Token-2022 transfer hook: program ${m.transferHookProgram} runs on every transfer and can make transfers fail.` });
    if (m.permanentDelegate) w.push({ code: "PERMANENT_DELEGATE", message: `Token-2022 permanent delegate (${m.permanentDelegate}) can move or burn tokens from any holder.` });
    if (m.nonTransferable) w.push({ code: "NON_TRANSFERABLE", message: "Token-2022 non-transferable: the token cannot be moved; a swap will fail simulation." });
    if (m.defaultAccountState === 2) w.push({ code: "DEFAULT_FROZEN", message: "Token-2022 default account state is FROZEN: new holder accounts start frozen." });
    if (m.pausable) w.push({ code: "PAUSABLE", message: m.pausable.paused ? "Token-2022 pausable: transfers are currently PAUSED." : "Token-2022 pausable: the authority can pause all transfers." });
  }
  if (j.liquidityUsd == null) w.push({ code: "LIQUIDITY_UNKNOWN", message: "Jupiter reports no liquidity figure for this token." });
  else if (j.liquidityUsd < LOW_LIQUIDITY_USD) w.push({ code: "LOW_LIQUIDITY", message: `Low liquidity: about $${Math.round(j.liquidityUsd).toLocaleString("en-US")} per Jupiter. Expect price impact and difficulty exiting.` });
  if (j.isVerified === false) w.push({ code: "JUPITER_UNVERIFIED", message: "Jupiter does not tag this token as verified." });
  if (j.organicScoreLabel === "low") w.push({ code: "LOW_ORGANIC_SCORE", message: "Jupiter organic score is low (activity may be inorganic)." });
  if (j.decimals != null && j.decimals !== m.decimals) w.push({ code: "DECIMALS_MISMATCH", message: `Jupiter reports ${j.decimals} decimals but the mint account has ${m.decimals}; AXIOR uses the on-chain value.` });
  return w;
}

/** Build the trading record. Decimals and token program come only from the on-chain mint account. */
export function unreviewedRecord(mint: string, m: MintFacts, j: JupFacts, warnings: MintWarning[]): AssetRecord {
  return {
    id: `mint:${mint}`, network: "solana", mint, tokenProgram: m.program, decimals: m.decimals,
    symbol: (j.symbol || mint.slice(0, 4)).slice(0, 16), name: (j.name || "Unknown token").slice(0, 64),
    coingeckoId: null, coingeckoRwaId: null, issuerId: null, underlying: null,
    categories: [m.program === TOKEN_2022_PROGRAM ? "TOKEN_2022" : "SPL_TOKEN"], transferRestrictions: null,
    verification: "UNVERIFIED", sources: ["solana-rpc:mint-account", "jupiter:tokens-v2-search"],
    verificationNotes: warnings.map((x) => x.message), lastVerifiedAt: null, icon: j.icon ?? null,
  };
}
