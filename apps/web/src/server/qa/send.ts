/**
 * THE ONLY mainnet broadcast path in AXIOR, and it exists only for the restricted QA environment.
 * (tests/security/safety.test.ts pins `sendTransaction` to exactly this file and packages/solana/src/fork.ts.)
 *
 * It refuses unless ALL hold, checked in this order, before any network call that could move funds:
 *   1. the caller holds a genuine, unused, unexpired QaAuthorization issued by the gate (single use);
 *   2. the QA kill switch is off and QA mode is on (re-checked here, after signing);
 *   3. the signed bytes hash to exactly the message that was inspected, simulated and cap-checked, and every
 *      signature is valid;
 *   4. the fee payer and the only signer is the allowlisted wallet in the authorization;
 *   5. the RPC is verified to be Solana mainnet-beta (genesis hash).
 * AXIOR never holds a key: the signature in `signedBase64` comes from the owner's own wallet extension.
 */
import { VersionedTransaction } from "@solana/web3.js";
import { assertMainnet, rpc, validateSignedAgainstPrepared } from "@axior/solana";
import type { QaAuthorization } from "./gate";

export async function qaBroadcastMainnet(opts: { auth: QaAuthorization; rpcUrl: string; signedBase64: string; fetchImpl?: typeof fetch }): Promise<string> {
  const { auth } = opts;
  auth.gate.consume(auth); // (1) + (2): throws for forged, reused, expired, killed
  const tx: VersionedTransaction = await validateSignedAgainstPrepared(opts.signedBase64, auth.messageHash); // (3)
  const keys = tx.message.staticAccountKeys;
  const required = tx.message.header.numRequiredSignatures;
  if (required !== 1 || keys[0]?.toBase58() !== auth.wallet) throw new Error("QA broadcast refused: the only signer must be the allowlisted wallet"); // (4)
  await assertMainnet(opts.rpcUrl, opts.fetchImpl); // (5)
  return rpc<string>(opts.rpcUrl, "sendTransaction", [opts.signedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 }], opts.fetchImpl);
}
