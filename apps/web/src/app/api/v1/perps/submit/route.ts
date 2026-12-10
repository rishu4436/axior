import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { resolveLive } from "@axior/config";
import { ctx } from "@/server/context";
import { badRequest } from "@/server/respond";
import { livePerpsExecute, PerpsRefused } from "@/server/live/perps-send";
import { RateLimiter } from "@/server/live/ratelimit";
import { TicketError } from "@/server/live/ticket";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const rl = globalThis as unknown as { __axiorPerpRl?: { ip: RateLimiter; wallet: RateLimiter } };
const limiters = (perMin: number) => (rl.__axiorPerpRl ??= { ip: new RateLimiter(perMin), wallet: new RateLimiter(perMin) });
const noStore = { "cache-control": "no-store" };

/**
 * Submit a USER-SIGNED Jupiter Perps request (open or close) through Jupiter's execute endpoint.
 * Kill switch, HMAC ticket, message-hash binding, signature checks and rate limits apply (server/live/perps-send.ts).
 * The response is a SUBMITTED request; poll /api/v1/perps/status for the on-chain keeper execution.
 */
export async function POST(req: NextRequest) {
  let b: { ticket?: string; signedTx?: string };
  try { b = await req.json(); } catch { return badRequest("invalid JSON"); }
  if (typeof b.ticket !== "string" || typeof b.signedTx !== "string") return badRequest("ticket and signedTx are required");
  const c = ctx();
  const cfg = resolveLive(c.env);
  if (!cfg.enabled) return NextResponse.json({ ok: false, error: { code: "BROADCAST_DISABLED", message: cfg.reason } }, { status: 403, headers: noStore });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  const lim = limiters(cfg.submitPerMin);
  const byIp = lim.ip.take(`ip:${ip}`);
  if (!byIp.ok) return NextResponse.json({ ok: false, error: { code: "RATE_LIMITED", message: `Too many submissions; retry in ${byIp.retryAfterS} s` } }, { status: 429, headers: { ...noStore, "retry-after": String(byIp.retryAfterS) } });
  try {
    const r = await livePerpsExecute({ cfg, secret: c.env.EXECUTION_TICKET_SECRET, ticket: b.ticket, signedBase64: b.signedTx, beforeSend: (w) => {
      const x = lim.wallet.take(`w:${w}`);
      if (!x.ok) throw new PerpsRefused(`Too many submissions for this wallet; retry in ${x.retryAfterS} s`);
    } });
    return NextResponse.json({ ok: true, data: { txid: r.txid, action: r.ticket.perps!.action, positionPubkey: r.ticket.perps!.positionPubkey, status: "SUBMITTED_WAITING_FOR_KEEPER", submittedAt: Date.now() } }, { headers: noStore });
  } catch (e) {
    const msg = (e as Error).message;
    const refused = e instanceof TicketError || e instanceof PerpsRefused || /message hash mismatch|Signature verification failed|Missing signature|not a required signer/.test(msg);
    return NextResponse.json({ ok: false, error: { code: refused ? "REFUSED" : "SEND_REJECTED", message: msg.slice(0, 500) } }, { status: refused ? 422 : 502, headers: noStore });
  }
}
