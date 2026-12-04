export type InstrumentCategory =
  | "NATIVE"
  | "SPL_TOKEN"
  | "TOKEN_2022"
  | "WRAPPED"
  | "STABLECOIN"
  | "TOKENIZED_SECURITY"
  | "SYNTHETIC_DERIVATIVE"
  | "YIELD_BEARING";

export type VerificationStatus = "VERIFIED" | "UNVERIFIED" | "MISMATCH" | "FAILED";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";

export interface AssetRecord {
  /** Stable AXIOR id, e.g. "sol", "usdc", "nvdax". */
  id: string;
  network: "solana";
  mint: string;
  tokenProgram: string;
  decimals: number;
  /** Display label only — NEVER a settlement identifier. */
  symbol: string;
  name: string;
  coingeckoId: string | null;
  coingeckoRwaId: string | null;
  issuerId: string | null;
  /** e.g. "NASDAQ:NVDA" for tokenized equities. */
  underlying: string | null;
  categories: InstrumentCategory[];
  transferRestrictions: string | null;
  verification: VerificationStatus;
  /** Which independent sources agreed. */
  sources: string[];
  verificationNotes: string[];
  lastVerifiedAt: string | null;
  icon: string | null;
}
