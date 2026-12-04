import { Dec, applyBuy, applySell, perpPnl, estimateLiquidationPrice, isLiquidatable, positionEquity, fundingPayment, type PerpSide } from "@axior/financial-engine";

/**
 * AXIOR demo (paper) trading engine.
 *
 * Pure, deterministic state transitions over a JSON-serializable account.
 * All amounts are fixed-point decimal strings (USD/USDC quote currency).
 * Every balance mutation appends an auditable ledger entry. Invariants:
 *   - available cash never goes negative (InsufficientBalanceError instead)
 *   - a clientOrderId can fill at most once (duplicate fills rejected)
 *   - limit orders only fill on a price observed AFTER the order was placed
 *     and only when the observed price strictly crosses the limit
 *     (touching is not filling; no future-data leakage)
 */

export type LedgerType =
  | "INITIAL_BALANCE" | "RESET" | "TRADE_DEBIT" | "TRADE_CREDIT" | "FEE" | "ORDER_RESERVE" | "ORDER_RELEASE"
  | "MARGIN_LOCK" | "MARGIN_RELEASE" | "REALIZED_PNL" | "FUNDING" | "LIQUIDATION"
  | "BORROW_FEE" | "LOAN_BORROW" | "LOAN_REPAY" | "LOAN_INTEREST" | "COLLATERAL_LOCK" | "COLLATERAL_RELEASE" | "COLLATERAL_YIELD" | "LOAN_LIQUIDATION";

export interface LedgerEntry {
  seq: number;
  at: number;
  type: LedgerType;
  /** Signed change to available cash (USDC). */
  cashDelta: string;
  cashAfter: string;
  ref?: string;
  note?: string;
}

export interface SpotHolding { assetId: string; symbol: string; quantity: string; costBasis: string; reservedQty: string }

export interface DemoOrder {
  id: string;
  clientOrderId: string;
  kind: "SPOT_LIMIT";
  side: "BUY" | "SELL";
  assetId: string;
  symbol: string;
  quantity: string;
  limitPrice: string;
  feeBps: number;
  reservedCash: string;
  createdAt: number;
  status: "OPEN" | "FILLED" | "CANCELLED";
  filledAt?: number;
  fillPrice?: string;
}

export interface PerpPosition {
  id: string;
  clientOrderId: string;
  assetId: string;
  symbol: string;
  side: PerpSide;
  size: string;
  entryPrice: string;
  collateral: string;
  leverage: string;
  maintenanceMarginRate: string;
  takeProfit: string | null;
  stopLoss: string | null;
  /** Signed financing applied to margin (funding and, for Jupiter-style markets, hourly borrow fees as negatives). */
  fundingAccrued: string;
  /** Borrow fees accrued so far (positive USD), for display; already included in fundingAccrued. */
  borrowFeesAccrued?: string;
  /** Last time borrow fees were accrued (ms). */
  borrowAccruedAt?: number;
  feesPaid: string;
  openedAt: number;
  status: "OPEN" | "CLOSED" | "LIQUIDATED";
  closedAt?: number;
  exitPrice?: string;
  realizedPnl?: string;
}

export interface Fill {
  id: string;
  clientOrderId: string;
  at: number;
  instrument: "SPOT" | "PERP";
  side: "BUY" | "SELL" | "LONG" | "SHORT" | "CLOSE";
  assetId: string;
  symbol: string;
  quantity: string;
  referencePrice: string;
  fillPrice: string;
  fee: string;
  realizedPnl: string | null;
  priceSource: string;
  priceObservedAt: number;
}

export interface DemoAccount {
  version: 1;
  id: string;
  createdAt: number;
  initialBalance: string;
  cash: string;
  reservedCash: string;
  spot: Record<string, SpotHolding>;
  orders: DemoOrder[];
  perps: PerpPosition[];
  fills: Fill[];
  ledger: LedgerEntry[];
  processedClientOrderIds: string[];
  seq: number;
  /** Simulated lending positions (absent on accounts created before Milestone 2). */
  loans?: import("./lending").DemoLoan[];
}

export class InsufficientBalanceError extends Error {}
export class DuplicateOrderError extends Error {}
export class DemoValidationError extends Error {}

