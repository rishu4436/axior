export type PerpAction = "increase-position" | "decrease-position";
export interface PerpRequest {
  txid: string;
  wallet: string;
  action: PerpAction;
  positionPubkey: string;
  submittedAt: number;
}
export interface PerpStatus {
  status: "SUBMITTED_WAITING_FOR_KEEPER" | "AWAITING_INDEX" | "FILLED" | "FAILED" | "EXPIRED_UNSEEN" | "UNKNOWN";
  slot: number | null;
  err: unknown;
  keeperSigned: boolean | null;
}

/** The first (fee payer) signature is the Solana transaction ID, including before an executor co-signs.
 * Retain only this public ID for recovery when the browser leaves before submission returns. */
export function signatureId(bytes: Uint8Array) {
  if (bytes.length !== 64 || bytes.every((b) => b === 0)) throw new Error("Missing wallet signature.");
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let encoded = "";
  for (; n > 0n; n /= 58n) encoded = alphabet[Number(n % 58n)] + encoded;
  return "1".repeat(bytes.findIndex((b) => b !== 0)) + encoded;
}
