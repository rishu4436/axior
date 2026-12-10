/**
 * Universal asset discovery (§6.1/§6.2): normalize Jupiter Tokens V2 metadata and derive a per-asset capability matrix.
 * Jupiter metadata is routing/metadata evidence, NOT proof of safety; a valid quote never makes a mint live-eligible.
 * LIVE_ELIGIBLE: reviewed registry mints, OR (owner decision 2026-12-10) any Solana SPL/Token-2022 mint that Jupiter's
 * token search returns: user-signed swaps against USDC/SOL with a "Not reviewed by AXIOR" badge and warnings.
 * Only "no Jupiter route" or a failed simulation blocks; every execution gate still applies per trade.
 */
export interface JupToken {
  mint: string; symbol: string; name: string; decimals: number | null; tokenProgram: string | null;
  holderCount: number | null; liquidityUsd: number | null; mcapUsd: number | null; usdPrice: number | null;
  isVerified: boolean | null; organicScoreLabel: string | null; tags: string[];
  audit: { mintAuthorityDisabled: boolean | null; freezeAuthorityDisabled: boolean | null; topHoldersPercentage: number | null } | null;
  updatedAt: string | null;
}
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x)) ? Number(x) : null);
const bool = (x: unknown) => (typeof x === "boolean" ? x : null);
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function jupTokenRow(raw: unknown): JupToken | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const mint = typeof r.id === "string" ? r.id : null;
  if (!mint || !B58.test(mint)) return null;
  const audit = r.audit && typeof r.audit === "object" ? (r.audit as Record<string, unknown>) : null;
  return {
    mint, symbol: String(r.symbol ?? "").slice(0, 24), name: String(r.name ?? "").slice(0, 80), decimals: num(r.decimals), tokenProgram: typeof r.tokenProgram === "string" ? r.tokenProgram : null,
    holderCount: num(r.holderCount), liquidityUsd: num(r.liquidity), mcapUsd: num(r.mcap), usdPrice: num(r.usdPrice), isVerified: bool(r.isVerified),
    organicScoreLabel: typeof r.organicScoreLabel === "string" ? r.organicScoreLabel : null, tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string").slice(0, 10) : [],
    audit: audit ? { mintAuthorityDisabled: bool(audit.mintAuthorityDisabled), freezeAuthorityDisabled: bool(audit.freezeAuthorityDisabled), topHoldersPercentage: num(audit.topHoldersPercentage) } : null,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : null,
  };
}

export type CapState = "YES" | "NO" | "UNKNOWN" | "NOT_CHECKED";
export interface Capability { capability: "DISCOVERED" | "RESEARCH_AVAILABLE" | "QUOTE_AVAILABLE" | "DEMO_AVAILABLE" | "LIVE_ELIGIBLE" | "RESTRICTED"; state: CapState; reason: string }

export function capabilityMatrix(i: {
  discoveredBy: string[]; marketData: boolean; candles: boolean;
  registry: { verified: boolean; tradable: boolean; demo: boolean } | null;
  mint?: { program: string | null; extensions: string[]; mintAuthority: string | null; freezeAuthority: string | null } | null;
  network: "solana" | "global";
  /** Exact-mint match in Jupiter Tokens V2 search (routing evidence). */
  jupiterListed?: boolean;
}): Capability[] {
  const out: Capability[] = [];
  out.push({ capability: "DISCOVERED", state: i.discoveredBy.length ? "YES" : "NO", reason: i.discoveredBy.length ? `Returned by ${i.discoveredBy.join(", ")}.` : "No provider returned this identity." });
  out.push({ capability: "RESEARCH_AVAILABLE", state: i.marketData ? "YES" : "NO", reason: i.marketData ? `Market data available${i.candles ? " with candle history" : "; no candle history resolved"}.` : "No reliable market data resolved; nothing is estimated." });
  out.push({ capability: "QUOTE_AVAILABLE", state: i.network === "solana" ? "NOT_CHECKED" : "NO", reason: i.network === "solana" ? "Not requested on this page. A Jupiter quote would show routability only, never permission to trade." : "Not a Solana token: AXIOR trades on Solana only." });
  const reg = i.registry;
  out.push({ capability: "DEMO_AVAILABLE", state: reg?.demo ? "YES" : "NO", reason: reg?.demo ? "In AXIOR's reviewed registry with a demo market." : "Demo trading covers AXIOR's reviewed markets only." });
  const risks: string[] = [];
  const tokenProgram = !!i.mint?.program && (i.mint.program === TOKEN_PROGRAM || i.mint.program === TOKEN_2022_PROGRAM);
  if (i.mint) {
    if (i.mint.program && !tokenProgram) risks.push("mint owned by an unknown program");
    if (i.mint.mintAuthority) risks.push("mint authority active (supply can grow)");
    if (i.mint.freezeAuthority) risks.push("freeze authority active");
    for (const e of i.mint.extensions) if (["PermanentDelegate", "TransferHook", "Pausable", "TransferFeeConfig", "NonTransferable", "DefaultAccountState"].includes(e)) risks.push(`Token-2022 ${e}`);
  }
  const reviewed = !!(reg?.verified && reg.tradable);
  const unreviewedTradable = !reviewed && i.network === "solana" && tokenProgram && !!i.jupiterListed;
  out.push({ capability: "LIVE_ELIGIBLE", state: reviewed || unreviewedTradable ? "YES" : "NO",
    reason: reviewed ? "In AXIOR's reviewed registry; every existing execution gate still applies per trade."
      : unreviewedTradable ? "Not reviewed by AXIOR. User-signed swaps against USDC or SOL are allowed when Jupiter routes them; warnings are shown on the ticket; blocked only if Jupiter has no route or the simulation fails. Every execution gate applies."
      : i.network === "global" ? "Not a Solana token: AXIOR trades on Solana only."
      : !i.mint ? "Mint account not read; cannot be traded." : !tokenProgram ? "Not an SPL Token or Token-2022 mint." : "Jupiter token search does not return this mint." });
  const restricted = !reviewed && !unreviewedTradable && (risks.length > 0 || i.network === "global" || !i.mint || !i.jupiterListed);
  out.push({ capability: "RESTRICTED", state: reviewed || unreviewedTradable ? "NO" : restricted ? "YES" : "UNKNOWN",
    reason: reviewed ? "Reviewed AXIOR market."
      : unreviewedTradable ? (risks.length ? `Not blocked; shown as ticket warnings: ${risks.join("; ")}.` : "Not blocked; no adverse mint controls found on-chain (still not reviewed by AXIOR).")
      : risks.length ? `Research-only: ${risks.join("; ")}.` : i.network === "global" ? "Research-only: global asset without a reviewed Solana mint." : !i.mint ? "Research-only: mint account not read." : "Research-only: not returned by Jupiter token search." });
  return out;
}
