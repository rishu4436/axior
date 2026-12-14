import { Dec, applyBuy, simulatedFillPrice } from "@axior/financial-engine";
import { __internal, DemoValidationError, InsufficientBalanceError, spotMarketOrder, type DemoAccount, type LedgerEntry, type PriceTick } from "./engine";

const { addLedger, nextId, markProcessed } = __internal;
const D = (s: string) => Dec.from(s);

/**
 * Simulated lending / borrowing / leveraged spot for the demo account (Milestone 2 §8).
 *
 * Market parameters (max LTV, liquidation threshold, borrow APR, collateral supply APR) are a SNAPSHOT
 * of a live venue market taken when the loan is opened (e.g. Jupiter Lend vault #1), stored on the loan
 * with their source. Documented simulation assumptions (AXIOR, not venue behaviour):
 *  - interest and collateral yield accrue as SIMPLE interest on a 365-day year, continuously, at the
 *    snapshot rates (venues compound via exchange prices and rates move with utilization);
 *  - collateral yield accrues in kind (collateral quantity grows), like supplied tokens on Jupiter Lend;
 *  - liquidation when debt / (collateral × price) ≥ liquidation threshold: the whole position is closed
 *    at the observed price, debt plus a liquidation penalty (DEMO_LIQUIDATION_PENALTY of debt) is repaid
 *    from collateral and the remainder returns as cash;
 *  - no protocol-level borrow caps or liquidity limits are simulated.
 * Nothing here touches a network or a wallet.
 */
export const DEMO_LIQUIDATION_PENALTY = "0.01";

export interface LoanMarketSnapshot {
  source: string;
  maxLtv: string;
  liquidationThreshold: string;
  borrowApr: string;
  /** null when the venue reports no collateral yield. */
  supplyApr: string | null;
  snapshotAt: number;
}

export interface DemoLoan {
  id: string;
  clientOrderId: string;
  collateralAssetId: string;
  collateralSymbol: string;
  collateralQty: string;
  /** Cost basis carried with the collateral (returned to the spot lot on close). */
  collateralCostBasis: string;
  debtUsd: string;
  /** Unpaid principal, excluding accrued interest. Optional for persisted v1 accounts. */
  principalUsd?: string;
  principalSince?: number;
  interestAccrued: string;
  yieldAccruedQty: string;
  market: LoanMarketSnapshot;
  openedAt: number;
  accruedAt: number;
  status: "OPEN" | "CLOSED" | "LIQUIDATED";
  closedAt?: number;
}

function loanOf(a: DemoAccount, id: string): DemoLoan {
  const l = (a.loans ?? []).find((x) => x.id === id);
  if (!l || l.status !== "OPEN") throw new DemoValidationError("Loan is not open");
  return l;
}
function putLoan(a: DemoAccount, l: DemoLoan): DemoAccount {
  const loans = a.loans ?? [];
  return { ...a, loans: loans.some((x) => x.id === l.id) ? loans.map((x) => (x.id === l.id ? l : x)) : [...loans, l] };
}
function note(a: DemoAccount, at: number, type: LedgerEntry["type"], ref: string, text: string): DemoAccount {
  return { ...a, ledger: [...a.ledger, { seq: a.ledger.length + 1, at, type, cashDelta: "0", cashAfter: a.cash, ref, note: text }] };
}

export function loanLtv(l: Pick<DemoLoan, "debtUsd" | "collateralQty">, price: Dec): Dec | null {
  const v = D(l.collateralQty).mul(price);
  return v.isPositive() ? D(l.debtUsd).div(v) : null;
}
export function loanHealthFactor(l: DemoLoan, price: Dec): Dec | null {
  const d = D(l.debtUsd);
  if (d.isZero()) return null;
  return D(l.collateralQty).mul(price).mul(D(l.market.liquidationThreshold)).div(d);
}
export function loanLiquidationPrice(l: DemoLoan): Dec | null {
  const q = D(l.collateralQty);
  if (!q.isPositive() || D(l.debtUsd).isZero()) return null;
  return D(l.debtUsd).div(q.mul(D(l.market.liquidationThreshold)));
}

