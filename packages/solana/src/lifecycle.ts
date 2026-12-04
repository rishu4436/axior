/** Execution lifecycle (spec §23). */
export type ExecState =
  | "DRAFT" | "QUOTED" | "VALIDATED" | "AWAITING_SIGNATURE" | "SIGNED" | "SUBMITTED" | "CONFIRMING" | "CONFIRMED" | "SETTLED"
  | "REJECTED" | "EXPIRED" | "FAILED" | "UNKNOWN" | "PARTIALLY_FILLED" | "CANCELLED" | "RECONCILIATION_REQUIRED";

const T: Record<ExecState, ExecState[]> = {
  DRAFT: ["QUOTED", "CANCELLED"],
  QUOTED: ["VALIDATED", "EXPIRED", "REJECTED", "CANCELLED"],
  VALIDATED: ["AWAITING_SIGNATURE", "EXPIRED", "REJECTED", "CANCELLED"],
  AWAITING_SIGNATURE: ["SIGNED", "REJECTED", "EXPIRED", "CANCELLED"],
  SIGNED: ["SUBMITTED", "EXPIRED", "FAILED"],
  SUBMITTED: ["CONFIRMING", "FAILED", "UNKNOWN"],
  CONFIRMING: ["CONFIRMED", "FAILED", "UNKNOWN"],
  CONFIRMED: ["SETTLED", "PARTIALLY_FILLED", "RECONCILIATION_REQUIRED"],
  SETTLED: [],
  PARTIALLY_FILLED: ["SETTLED", "RECONCILIATION_REQUIRED"],
  // A timeout must resolve the ORIGINAL transaction's status; never auto-retry into a new order.
  UNKNOWN: ["CONFIRMED", "FAILED", "RECONCILIATION_REQUIRED"],
  RECONCILIATION_REQUIRED: ["SETTLED", "FAILED"],
  REJECTED: [],
  EXPIRED: [],
  FAILED: [],
  CANCELLED: [],
};

export function canTransition(from: ExecState, to: ExecState): boolean {
  return T[from].includes(to);
}

export interface ExecRecord {
  id: string;
  idempotencyKey: string;
  state: ExecState;
  history: { state: ExecState; at: number; note?: string }[];
}

export function transition(r: ExecRecord, to: ExecState, at: number, note?: string): ExecRecord {
  if (!canTransition(r.state, to)) throw new Error(`Illegal transition ${r.state} -> ${to}`);
  return { ...r, state: to, history: [...r.history, { state: to, at, note }] };
}

export function isTerminal(s: ExecState): boolean {
  return T[s].length === 0;
}
