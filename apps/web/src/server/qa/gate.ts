/**
 * Restricted-QA transaction gate.
 *
 * The ONLY object that can authorise a mainnet broadcast is a `QaAuthorization`, and the ONLY way to obtain one is
 * `QaGate.authorize()`, which checks (all server-side, fail-closed): QA enabled, kill switch off, wallet on the owner
 * allowlist, a known USD notional within the per-transaction cap, the cumulative total cap (hard ceiling $50), the
 * transaction-count cap, no other transaction in flight or unresolved, and an unused, unexpired owner authorization for
 * this single transaction. Intelligence, strategy, alert and paper-trading code has no import path to this module
 * (enforced by tests/security/qa-isolation.test.ts).
 */
import { randomUUID } from "node:crypto";
import { QA_HARD_TOTAL_CAP_USD, type QaConfig } from "@axior/config";
import { deriveState, type LedgerEntry, type LedgerState, type QaLedger } from "./ledger";

export const MICRO = 1_000_000n;
/** Valuation safety margin on top of the prepared notional (price drift between prepare and broadcast). */
export const NOTIONAL_BUFFER_BPS = 500n;

export function toMicro(usd: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usd.trim());
  if (!m) throw new Error(`invalid USD amount: ${usd}`);
  return BigInt(m[1]!) * MICRO + BigInt((m[2] ?? "").padEnd(6, "0"));
}
export const fmtUsd = (micro: bigint): string => `${micro / MICRO}.${(micro % MICRO).toString().padStart(6, "0").slice(0, 2)}`;

/** Decimal string to an integer scaled by 1e12 (extra digits truncated). */
function scaled12(price: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(price.trim());
  if (!m) throw new Error(`invalid price: ${price}`);
  return BigInt(m[1]!) * 10n ** 12n + BigInt((m[2] ?? "").slice(0, 12).padEnd(12, "0"));
}

export interface ValuedLeg {
  /** "SOL" for lamports, otherwise the mint. */
  asset: string;
  /** Signed change in the wallet's balance, atomic units. */
  deltaAtomic: bigint;
  decimals: number;
  /** USD per whole unit as a decimal string, or null when no trustworthy price exists. */
  priceUsd: string | null;
}

/**
 * Gross USD notional of a transaction from the simulated wallet balance changes: the larger of total value out and
 * total value in (so a borrow is sized by the debt drawn, a deposit by the amount deposited). Fees and rent paid in SOL
 * are included. Unknown prices fail closed: the notional is unknown and the gate refuses.
 */
export function notionalMicro(legs: ValuedLeg[]): { ok: true; micro: bigint } | { ok: false; unpriced: string[] } {
  let out = 0n, inn = 0n;
  const unpriced: string[] = [];
  for (const l of legs) {
    if (l.deltaAtomic === 0n) continue;
    if (l.priceUsd === null) { unpriced.push(l.asset); continue; }
    const abs = l.deltaAtomic < 0n ? -l.deltaAtomic : l.deltaAtomic;
    // micro-USD = abs / 10^decimals * price * 1e6, with the price held at 12 decimal places
    const value = (abs * scaled12(l.priceUsd)) / 10n ** BigInt(l.decimals + 6);
    if (l.deltaAtomic < 0n) out += value; else inn += value;
  }
  if (unpriced.length) return { ok: false, unpriced };
  const gross = out > inn ? out : inn;
  return { ok: true, micro: (gross * (10_000n + NOTIONAL_BUFFER_BPS)) / 10_000n };
}

export type QaDenyCode =
  | "QA_DISABLED" | "KILL_SWITCH" | "WALLET_NOT_ALLOWLISTED" | "NOTIONAL_UNKNOWN" | "PER_TX_CAP" | "TOTAL_CAP" | "TX_COUNT_CAP"
  | "TX_IN_FLIGHT" | "UNRESOLVED_TX" | "NO_OWNER_AUTHORIZATION" | "TX_NOT_SIMULATED_OK";

export interface QaEvaluation {
  allowed: boolean;
  codes: QaDenyCode[];
  reasons: string[];
  notionalMicro: bigint | null;
  remainingMicro: bigint;
  perTxCapMicro: bigint;
}

export class QaDenied extends Error {
  constructor(readonly evaluation: QaEvaluation) {
    super(`QA gate refused: ${evaluation.reasons.join("; ")}`);
  }
}

const ISSUED = new WeakSet<object>();
const CONSUMED = new WeakSet<object>();

export interface QaAuthorization {
  readonly id: string;
  readonly wallet: string;
  readonly messageHash: string;
  readonly stepId: string;
  readonly notionalMicro: bigint;
  readonly expiresAt: number;
  /** Opaque: gate identity, so an authorization is only valid for the gate that issued it. */
  readonly gate: QaGate;
}

export interface QaGateDeps {
  now?: () => number;
  /** Returns true when the kill switch is engaged (file present, env flag, ...). Checked on EVERY evaluation and broadcast. */
  killEngaged: () => boolean;
}

export class QaGate {
  private readonly now: () => number;
  private readonly allow: ReadonlySet<string>;
  readonly totalCapMicro: bigint;
  readonly perTxCapMicro: bigint;

  constructor(readonly cfg: QaConfig, readonly ledger: QaLedger, private readonly deps: QaGateDeps) {
    this.now = deps.now ?? Date.now;
    this.allow = new Set(cfg.allowlist);
    // Even a hand-built config cannot exceed the hard ceiling.
    const hard = toMicro(String(QA_HARD_TOTAL_CAP_USD));
    const total = cfg.enabled ? toMicro(cfg.totalCapUsd) : 0n;
    this.totalCapMicro = total > hard ? hard : total;
    const per = cfg.enabled ? toMicro(cfg.perTxCapUsd) : 0n;
    this.perTxCapMicro = per > this.totalCapMicro ? this.totalCapMicro : per;
  }