export interface PriceTick { assetId: string; price: string; observedAt: number; source: string }

const D = (s: string) => Dec.from(s);

function nextId(a: DemoAccount, prefix: string): [DemoAccount, string] {
  const seq = a.seq + 1;
  return [{ ...a, seq }, `${prefix}_${seq}`];
}

function addLedger(a: DemoAccount, at: number, type: LedgerType, cashDelta: Dec, ref?: string, note?: string): DemoAccount {
  const cashAfter = D(a.cash).add(cashDelta);
  if (cashAfter.isNegative()) throw new InsufficientBalanceError(`Insufficient demo balance: need ${cashDelta.neg().toString(2)} USDC, available ${D(a.cash).toString(2)}`);
  const entry: LedgerEntry = { seq: a.ledger.length + 1, at, type, cashDelta: cashDelta.toString(), cashAfter: cashAfter.toString(), ref, note };
  return { ...a, cash: cashAfter.toString(), ledger: [...a.ledger, entry] };
}

function markProcessed(a: DemoAccount, clientOrderId: string): DemoAccount {
  if (a.processedClientOrderIds.includes(clientOrderId)) throw new DuplicateOrderError(`Order ${clientOrderId} was already processed`);
  return { ...a, processedClientOrderIds: [...a.processedClientOrderIds, clientOrderId] };
}

export function createDemoAccount(id: string, initialBalance: string, now: number): DemoAccount {
  const bal = D(initialBalance);
  if (!bal.isPositive()) throw new DemoValidationError("Initial balance must be positive");
  const a: DemoAccount = { version: 1, id, createdAt: now, initialBalance: bal.toString(), cash: "0", reservedCash: "0", spot: {}, orders: [], perps: [], fills: [], ledger: [], processedClientOrderIds: [], seq: 0 };
  return addLedger(a, now, "INITIAL_BALANCE", bal, undefined, "Virtual demo USDC — not real funds");
}

export function resetDemoAccount(a: DemoAccount, balance: string, now: number): DemoAccount {
  const fresh = createDemoAccount(a.id, balance, now);
  const resetEntry: LedgerEntry = { seq: a.ledger.length + 1, at: now, type: "RESET", cashDelta: "0", cashAfter: a.cash, note: `Reset to ${D(balance).toString()} demo USDC (previous ledger archived in this entry's sequence)` };
  return { ...fresh, ledger: [...a.ledger, resetEntry, ...fresh.ledger.map((e, i) => ({ ...e, seq: a.ledger.length + 2 + i }))] };
}

/** Simulated execution price: reference adjusted by modeled slippage (bps) against the trader. */
export function simulatedFillPrice(side: "BUY" | "SELL", reference: Dec, slippageBps: number): Dec {
  const f = Dec.from(BigInt(slippageBps)).div("10000");
  return side === "BUY" ? reference.mul(Dec.ONE.add(f), "CEIL") : reference.mul(Dec.ONE.sub(f), "FLOOR");
}

export interface SpotMarketOrder {
  clientOrderId: string;
  side: "BUY" | "SELL";
  assetId: string;
  symbol: string;
  quantity: string;
  tick: PriceTick;
  feeBps: number;
  slippageBps: number;
}