export interface OpenLoanOrder {
  clientOrderId: string;
  collateralAssetId: string;
  collateralSymbol: string;
  collateralQty: string;
  borrowUsd: string;
  tick: PriceTick;
  market: LoanMarketSnapshot;
}

/** Lock free spot collateral and borrow USDC against it (LTV ≤ max LTV at the observed price). */
export function openLoan(acct: DemoAccount, o: OpenLoanOrder, now: number): DemoAccount {
  const qty = D(o.collateralQty);
  const borrow = D(o.borrowUsd);
  if (!qty.isPositive() || borrow.isNegative()) throw new DemoValidationError("Collateral must be positive and borrow non-negative");
  if (o.tick.assetId !== o.collateralAssetId || !D(o.tick.price).isPositive()) throw new DemoValidationError("Need a valid price for the collateral asset");
  const h = acct.spot[o.collateralAssetId];
  const free = h ? D(h.quantity).sub(D(h.reservedQty)) : Dec.ZERO;
  if (!h || qty.gt(free)) throw new InsufficientBalanceError(`Insufficient ${o.collateralSymbol}: have ${free.toString()} available`);
  const ltv = borrow.div(qty.mul(D(o.tick.price)));
  if (ltv.gt(D(o.market.maxLtv))) throw new DemoValidationError(`LTV ${ltv.mul("100").toString(2)}% exceeds max ${D(o.market.maxLtv).mul("100").toString(2)}%`);
  let a = markProcessed(acct, o.clientOrderId);
  let id: string;
  [a, id] = nextId(a, "loan");
  const basisShare = D(h.costBasis).mul(qty).div(D(h.quantity));
  a = { ...a, spot: { ...a.spot, [h.assetId]: { ...h, quantity: D(h.quantity).sub(qty).toString(), costBasis: D(h.costBasis).sub(basisShare).toString() } } };
  a = note(a, now, "COLLATERAL_LOCK", id, `Lock ${qty.toString()} ${o.collateralSymbol} as collateral (${o.market.source})`);
  if (borrow.isPositive()) a = addLedger(a, now, "LOAN_BORROW", borrow, id, `Borrow ${borrow.toString(2)} USDC at ${D(o.market.borrowApr).mul("100").toString(2)}% APR, LTV ${ltv.mul("100").toString(2)}%`);
  return putLoan(a, { id, clientOrderId: o.clientOrderId, collateralAssetId: o.collateralAssetId, collateralSymbol: o.collateralSymbol, collateralQty: qty.toString(), collateralCostBasis: basisShare.toString(), debtUsd: borrow.toString(), interestAccrued: "0", yieldAccruedQty: "0", market: o.market, openedAt: now, accruedAt: now, status: "OPEN" });
}

// A v1 account without an explicit principal already tracks cumulative interest.
const principalOf = (l: DemoLoan) => l.principalUsd != null
  ? D(l.principalUsd)
  : Dec.max(Dec.ZERO, D(l.debtUsd).sub(l.interestAccrued));

/** Difference of cumulative simple accruals. Rounding the two endpoints, rather
 * than each update interval, makes the result independent of polling frequency. */
function accrualDelta(principal: Dec, apr: string, start: number, last: number, now: number) {
  const annual = principal.mul(apr);
  const through = (at: number) => annual.mul(Dec.from(BigInt(at - start))).div("31536000000");
  return through(now).sub(through(last));
}

export function accrueLoan(acct: DemoAccount, loanId: string, now: number): DemoAccount {
  const l = loanOf(acct, loanId);
  if (now <= l.accruedAt) return acct;
  const interest = accrualDelta(principalOf(l), l.market.borrowApr, l.principalSince ?? l.openedAt, l.accruedAt, now);
  const collateral = D(l.collateralQty).sub(l.yieldAccruedQty);
  const yieldQty = l.market.supplyApr ? accrualDelta(collateral, l.market.supplyApr, l.openedAt, l.accruedAt, now) : Dec.ZERO;
  let a = note(acct, now, "LOAN_INTEREST", l.id, `Interest ${interest.toString(6)} USDC added to debt`);
  if (yieldQty.isPositive()) a = note(a, now, "COLLATERAL_YIELD", l.id, `Collateral yield ${yieldQty.toString(9)} ${l.collateralSymbol}`);
  return putLoan(a, { ...l, debtUsd: D(l.debtUsd).add(interest).toString(), interestAccrued: D(l.interestAccrued).add(interest).toString(), collateralQty: D(l.collateralQty).add(yieldQty).toString(), yieldAccruedQty: D(l.yieldAccruedQty).add(yieldQty).toString(), accruedAt: now });
}

