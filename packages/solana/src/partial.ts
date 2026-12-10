import { VersionedTransaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import { messageHashOf } from "./semantics";

/**
 * Validate a multi-signer transaction that a third party (e.g. Jupiter's perps executor) completes after the user signs.
 * - the message must hash to exactly the inspected message;
 * - every key in `mustSign` must be a required signer with a VALID signature;
 * - a missing (all-zero) signature is allowed ONLY for keys in `mayBePending`;
 * - every signature that is present must verify.
 */
export async function validatePartiallySigned(signedBase64: string, o: { messageHash: string; mustSign: string[]; mayBePending: string[] }): Promise<VersionedTransaction> {
  const tx = VersionedTransaction.deserialize(Buffer.from(signedBase64, "base64"));
  if ((await messageHashOf(tx)) !== o.messageHash) throw new Error("Signed transaction differs from the inspected transaction (message hash mismatch)");
  const msg = tx.message.serialize();
  const n = tx.message.header.numRequiredSignatures;
  const keys = tx.message.staticAccountKeys.slice(0, n).map((k) => k.toBase58());
  for (const m of o.mustSign) if (!keys.includes(m)) throw new Error(`${m} is not a required signer`);
  for (let i = 0; i < n; i++) {
    const sig = tx.signatures[i];
    const key = keys[i]!;
    const empty = !sig || sig.every((b) => b === 0);
    if (empty) {
      if (o.mustSign.includes(key) || !o.mayBePending.includes(key)) throw new Error(`Missing signature for ${key}`);
      continue;
    }
    if (!ed25519.verify(sig, msg, tx.message.staticAccountKeys[i]!.toBytes())) throw new Error(`Signature verification failed for ${key}`);
  }
  return tx;
}