export function spotMarketOrder(acct: DemoAccount, o: SpotMarketOrder, now: number): DemoAccount {
  const qty = D(o.quantity);
  if (!qty.isPositive()) throw new DemoValidationError("Quantity must be positive");
  if (o.tick.assetId !== o.assetId) throw new DemoValidationError("Price tick is for a different asset");
  const ref = D(o.tick.price);
  if (!ref.isPositive()) throw new DemoValidationError("No valid market price");
  let a = markProcessed(acct, o.clientOrderId);
  const px = simulatedFillPrice(o.side, ref, o.slippageBps);
  const gross = qty.mul(px);
  const fee = gross.mul(Dec.from(BigInt(o.feeBps)).div("10000"), "CEIL");
  const h: SpotHolding = a.spot[o.assetId] ?? { assetId: o.assetId, symbol: o.symbol, quantity: "0", costBasis: "0", reservedQty: "0" };
  let realized: Dec | null = null;
  let fillId: string;
  [a, fillId] = nextId(a, "fill");
  if (o.side === "BUY") {
    a = addLedger(a, now, "TRADE_DEBIT", gross.neg(), fillId, `Buy ${qty} ${o.symbol} @ ${px.toString(6)}`);
    a = addLedger(a, now, "FEE", fee.neg(), fillId);
    const lot = applyBuy({ quantity: D(h.quantity), costBasis: D(h.costBasis) }, qty, gross.add(fee));
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, quantity: lot.quantity.toString(), costBasis: lot.costBasis.toString() } } };
  } else {
    const free = D(h.quantity).sub(D(h.reservedQty));
    if (qty.gt(free)) throw new InsufficientBalanceError(`Insufficient ${o.symbol}: have ${free.toString()} available`);
    const net = gross.sub(fee);
    const r = applySell({ quantity: D(h.quantity), costBasis: D(h.costBasis) }, qty, net);
    realized = r.realizedPnl;
    a = addLedger(a, now, "TRADE_CREDIT", gross, fillId, `Sell ${qty} ${o.symbol} @ ${px.toString(6)}`);
    a = addLedger(a, now, "FEE", fee.neg(), fillId);
    a = { ...a, ledger: [...a.ledger, { seq: a.ledger.length + 1, at: now, type: "REALIZED_PNL", cashDelta: "0", cashAfter: a.cash, ref: fillId, note: `Realized ${realized.toString(2)} USDC (average cost)` }] };
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, quantity: r.lot.quantity.toString(), costBasis: r.lot.costBasis.toString() } } };
  }
  const fill: Fill = { id: fillId, clientOrderId: o.clientOrderId, at: now, instrument: "SPOT", side: o.side, assetId: o.assetId, symbol: o.symbol, quantity: qty.toString(), referencePrice: ref.toString(), fillPrice: px.toString(), fee: fee.toString(), realizedPnl: realized?.toString() ?? null, priceSource: o.tick.source, priceObservedAt: o.tick.observedAt };
  return { ...a, fills: [...a.fills, fill] };
}

export interface SpotLimitOrder { clientOrderId: string; side: "BUY" | "SELL"; assetId: string; symbol: string; quantity: string; limitPrice: string; feeBps: number }

export function placeSpotLimit(acct: DemoAccount, o: SpotLimitOrder, now: number): DemoAccount {
  const qty = D(o.quantity);
  const lim = D(o.limitPrice);
  if (!qty.isPositive() || !lim.isPositive()) throw new DemoValidationError("Quantity and limit price must be positive");
  let a = markProcessed(acct, o.clientOrderId);
  let id: string;
  [a, id] = nextId(a, "ord");
  let reserved = Dec.ZERO;
  if (o.side === "BUY") {
    const gross = qty.mul(lim);
    reserved = gross.add(gross.mul(Dec.from(BigInt(o.feeBps)).div("10000"), "CEIL"));
    a = addLedger(a, now, "ORDER_RESERVE", reserved.neg(), id, `Reserve for limit buy ${qty} ${o.symbol} @ ${lim}`);
    a = { ...a, reservedCash: D(a.reservedCash).add(reserved).toString() };
  } else {
    const h = a.spot[o.assetId];
    const free = h ? D(h.quantity).sub(D(h.reservedQty)) : Dec.ZERO;
    if (qty.gt(free)) throw new InsufficientBalanceError(`Insufficient ${o.symbol}: have ${free.toString()} available`);
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h!, reservedQty: D(h!.reservedQty).add(qty).toString() } } };
  }
  const order: DemoOrder = { id, clientOrderId: o.clientOrderId, kind: "SPOT_LIMIT", side: o.side, assetId: o.assetId, symbol: o.symbol, quantity: qty.toString(), limitPrice: lim.toString(), feeBps: o.feeBps, reservedCash: reserved.toString(), createdAt: now, status: "OPEN" };
  return { ...a, orders: [...a.orders, order] };
}

