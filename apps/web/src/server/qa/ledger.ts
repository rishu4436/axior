/**
 * Append-only spend ledger for the restricted mainnet QA environment.
 *
 * All amounts are micro-USD (1e-6 USD) as decimal strings so JSON never loses precision.
 * The ledger is deliberately simple and local: one process, synchronous append, one JSON object per line.
 * (A serverless deployment has no strongly consistent store, which is why QA broadcasting refuses to boot on Vercel.)
 * No secret, key material or RPC URL is ever written here.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type LedgerEntry =
  /** Owner authorization for ONE transaction (single use). Created by the owner via `pnpm qa:ledger authorize`. */
  | { type: "step-auth"; id: string; at: number; stepId: string; wallet: string; maxMicro: string; expiresAt: number; ownerRef: string }
  /** Cap reserved just before a signed transaction is broadcast. Counts against the total cap until released. */
  | { type: "reserve"; id: string; at: number; stepAuthId: string; stepId: string; wallet: string; micro: string; messageHash: string }
  | { type: "submitted"; id: string; at: number; signature: string }
  | { type: "settle"; id: string; at: number; signature: string; slot: number | null; outcome: "MAINNET_SETTLED" | "FAILED_ONCHAIN" }
  /** Only when the transaction is proven NOT to have landed (e.g. rejected before send). Frees the reserved cap. */
  | { type: "release"; id: string; at: number; reason: string }
  /** Broadcast outcome could not be determined; blocks all further QA transactions until the owner reconciles. */
  | { type: "unknown"; id: string; at: number; signature: string | null; note: string };

export interface QaLedger {
  load(): LedgerEntry[];
  append(e: LedgerEntry): void;
}

export class MemoryLedger implements QaLedger {
  readonly entries: LedgerEntry[] = [];
  load() { return [...this.entries]; }
  append(e: LedgerEntry) { this.entries.push(e); }
}

export class FileLedger implements QaLedger {
  constructor(private readonly path: string) {}
  load(): LedgerEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LedgerEntry);
  }
  append(e: LedgerEntry) {
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(e)}\n`, { mode: 0o600 });
  }
}

export interface LedgerState {
  /** Sum of every reserve that has not been released. Conservative: settled spend keeps its reserved amount. */
  committedMicro: bigint;
  txCount: number;
  /** Reserves with no settle / release / unknown yet (a transaction is in flight). */
  pendingIds: string[];
  unknownIds: string[];
  /** Step authorizations that are unexpired and unused. */
  openAuths: Extract<LedgerEntry, { type: "step-auth" }>[];
}

export function deriveState(entries: LedgerEntry[], now: number): LedgerState {
  const reserves = new Map<string, Extract<LedgerEntry, { type: "reserve" }>>();
  const done = new Set<string>();
  const released = new Set<string>();
  const unknown = new Set<string>();
  const consumed = new Set<string>();
  const auths: Extract<LedgerEntry, { type: "step-auth" }>[] = [];
  for (const e of entries) {
    switch (e.type) {
      case "step-auth": auths.push(e); break;
      case "reserve": reserves.set(e.id, e); consumed.add(e.stepAuthId); break;
      case "settle": done.add(e.id); unknown.delete(e.id); break;
      case "release": released.add(e.id); unknown.delete(e.id); break;
      case "unknown": unknown.add(e.id); break;
      case "submitted": break;
    }
  }
  let committed = 0n;
  const pending: string[] = [];
  for (const [id, r] of reserves) {
    if (released.has(id)) continue;
    committed += BigInt(r.micro);
    if (!done.has(id) && !unknown.has(id)) pending.push(id);
  }
  return { committedMicro: committed, txCount: [...reserves.keys()].filter((id) => !released.has(id)).length, pendingIds: pending, unknownIds: [...unknown], openAuths: auths.filter((a) => a.expiresAt > now && !consumed.has(a.id)) };
}
