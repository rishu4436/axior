/**
 * Program allowlist for transaction inspection. Only programs listed here may
 * appear in a transaction presented for signature. Sources: Solana SPL docs
 * (system/token/ATA/compute budget/memo) and Jupiter developer docs (Swap
 * program). Anything else is rejected and surfaced to the user.
 */
export const PROGRAMS = {
  SYSTEM: "11111111111111111111111111111111",
  COMPUTE_BUDGET: "ComputeBudget111111111111111111111111111111",
  TOKEN: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  TOKEN_2022: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  ASSOCIATED_TOKEN: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  MEMO: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  JUPITER_SWAP_V6: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  // Jupiter Lend (developers.jup.ag/docs/lend/architecture: program IDs)
  JUP_LEND_LENDING: "jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9",
  JUP_LEND_VAULTS: "jupr81YtYssSyPt8jbnGuiWon5f6x9TcDEFxYe3Bdzi",
  JUP_LEND_LIQUIDITY: "jupeiUmn818Jg1ekPURTpr4mFo29p46vygyykFJ3wZC",
  // Kamino Lend (docs.kamino.com)
  KAMINO_LEND: "KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD",
  // Jupiter Perpetuals (docs.jup.ag perps technical reference). Inspection/simulation only: AXIOR has no perps signing path.
  JUPITER_PERPS: "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu",
} as const;

export const PROGRAM_LABELS: Record<string, string> = {
  [PROGRAMS.SYSTEM]: "System Program",
  [PROGRAMS.COMPUTE_BUDGET]: "Compute Budget",
  [PROGRAMS.TOKEN]: "SPL Token",
  [PROGRAMS.TOKEN_2022]: "Token-2022",
  [PROGRAMS.ASSOCIATED_TOKEN]: "Associated Token Account",
  [PROGRAMS.MEMO]: "Memo",
  [PROGRAMS.JUPITER_SWAP_V6]: "Jupiter Swap (v6 program)",
  [PROGRAMS.JUP_LEND_LENDING]: "Jupiter Lend · Earn",
  [PROGRAMS.JUPITER_PERPS]: "Jupiter Perpetuals",
  [PROGRAMS.JUP_LEND_VAULTS]: "Jupiter Lend · Vaults",
  [PROGRAMS.JUP_LEND_LIQUIDITY]: "Jupiter Lend · Liquidity",
  [PROGRAMS.KAMINO_LEND]: "Kamino Lend",
  // Not part of PROGRAMS/DEFAULT_ALLOWLIST: decoded and policy-checked instruction by instruction in semantics.ts.
  AddressLookupTab1e1111111111111111111111111: "Address Lookup Table",
};

export const DEFAULT_ALLOWLIST: ReadonlySet<string> = new Set(Object.values(PROGRAMS));

/**
 * Programs that appear ONLY in Jupiter Perps transactions (close/decrease carries a signed oracle price update).
 * Never part of the spot/lending DEFAULT_ALLOWLIST; used solely for perps inspection.
 * - Ed25519SigVerify: Solana's native signature-verification precompile (verifies the signed price message).
 * - Jupiter Doves: Jupiter's oracle program; owns the "Doves Custody Price" accounts (Solscan label, 2026-12-10).
 */
export const PERPS_EXTRA_PROGRAMS = {
  ED25519_SIG_VERIFY: "Ed25519SigVerify111111111111111111111111111",
  JUPITER_DOVES: "DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e",
} as const;
PROGRAM_LABELS[PERPS_EXTRA_PROGRAMS.ED25519_SIG_VERIFY] = "Ed25519 signature verify (native)";
PROGRAM_LABELS[PERPS_EXTRA_PROGRAMS.JUPITER_DOVES] = "Jupiter Doves oracle";
export const PERPS_ALLOWLIST: ReadonlySet<string> = new Set([...DEFAULT_ALLOWLIST, ...Object.values(PERPS_EXTRA_PROGRAMS)]);

/** Solana mainnet-beta genesis hash — used for network identity validation. */
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