export function cancelOrder(acct: DemoAccount, orderId: string, now: number): DemoAccount {
  const o = acct.orders.find((x) => x.id === orderId);
  if (!o || o.status !== "OPEN") throw new DemoValidationError("Order is not open");
  let a = acct;
  if (o.side === "BUY") {
    a = addLedger(a, now, "ORDER_RELEASE", D(o.reservedCash), o.id, "Limit order cancelled");
    a = { ...a, reservedCash: D(a.reservedCash).sub(D(o.reservedCash)).toString() };
  } else {
    const h = a.spot[o.assetId]!;
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, reservedQty: D(h.reservedQty).sub(D(o.quantity)).toString() } } };
  }
  return { ...a, orders: a.orders.map((x) => (x.id === orderId ? { ...x, status: "CANCELLED" as const } : x)) };
}

function fillLimit(acct: DemoAccount, o: DemoOrder, tick: PriceTick): DemoAccount {
  let a = acct;
  const now = tick.observedAt;
  const qty = D(o.quantity);
  const px = D(o.limitPrice); // conservative: no price improvement
  const gross = qty.mul(px);
  const fee = gross.mul(Dec.from(BigInt(o.feeBps)).div("10000"), "CEIL");
  let fillId: string;
  [a, fillId] = nextId(a, "fill");
  const h: SpotHolding = a.spot[o.assetId] ?? { assetId: o.assetId, symbol: o.symbol, quantity: "0", costBasis: "0", reservedQty: "0" };
  let realized: Dec | null = null;
  if (o.side === "BUY") {
    a = addLedger(a, now, "ORDER_RELEASE", D(o.reservedCash), o.id);
    a = { ...a, reservedCash: D(a.reservedCash).sub(D(o.reservedCash)).toString() };
    a = addLedger(a, now, "TRADE_DEBIT", gross.neg(), fillId, `Limit buy filled ${qty} ${o.symbol} @ ${px}`);
    a = addLedger(a, now, "FEE", fee.neg(), fillId);
    const lot = applyBuy({ quantity: D(h.quantity), costBasis: D(h.costBasis) }, qty, gross.add(fee));
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, quantity: lot.quantity.toString(), costBasis: lot.costBasis.toString() } } };
  } else {
    const r = applySell({ quantity: D(h.quantity), costBasis: D(h.costBasis) }, qty, gross.sub(fee));
    realized = r.realizedPnl;
    a = addLedger(a, now, "TRADE_CREDIT", gross, fillId, `Limit sell filled ${qty} ${o.symbol} @ ${px}`);
    a = addLedger(a, now, "FEE", fee.neg(), fillId);
    a = { ...a, spot: { ...a.spot, [o.assetId]: { ...h, quantity: r.lot.quantity.toString(), costBasis: r.lot.costBasis.toString(), reservedQty: D(h.reservedQty).sub(qty).toString() } } };
  }
  const fill: Fill = { id: fillId, clientOrderId: o.clientOrderId, at: now, instrument: "SPOT", side: o.side, assetId: o.assetId, symbol: o.symbol, quantity: qty.toString(), referencePrice: tick.price, fillPrice: px.toString(), fee: fee.toString(), realizedPnl: realized?.toString() ?? null, priceSource: tick.source, priceObservedAt: tick.observedAt };
  return { ...a, fills: [...a.fills, fill], orders: a.orders.map((x) => (x.id === o.id ? { ...x, status: "FILLED" as const, filledAt: now, fillPrice: px.toString() } : x)) };
}

export interface PerpOpenOrder {
  clientOrderId: string;
  assetId: string;
  symbol: string;
  side: PerpSide;
  collateral: string;
  leverage: string;
  tick: PriceTick;
  feeBps: number;
  slippageBps: number;
  maintenanceMarginRate: string;
  maxLeverage: string;
  takeProfit?: string | null;
  stopLoss?: string | null;
}