  isKilled(): boolean { return this.cfg.killSwitch || this.deps.killEngaged(); }
  state(): LedgerState { return deriveState(this.ledger.load(), this.now()); }
  walletAllowed(wallet: string): boolean { return this.allow.has(wallet); }

  /** Pure check, no side effects. `simulatedOk` must be true only when inspection passed AND simulation succeeded. */
  evaluate(req: { wallet: string; notionalMicro: bigint | null; simulatedOk: boolean }): QaEvaluation {
    const codes: QaDenyCode[] = [];
    const reasons: string[] = [];
    const deny = (c: QaDenyCode, r: string) => { codes.push(c); reasons.push(r); };
    const st = this.state();
    const remaining = this.totalCapMicro > st.committedMicro ? this.totalCapMicro - st.committedMicro : 0n;
    if (!this.cfg.enabled) deny("QA_DISABLED", "QA mode is off");
    if (this.cfg.enabled) {
      if (this.isKilled()) deny("KILL_SWITCH", "QA kill switch is engaged");
      if (!this.allow.has(req.wallet)) deny("WALLET_NOT_ALLOWLISTED", "wallet is not on the owner QA allowlist");
      if (!req.simulatedOk) deny("TX_NOT_SIMULATED_OK", "transaction did not pass inspection and simulation");
      if (req.notionalMicro === null || req.notionalMicro <= 0n) deny("NOTIONAL_UNKNOWN", "USD notional could not be determined from trusted prices");
      else {
        if (req.notionalMicro > this.perTxCapMicro) deny("PER_TX_CAP", `notional $${fmtUsd(req.notionalMicro)} exceeds the per-transaction cap $${fmtUsd(this.perTxCapMicro)}`);
        if (req.notionalMicro > remaining) deny("TOTAL_CAP", `notional $${fmtUsd(req.notionalMicro)} exceeds the remaining QA budget $${fmtUsd(remaining)} of $${fmtUsd(this.totalCapMicro)}`);
        if (st.txCount >= this.cfg.maxTxCount) deny("TX_COUNT_CAP", `QA transaction count cap ${this.cfg.maxTxCount} reached`);
        if (st.unknownIds.length) deny("UNRESOLVED_TX", "a previous QA transaction has an unknown outcome; the owner must reconcile it first");
        else if (st.pendingIds.length) deny("TX_IN_FLIGHT", "another QA transaction is still in flight");
        const auth = st.openAuths.find((a) => a.wallet === req.wallet && BigInt(a.maxMicro) >= req.notionalMicro!);
        if (!auth) deny("NO_OWNER_AUTHORIZATION", "no unused, unexpired owner authorization covers this transaction (owner runs `pnpm qa:ledger authorize`)");
      }
    }
    return { allowed: codes.length === 0, codes, reasons, notionalMicro: req.notionalMicro, remainingMicro: remaining, perTxCapMicro: this.perTxCapMicro };
  }

  /** Re-check and RESERVE the cap, consuming one owner step authorization. Synchronous: no await between check and append. */
  authorize(req: { wallet: string; messageHash: string; notionalMicro: bigint; simulatedOk: boolean }): QaAuthorization {
    const ev = this.evaluate(req);
    if (!ev.allowed) throw new QaDenied(ev);
    const st = this.state();
    const step = st.openAuths.filter((a) => a.wallet === req.wallet && BigInt(a.maxMicro) >= req.notionalMicro).sort((a, b) => a.expiresAt - b.expiresAt)[0]!;
    const id = randomUUID();
    const at = this.now();
    this.ledger.append({ type: "reserve", id, at, stepAuthId: step.id, stepId: step.stepId, wallet: req.wallet, micro: req.notionalMicro.toString(), messageHash: req.messageHash });
    const auth: QaAuthorization = Object.freeze({ id, wallet: req.wallet, messageHash: req.messageHash, stepId: step.stepId, notionalMicro: req.notionalMicro, expiresAt: Math.min(step.expiresAt, at + 120_000), gate: this });
    ISSUED.add(auth);
    return auth;
  }

  /** Called by the broadcaster immediately before the network send. Throws unless the authorization is genuine, unused and unexpired. */
  consume(auth: QaAuthorization): void {
    if (typeof auth !== "object" || auth === null || !ISSUED.has(auth) || auth.gate !== this) throw new Error("QA broadcast refused: not an authorization issued by this gate");
    if (CONSUMED.has(auth)) throw new Error("QA broadcast refused: authorization already used");
    if (this.now() > auth.expiresAt) throw new Error("QA broadcast refused: authorization expired");
    if (!this.cfg.enabled || this.isKilled()) throw new Error("QA broadcast refused: kill switch engaged or QA disabled");
    CONSUMED.add(auth);
  }

  record(e: LedgerEntry) { this.ledger.append(e); }

  status() {
    const st = this.state();
    return {
      enabled: this.cfg.enabled,
      killed: this.cfg.enabled ? this.isKilled() : true,
      totalCapUsd: fmtUsd(this.totalCapMicro),
      perTxCapUsd: fmtUsd(this.perTxCapMicro),
      committedUsd: fmtUsd(st.committedMicro),
      remainingUsd: fmtUsd(this.totalCapMicro > st.committedMicro ? this.totalCapMicro - st.committedMicro : 0n),
      txCount: st.txCount,
      maxTxCount: this.cfg.maxTxCount,
      inFlight: st.pendingIds.length,
      unresolved: st.unknownIds.length,
      openOwnerAuthorizations: st.openAuths.map((a) => ({ stepId: a.stepId, maxUsd: fmtUsd(BigInt(a.maxMicro)), expiresAt: a.expiresAt })),
    };
  }
}
