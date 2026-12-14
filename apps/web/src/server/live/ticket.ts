/**
 * Execution tickets bind a wallet-signed transaction to the exact transaction AXIOR built, inspected and simulated.
 *
 * Serverless instances share no memory, so the prepare step returns an HMAC-SHA256-signed ticket that carries the
 * inspected message hash, the wallet, the valued notional and the expiry. The submit step accepts a signed transaction
 * only when the ticket verifies (constant-time), has not expired, and the signed bytes hash to exactly that message.
 * A ticket is issued only when inspection, simulation and every guardrail passed. It carries no secret.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface TicketBody {
  v: 1;
  kind: "swap" | "lending" | "perps";
  wallet: string;
  messageHash: string;
  notionalUsd: string;
  exp: number;
  swap?: { inputMint: string; outputMint: string; inAmount: string; outAmount: string; minimumOut: string };
  lending?: { description: string; nftId: number | null; vaultId: number | null };
  /** Jupiter Perps request: the signed transaction goes to Jupiter's execute endpoint (keeper + executor co-sign). */
  perps?: { action: "increase-position" | "decrease-position"; positionPubkey: string; asset: string; side: "long" | "short"; collateralUsd: string; sizeUsd: string; leverage: string; jupiterSigners: string[]; presigned: string[] };
}

const b64u = (b: Buffer) => b.toString("base64url");
const mac = (secret: string, payload: string) => createHmac("sha256", secret).update(`axior-ticket-v1.${payload}`).digest();

export function issueTicket(body: TicketBody, secret: string): string {
  if (!secret || secret.length < 32) throw new Error("ticket secret is not configured");
  const payload = b64u(Buffer.from(JSON.stringify(body)));
  return `${payload}.${b64u(mac(secret, payload))}`;
}

export class TicketError extends Error {}

export function verifyTicket(ticket: string, secret: string, now = Date.now()): TicketBody {
  if (!secret || secret.length < 32) throw new TicketError("ticket secret is not configured");
  const parts = typeof ticket === "string" ? ticket.split(".") : [];
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new TicketError("malformed execution ticket");
  const [payload, sig] = parts as [string, string];
  const want = mac(secret, payload);
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new TicketError("execution ticket signature is invalid");
  let body: TicketBody;
  try {
    body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TicketBody;
  } catch {
    throw new TicketError("malformed execution ticket");
  }
  if (body.v !== 1 || (body.kind !== "swap" && body.kind !== "lending" && body.kind !== "perps")) throw new TicketError("unsupported execution ticket");
  if (!Number.isFinite(body.exp) || now >= body.exp) throw new TicketError("execution ticket expired: prepare again (quotes and blockhashes are short-lived)");
  return body;
}
