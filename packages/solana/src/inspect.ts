import { VersionedTransaction, PublicKey } from "@solana/web3.js";
import { DEFAULT_ALLOWLIST, PROGRAMS, PROGRAM_LABELS } from "./programs";

export interface InstructionSummary {
  programId: string;
  label: string;
  allowed: boolean;
  accounts: number;
  dataLength: number;
}

export interface InspectionResult {
  ok: boolean;
  version: "legacy" | 0 | 1 | number;
  feePayer: string;
  requiredSigners: string[];
  recentBlockhash: string;
  instructions: InstructionSummary[];
  addressLookupTables: string[];
  computeUnitLimit: number | null;
  computeUnitPriceMicroLamports: bigint | null;
  /** Max priority fee in lamports = ceil(CU limit × price / 1e6). null if either unknown. */
  maxPriorityFeeLamports: bigint | null;
  /** Base fee: 5000 lamports per required signature (Solana fee schedule). */
  baseFeeLamports: bigint;
  issues: string[];
  sizeBytes: number;
}

function readU32LE(b: Uint8Array, o: number) {
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}
function readU64LE(b: Uint8Array, o: number): bigint {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]!);
  return v;
}

/**
 * Decode and inspect a base64 transaction before it is ever shown for signing.
 * Rejects: unknown programs, unexpected fee payer, signers other than the
 * expected wallet (+ optional documented co-signers), and oversize payloads.
 * Note: invoked program IDs must be static account keys (they cannot be loaded
 * from lookup tables), so the program allowlist check is complete without
 * resolving ALTs.
 */
export function inspectTransaction(
  base64: string,
  opts: { expectedFeePayer: string; allowlist?: ReadonlySet<string>; allowAdditionalSigners?: boolean },
): InspectionResult {
  const issues: string[] = [];
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > 1232) issues.push(`Transaction size ${bytes.length} exceeds the 1232-byte packet limit`);
  const tx = VersionedTransaction.deserialize(bytes);
  const msg = tx.message;
  const keys = msg.staticAccountKeys.map((k: PublicKey) => k.toBase58());
  const numSigners = msg.header.numRequiredSignatures;
  const requiredSigners = keys.slice(0, numSigners);
  const feePayer = keys[0] ?? "";
  const allow = opts.allowlist ?? DEFAULT_ALLOWLIST;

  if (feePayer !== opts.expectedFeePayer) issues.push(`Fee payer ${feePayer} is not the connected wallet ${opts.expectedFeePayer}`);
  const extra = requiredSigners.filter((s) => s !== opts.expectedFeePayer);
  if (extra.length && !opts.allowAdditionalSigners) issues.push(`Unexpected additional signer(s): ${extra.join(", ")}`);

  let cuLimit: number | null = null;
  let cuPrice: bigint | null = null;
  const instructions: InstructionSummary[] = msg.compiledInstructions.map((ix) => {
    const programId = keys[ix.programIdIndex];
    if (programId === undefined) {
      issues.push("Instruction program loaded from a lookup table (not permitted)");
      return { programId: "<lookup>", label: "Unknown", allowed: false, accounts: ix.accountKeyIndexes.length, dataLength: ix.data.length };
    }
    const allowed = allow.has(programId);
    if (!allowed) issues.push(`Program ${programId} is not on the AXIOR allowlist`);
    if (programId === PROGRAMS.COMPUTE_BUDGET) {
      const d = ix.data;
      if (d[0] === 2 && d.length >= 5) cuLimit = readU32LE(d, 1);
      if (d[0] === 3 && d.length >= 9) cuPrice = readU64LE(d, 1);
    }
    return { programId, label: PROGRAM_LABELS[programId] ?? "Unrecognized program", allowed, accounts: ix.accountKeyIndexes.length, dataLength: ix.data.length };
  });

  const alts = msg.addressTableLookups.map((l) => l.accountKey.toBase58());
  const maxPriority = cuLimit !== null && cuPrice !== null ? (BigInt(cuLimit) * (cuPrice as bigint) + 999_999n) / 1_000_000n : null;
  return {
    ok: issues.length === 0,
    version: msg.version,
    feePayer,
    requiredSigners,
    recentBlockhash: msg.recentBlockhash,
    instructions,
    addressLookupTables: alts,
    computeUnitLimit: cuLimit,
    computeUnitPriceMicroLamports: cuPrice,
    maxPriorityFeeLamports: maxPriority,
    baseFeeLamports: 5000n * BigInt(numSigners),
    issues,
    sizeBytes: bytes.length,
  };
}