export function repayLoan(acct: DemoAccount, loanId: string, amountUsd: string, now: number): DemoAccount {
  let a = accrueLoan(acct, loanId, now);
  const l = loanOf(a, loanId);
  const amt = Dec.min(D(amountUsd), D(l.debtUsd));
  if (!amt.isPositive()) throw new DemoValidationError("Repay amount must be positive");
  a = addLedger(a, now, "LOAN_REPAY", amt.neg(), l.id, `Repay ${amt.toString(6)} USDC`);
  // Repay interest first. Only the remaining principal earns new interest.
  const debt = D(l.debtUsd).sub(amt);
  const principal = Dec.min(principalOf(l), debt);
  return putLoan(a, { ...l, debtUsd: debt.toString(), principalUsd: principal.toString(), principalSince: l.accruedAt });
}

/** Repay all debt from cash and return the collateral (with accrued yield) to the spot lot. */
export function closeLoan(acct: DemoAccount, loanId: string, now: number): DemoAccount {
  let a = accrueLoan(acct, loanId, now);
  let l = loanOf(a, loanId);
  if (D(l.debtUsd).isPositive()) {
    a = addLedger(a, now, "LOAN_REPAY", D(l.debtUsd).neg(), l.id, `Repay ${D(l.debtUsd).toString(6)} USDC (close)`);
    l = { ...l, debtUsd: "0", principalUsd: "0" };
  }
  const h = a.spot[l.collateralAssetId] ?? { assetId: l.collateralAssetId, symbol: l.collateralSymbol, quantity: "0", costBasis: "0", reservedQty: "0" };
  const lot = applyBuy({ quantity: D(h.quantity), costBasis: D(h.costBasis) }, D(l.collateralQty), D(l.collateralCostBasis));
  a = { ...a, spot: { ...a.spot, [h.assetId]: { ...h, quantity: lot.quantity.toString(), costBasis: lot.costBasis.toString() } } };
  a = note(a, now, "COLLATERAL_RELEASE", l.id, `Release ${l.collateralQty} ${l.collateralSymbol}`);
  return putLoan(a, { ...l, status: "CLOSED", closedAt: now });
}

export interface LeveragedBuyOrder {
  clientOrderId: string;
  assetId: string;
  symbol: string;
  /** Own cash committed (USD). */
  equityUsd: string;
  leverage: string;
  tick: PriceTick;
  feeBps: number;
  slippageBps: number;
  market: LoanMarketSnapshot;
}

/**
 * Leveraged spot in one step (the flash-loop a vault "multiply" performs): borrow USDC, buy
 * equity × leverage of the asset at the simulated fill, lock everything bought as collateral.
 * The swap fee is paid from the trader's cash.
 */
