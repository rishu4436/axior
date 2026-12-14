/** Fee estimate for the programs permitted by AXIOR's spot and lending inspection.
 * Solana budgets each instruction separately when the transaction has no explicit
 * limit. The priority fee uses that budget, not the units consumed in simulation.
 * See https://solana.com/docs/core/fees/compute-budget
 */
const SYSTEM = "11111111111111111111111111111111";
const BUDGET = "ComputeBudget111111111111111111111111111111";
const MAX_UNITS = 1_400_000n;
interface Instruction { programId: string; kind: string; fields: Record<string, string> }

export function feeEstimateLamports(insp: { signers: string[]; instructions: Instruction[] }): bigint {
  let explicit: bigint | undefined;
  let fallback = 0n;
  let price = 0n;
  for (const { programId, kind, fields } of insp.instructions) {
    fallback += programId === SYSTEM || programId === BUDGET ? 3_000n : 200_000n;
    if (programId !== BUDGET) continue;
    if (kind === "SetComputeUnitLimit" && fields.units) explicit = BigInt(fields.units);
    if (kind === "SetComputeUnitPrice" && fields.microLamports) price = BigInt(fields.microLamports);
  }
  const units = explicit ?? fallback;
  const priority = ((units > MAX_UNITS ? MAX_UNITS : units) * price + 999_999n) / 1_000_000n;
  return 5_000n * BigInt(Math.max(1, insp.signers.length)) + priority;
}