export function openPerp(acct: DemoAccount, o: PerpOpenOrder, now: number): DemoAccount {
  const col = D(o.collateral);
  const lev = D(o.leverage);
  if (!col.isPositive()) throw new DemoValidationError("Collateral must be positive");
  if (lev.lt("1") || lev.gt(o.maxLeverage)) throw new DemoValidationError(`Leverage must be between 1x and ${o.maxLeverage}x`);
  const ref = D(o.tick.price);
  if (!ref.isPositive()) throw new DemoValidationError("No valid market price");
  const px = simulatedFillPrice(o.side === "LONG" ? "BUY" : "SELL", ref, o.slippageBps);
  const notional = col.mul(lev);
  const size = notional.div(px, "FLOOR");
  const fee = notional.mul(Dec.from(BigInt(o.feeBps)).div("10000"), "CEIL");
  if (o.takeProfit) {
    const tp = D(o.takeProfit);
    if (o.side === "LONG" ? tp.lte(px) : tp.gte(px)) throw new DemoValidationError("Take-profit must be beyond the entry price");
  }
  if (o.stopLoss) {
    const sl = D(o.stopLoss);
    if (o.side === "LONG" ? sl.gte(px) : sl.lte(px)) throw new DemoValidationError("Stop-loss must be on the losing side of entry");
  }
  let a = markProcessed(acct, o.clientOrderId);
  let id: string;
  [a, id] = nextId(a, "pos");
  a = addLedger(a, now, "MARGIN_LOCK", col.neg(), id, `${o.side} ${o.symbol} ${lev}x margin`);
  a = addLedger(a, now, "FEE", fee.neg(), id, "Open fee on notional");
  const pos: PerpPosition = { id, clientOrderId: o.clientOrderId, assetId: o.assetId, symbol: o.symbol, side: o.side, size: size.toString(), entryPrice: px.toString(), collateral: col.toString(), leverage: lev.toString(), maintenanceMarginRate: o.maintenanceMarginRate, takeProfit: o.takeProfit ?? null, stopLoss: o.stopLoss ?? null, fundingAccrued: "0", feesPaid: fee.toString(), openedAt: now, status: "OPEN" };
  let fillId: string;
  [a, fillId] = nextId(a, "fill");
  const fill: Fill = { id: fillId, clientOrderId: o.clientOrderId, at: now, instrument: "PERP", side: o.side, assetId: o.assetId, symbol: o.symbol, quantity: size.toString(), referencePrice: ref.toString(), fillPrice: px.toString(), fee: fee.toString(), realizedPnl: null, priceSource: o.tick.source, priceObservedAt: o.tick.observedAt };
  return { ...a, perps: [...a.perps, pos], fills: [...a.fills, fill] };
}

export function perpLiquidationPrice(p: PerpPosition): Dec | null {
  return estimateLiquidationPrice(p.side, D(p.size), D(p.entryPrice), D(p.collateral).add(D(p.fundingAccrued)), D(p.maintenanceMarginRate));
}

export function closePerp(acct: DemoAccount, positionId: string, tick: PriceTick, feeBps: number, slippageBps: number, reason: "MANUAL" | "TAKE_PROFIT" | "STOP_LOSS" = "MANUAL"): DemoAccount {
  const p = acct.perps.find((x) => x.id === positionId);
  if (!p || p.status !== "OPEN") throw new DemoValidationError("Position is not open");
  const now = tick.observedAt;
  const px = reason === "MANUAL" ? simulatedFillPrice(p.side === "LONG" ? "SELL" : "BUY", D(tick.price), slippageBps) : D(tick.price);
  const pnl = perpPnl(p.side, D(p.size), D(p.entryPrice), px);
  const fee = D(p.size).mul(px).mul(Dec.from(BigInt(feeBps)).div("10000"), "CEIL");
  const equity = D(p.collateral).add(pnl).add(D(p.fundingAccrued));
  // Isolated margin: losses cannot exceed posted collateral in the demo model.
  const returned = Dec.max(equity.sub(fee), Dec.ZERO);
  let a = acct;
  a = addLedger(a, now, "MARGIN_RELEASE", D(p.collateral), p.id, `Close ${p.side} ${p.symbol} (${reason})`);
  a = addLedger(a, now, "REALIZED_PNL", returned.sub(D(p.collateral)), p.id, `PnL ${pnl.toString(2)}, funding ${D(p.fundingAccrued).toString(2)}, close fee ${fee.toString(2)}`);
  const realized = returned.sub(D(p.collateral)).sub(D(p.feesPaid));
  let fillId: string;
  [a, fillId] = nextId(a, "fill");
  const fill: Fill = { id: fillId, clientOrderId: `${p.clientOrderId}:close`, at: now, instrument: "PERP", side: "CLOSE", assetId: p.assetId, symbol: p.symbol, quantity: p.size, referencePrice: tick.price, fillPrice: px.toString(), fee: fee.toString(), realizedPnl: realized.toString(), priceSource: tick.source, priceObservedAt: tick.observedAt };
  return {
    ...a,
    fills: [...a.fills, fill],
    perps: a.perps.map((x) => (x.id === p.id ? { ...x, status: "CLOSED" as const, closedAt: now, exitPrice: px.toString(), realizedPnl: realized.toString(), feesPaid: D(x.feesPaid).add(fee).toString() } : x)),
  };
}

