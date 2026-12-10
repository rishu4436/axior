/**
 * THE public mainnet broadcast path (user-signed transactions only).
 * (tests/security/safety.test.ts pins `sendTransaction` to this file, the QA broadcaster and packages/solana/src/fork.ts.)
 *
 * Refuses unless ALL hold, checked in this order, before the network send:
 *   1. live execution is enabled (MAINNET_BROADCAST_ENABLED kill switch + ticket secret), re-read at submit time;
 *   2. the ticket was issued by this server (HMAC) for an inspected, simulated, guardrail-checked transaction and has not expired;
 *   3. the signed bytes hash to exactly the ticket's message and every signature is valid;
 *   4. the only required signer, and fee payer, is the ticket's wallet;
 *   5. the RPC is verified to be Solana mainnet-beta (genesis hash).
 * The send uses RPC preflight (simulation) again. AXIOR never holds a user key.
 */
import { VersionedTransaction } from "@solana/web3.js";
import type { LiveConfig } from "@axior/config";
import { assertMainnet, rpc, validateSignedAgainstPrepared } from "@axior/solana";
import { verifyTicket, type TicketBody } from "./ticket";

export class LiveRefused extends Error {}

export async function liveBroadcastMainnet(opts: { cfg: LiveConfig; secret: string | undefined; ticket: string; signedBase64: string; rpcUrl: string; fetchImpl?: typeof fetch; beforeSend?: (wallet: string) => void }): Promise<{ signature: string; ticket: TicketBody }> {
  if (!opts.cfg.enabled) throw new LiveRefused(opts.cfg.reason); // (1)
  const ticket = verifyTicket(opts.ticket, opts.secret ?? ""); // (2)
  if (ticket.kind === "perps") throw new LiveRefused("perps tickets are submitted only through the perps execute path");
  const tx: VersionedTransaction = await validateSignedAgainstPrepared(opts.signedBase64, ticket.messageHash); // (3)
  const keys = tx.message.staticAccountKeys;
  if (tx.message.header.numRequiredSignatures !== 1 || keys[0]?.toBase58() !== ticket.wallet) throw new LiveRefused("the only signer and fee payer must be the prepared wallet"); // (4)
  opts.beforeSend?.(ticket.wallet); // per-wallet rate limit (throws to refuse)
  await assertMainnet(opts.rpcUrl, opts.fetchImpl); // (5)
  const signature = await rpc<string>(opts.rpcUrl, "sendTransaction", [opts.signedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 }], opts.fetchImpl);
  return { signature, ticket };
}