export function leveragedBuy(acct: DemoAccount, o: LeveragedBuyOrder, now: number): DemoAccount {
  const eq = D(o.equityUsd);
  const lev = D(o.leverage);
  if (!eq.isPositive() || lev.lt("1")) throw new DemoValidationError("Equity must be positive and leverage ≥ 1");
  const notional = eq.mul(lev);
  const debt = notional.sub(eq);
  const mark = D(o.tick.price);
  if (o.tick.assetId !== o.assetId || !mark.isPositive()) throw new DemoValidationError("Need a valid price for the collateral asset");
  const px = simulatedFillPrice("BUY", mark, o.slippageBps);
  const qty = notional.div(px, "FLOOR").round(9, "FLOOR");
  const collateralValue = qty.mul(mark, "FLOOR");
  if (!collateralValue.isPositive()) throw new DemoValidationError("Trade too small for the collateral precision");
  if (debt.gt(collateralValue.mul(o.market.maxLtv, "FLOOR"))) throw new DemoValidationError(`Leverage ${lev.toString()}× exceeds the market max LTV of ${D(o.market.maxLtv).mul("100").toString(2)}% after slippage`);
  let a = markProcessed(acct, o.clientOrderId);
  let id: string;
  [a, id] = nextId(a, "loan");
  if (debt.isPositive()) a = addLedger(a, now, "LOAN_BORROW", debt, id, `Borrow ${debt.toString(2)} USDC for ${lev.toString()}× ${o.symbol}`);
  const before = a.spot[o.assetId];
  const qtyBefore = before ? D(before.quantity) : Dec.ZERO;
  const basisBefore = before ? D(before.costBasis) : Dec.ZERO;
  a = spotMarketOrder(a, { clientOrderId: `${o.clientOrderId}:buy`, side: "BUY", assetId: o.assetId, symbol: o.symbol, quantity: qty.toString(), tick: o.tick, feeBps: o.feeBps, slippageBps: o.slippageBps }, now);
  const h = a.spot[o.assetId]!;
  const basis = D(h.costBasis).sub(basisBefore);
  a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, quantity: qtyBefore.toString(), costBasis: basisBefore.toString() } } };
  a = note(a, now, "COLLATERAL_LOCK", id, `Lock ${qty.toString()} ${o.symbol} as collateral (${o.market.source})`);
  return putLoan(a, { id, clientOrderId: o.clientOrderId, collateralAssetId: o.assetId, collateralSymbol: o.symbol, collateralQty: qty.toString(), collateralCostBasis: basis.toString(), debtUsd: debt.toString(), interestAccrued: "0", yieldAccruedQty: "0", market: o.market, openedAt: now, accruedAt: now, status: "OPEN" });
}

/** Evaluate loans against a new price observation; liquidate at/over the threshold (no look-ahead: tick must postdate the loan). */
export function onLoanPriceTick(acct: DemoAccount, tick: PriceTick): DemoAccount {
  let a = acct;
  const price = D(tick.price);
  for (const l0 of acct.loans ?? []) {
    if (l0.status !== "OPEN" || l0.collateralAssetId !== tick.assetId || tick.observedAt <= l0.openedAt) continue;
    a = accrueLoan(a, l0.id, tick.observedAt);
    const l = loanOf(a, l0.id);
    const ltv = loanLtv(l, price);
    if (ltv === null || ltv.lt(D(l.market.liquidationThreshold))) continue;
    const value = D(l.collateralQty).mul(price);
    const owed = D(l.debtUsd).mul(Dec.ONE.add(D(DEMO_LIQUIDATION_PENALTY)));
    const back = Dec.max(value.sub(owed), Dec.ZERO);
    a = { ...a, ledger: [...a.ledger, { seq: a.ledger.length + 1, at: tick.observedAt, type: "LOAN_LIQUIDATION", cashDelta: "0", cashAfter: a.cash, ref: l.id, note: `Simulated liquidation at ${tick.price}: LTV ${ltv.mul("100").toString(2)}% ≥ ${D(l.market.liquidationThreshold).mul("100").toString(2)}%; collateral ${value.toString(2)} repays debt ${l.debtUsd} + ${D(DEMO_LIQUIDATION_PENALTY).mul("100").toString()}% penalty` }] };
    if (back.isPositive()) a = addLedger(a, tick.observedAt, "COLLATERAL_RELEASE", back, l.id, `Remaining collateral value returned: ${back.toString(2)} USDC`);
    a = putLoan(a, { ...l, status: "LIQUIDATED", closedAt: tick.observedAt });
  }
  return a;
}

/** Equity contribution of open loans: collateral value − debt (unpriced collateral listed). */
export function valueLoans(a: DemoAccount, marks: Record<string, string | undefined>): { collateralUsd: Dec; debtUsd: Dec; net: Dec; unpriced: string[] } {
  let c = Dec.ZERO;
  let d = Dec.ZERO;
  const unpriced: string[] = [];
  for (const l of a.loans ?? []) {
    if (l.status !== "OPEN") continue;
    d = d.add(D(l.debtUsd));
    const m = marks[l.collateralAssetId];
    if (m) c = c.add(D(l.collateralQty).mul(D(m)));
    else unpriced.push(`${l.collateralSymbol} collateral`);
  }
  return { collateralUsd: c, debtUsd: d, net: c.sub(d), unpriced };
}