/** Apply one funding period to an open position (positive rate: longs pay). */
export function applyFunding(acct: DemoAccount, positionId: string, periodicRate: string, markPrice: string, at: number): DemoAccount {
  const p = acct.perps.find((x) => x.id === positionId && x.status === "OPEN");
  if (!p) throw new DemoValidationError("Position is not open");
  const pay = fundingPayment(p.side, D(p.size).mul(D(markPrice)), D(periodicRate));
  const entry: LedgerEntry = { seq: acct.ledger.length + 1, at, type: "FUNDING", cashDelta: "0", cashAfter: acct.cash, ref: p.id, note: `Funding ${pay.toString(6)} USDC applied to position margin (rate ${periodicRate})` };
  return { ...acct, ledger: [...acct.ledger, entry], perps: acct.perps.map((x) => (x.id === p.id ? { ...x, fundingAccrued: D(x.fundingAccrued).add(pay).toString() } : x)) };
}

/**
 * Process a newly observed price: fills crossing limit orders placed before
 * the observation, triggers TP/SL, and liquidates under-margined positions.
 */
export function onPriceTick(acct: DemoAccount, tick: PriceTick, closeFeeBps: number): DemoAccount {
  let a = acct;
  const price = D(tick.price);
  for (const o of a.orders) {
    if (o.status !== "OPEN" || o.assetId !== tick.assetId) continue;
    if (tick.observedAt <= o.createdAt) continue; // no look-ahead / same-instant fills
    const lim = D(o.limitPrice);
    const crosses = o.side === "BUY" ? price.lt(lim) : price.gt(lim);
    if (crosses) a = fillLimit(a, o, tick);
  }
  for (const p of a.perps) {
    if (p.status !== "OPEN" || p.assetId !== tick.assetId || tick.observedAt <= p.openedAt) continue;
    const pnl = perpPnl(p.side, D(p.size), D(p.entryPrice), price);
    const eq = positionEquity(D(p.collateral), pnl, D(p.fundingAccrued).neg());
    if (isLiquidatable(eq, D(p.size), price, D(p.maintenanceMarginRate))) {
      a = liquidate(a, p, tick);
      continue;
    }
    if (p.takeProfit && (p.side === "LONG" ? price.gte(p.takeProfit) : price.lte(p.takeProfit))) {
      a = closePerp(a, p.id, tick, closeFeeBps, 0, "TAKE_PROFIT");
      continue;
    }
    if (p.stopLoss && (p.side === "LONG" ? price.lte(p.stopLoss) : price.gte(p.stopLoss))) {
      a = closePerp(a, p.id, tick, closeFeeBps, 0, "STOP_LOSS");
    }
  }
  return a;
}

function liquidate(acct: DemoAccount, p: PerpPosition, tick: PriceTick): DemoAccount {
  const entry: LedgerEntry = { seq: acct.ledger.length + 1, at: tick.observedAt, type: "LIQUIDATION", cashDelta: "0", cashAfter: acct.cash, ref: p.id, note: `Simulated liquidation of ${p.side} ${p.symbol} at ${tick.price}; collateral ${p.collateral} forfeited` };
  const realized = D(p.collateral).neg().sub(D(p.feesPaid));
  return {
    ...acct,
    ledger: [...acct.ledger, entry],
    perps: acct.perps.map((x) => (x.id === p.id ? { ...x, status: "LIQUIDATED" as const, closedAt: tick.observedAt, exitPrice: tick.price, realizedPnl: realized.toString() } : x)),
  };
}

export interface AccountValuation {
  cash: Dec;
  reservedCash: Dec;
  spotValue: Dec;
  spotUnpriced: string[];
  perpMargin: Dec;
  perpUnrealized: Dec;
  /** Open simulated loans: collateral marked to market, and debt including accrued interest. */
  loanCollateral: Dec;
  loanDebt: Dec;
  equity: Dec;
  realizedPnl: Dec;
  feesPaid: Dec;
}

