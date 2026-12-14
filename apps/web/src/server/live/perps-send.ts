/**
 * THE Jupiter Perps submission path (user-signed requests only). This is the only file that calls Jupiter's
 * perps `/transaction/execute` (tests/security/safety.test.ts pins it here).
 *
 * Refuses unless ALL hold, in this order, before the network call:
 *   1. live execution is enabled (MAINNET_BROADCAST_ENABLED kill switch + ticket secret), re-read at submit time. Increases also require LIVE_PERPS_ENABLED.
 *   2. the HMAC ticket was issued by this server for a perps request that passed inspection (program allowlist incl.
 *      the Jupiter Perps program), mainnet simulation, the collateral USD cap and leverage limits, and has not expired;
 *   3. the signed bytes hash to exactly the inspected message; the wallet (fee payer) signature is valid; Jupiter's
 *      pre-signed keeper signature is valid; only Jupiter's executor signature may still be missing;
 * Jupiter's executor co-signs and broadcasts. A returned txid is a SUBMITTED request, never a fill: the fill is
 * recognised only after keeper confirmation and a matching executed trade in the Jupiter index (server/perps.ts).
 */
import type { LiveConfig } from "@axior/config";
import { PERPS_API, executeResponseSchema, JUPITER_PERPS_KEEPER_SIGNER } from "@axior/perps";
import { validatePartiallySigned } from "@axior/solana";
import { verifyTicket, type TicketBody } from "./ticket";
import { PERPS_PAUSED } from "./perps-policy";

/** A refusal by a perps gate (maps to HTTP 422). */
export class PerpsRefused extends Error {}

export async function livePerpsExecute(opts: { cfg: LiveConfig; secret: string | undefined; ticket: string; signedBase64: string; fetchImpl?: typeof fetch; beforeSend?: (wallet: string) => void }): Promise<{ txid: string; ticket: TicketBody }> {
  if (!opts.cfg.enabled) throw new PerpsRefused(opts.cfg.reason); // (1)
  const ticket = verifyTicket(opts.ticket, opts.secret ?? ""); // (2)
  if (ticket.kind !== "perps" || !ticket.perps) throw new PerpsRefused("not a perps execution ticket");
  // A ticket issued before the operator paused increases cannot override the current setting.
  if (ticket.perps.action !== "decrease-position" && !opts.cfg.perpsEnabled) throw new PerpsRefused(PERPS_PAUSED);
  const { jupiterSigners, presigned } = ticket.perps;
  if (!presigned.includes(JUPITER_PERPS_KEEPER_SIGNER)) throw new PerpsRefused("Jupiter's keeper did not pre-sign this request");
  const tx = await validatePartiallySigned(opts.signedBase64, { messageHash: ticket.messageHash, mustSign: [ticket.wallet, ...presigned], mayBePending: jupiterSigners.filter((s) => !presigned.includes(s)) }); // (3)
  if (tx.message.staticAccountKeys[0]?.toBase58() !== ticket.wallet) throw new PerpsRefused("the fee payer must be the prepared wallet");
  opts.beforeSend?.(ticket.wallet);
  const res = await (opts.fetchImpl ?? fetch)(`${PERPS_API}/v2/transaction/execute`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: ticket.perps.action, serializedTxBase64: opts.signedBase64 }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Jupiter execute ${res.status}: ${String(body.message ?? body.error ?? res.statusText).slice(0, 300)}`);
  return { txid: executeResponseSchema.parse(body).txid, ticket };
}