/** Valuation with marks; assets without a mark are listed as unpriced (never valued at 0 silently). */
export function valueAccount(a: DemoAccount, marks: Record<string, string | undefined>): AccountValuation {
  let spotValue = Dec.ZERO;
  const unpriced: string[] = [];
  for (const h of Object.values(a.spot)) {
    if (D(h.quantity).isZero()) continue;
    const m = marks[h.assetId];
    if (!m) { unpriced.push(h.symbol); continue; }
    spotValue = spotValue.add(D(h.quantity).mul(D(m)));
  }
  let margin = Dec.ZERO;
  let upnl = Dec.ZERO;
  for (const p of a.perps) {
    if (p.status !== "OPEN") continue;
    margin = margin.add(D(p.collateral)).add(D(p.fundingAccrued));
    const m = marks[p.assetId];
    if (m) upnl = upnl.add(perpPnl(p.side, D(p.size), D(p.entryPrice), D(m)));
    else unpriced.push(`${p.symbol}-PERP`);
  }
  const realized = a.fills.reduce((s, f) => (f.realizedPnl ? s.add(D(f.realizedPnl)) : s), Dec.ZERO).add(
    a.perps.filter((p) => p.status === "LIQUIDATED").reduce((s, p) => s.add(D(p.realizedPnl ?? "0")), Dec.ZERO),
  );
  const fees = a.fills.reduce((s, f) => s.add(D(f.fee)), Dec.ZERO);
  const cash = D(a.cash);
  const reserved = D(a.reservedCash);
  let loanCollateral = Dec.ZERO;
  let loanDebt = Dec.ZERO;
  for (const l of a.loans ?? []) {
    if (l.status !== "OPEN") continue;
    loanDebt = loanDebt.add(D(l.debtUsd));
    const m = marks[l.collateralAssetId];
    if (m) loanCollateral = loanCollateral.add(D(l.collateralQty).mul(D(m)));
    else unpriced.push(`${l.collateralSymbol} collateral`);
  }
  return { cash, reservedCash: reserved, spotValue, spotUnpriced: unpriced, perpMargin: margin, perpUnrealized: upnl, loanCollateral, loanDebt, equity: cash.add(reserved).add(spotValue).add(margin).add(upnl).add(loanCollateral).sub(loanDebt), realizedPnl: realized, feesPaid: fees };
}

/** @internal shared with ./lending (same ledger rules). */
export const __internal = { addLedger, nextId, markProcessed };

/**
 * Accrue a Jupiter-Perps-style borrow fee: notional-at-entry × hourlyRate × elapsed hours, continuously
 * (Jupiter docs: borrow accrues continuously on the full position size; rate published per hour).
 * The fee reduces position margin (fundingAccrued) and is recorded as a BORROW_FEE ledger entry.
 */
export function accruePerpBorrow(acct: DemoAccount, positionId: string, hourlyRate: string, now: number, rateSource: string): DemoAccount {
  const p = acct.perps.find((x) => x.id === positionId && x.status === "OPEN");
  if (!p) throw new DemoValidationError("Position is not open");
  const from = p.borrowAccruedAt ?? p.openedAt;
  if (now <= from) return acct;
  const hours = Dec.from(BigInt(now - from)).div("3600000");
  const fee = D(p.size).mul(D(p.entryPrice)).mul(D(hourlyRate)).mul(hours);
  const entry: LedgerEntry = { seq: acct.ledger.length + 1, at: now, type: "BORROW_FEE", cashDelta: "0", cashAfter: acct.cash, ref: p.id, note: `Borrow ${fee.toString(6)} USDC over ${hours.toString(4)} h at ${D(hourlyRate).mul("100").toString(6)}%/h (${rateSource}); charged to position margin` };
  return {
    ...acct,
    ledger: [...acct.ledger, entry],
    perps: acct.perps.map((x) => (x.id === p.id ? { ...x, fundingAccrued: D(x.fundingAccrued).sub(fee).toString(), borrowFeesAccrued: D(x.borrowFeesAccrued ?? "0").add(fee).toString(), borrowAccruedAt: now } : x)),
  };
}
