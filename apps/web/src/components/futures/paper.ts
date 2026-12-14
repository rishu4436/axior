import { Dec, type PerpSide } from "@axior/financial-engine";
import { accruePerpBorrow, closePerp, openPerp, perpLiquidationPrice, type DemoAccount, type PriceTick } from "@axior/paper-trading";
import { DEMO_ASSUMPTIONS as rules } from "../../lib/assets";
import type { ApiOk } from "../../lib/api";
import type { PriceMap } from "../../lib/types";
import type { FuturesContract, PerpMarket, PerpSnapshot } from "./contracts";

export type Draft = { side: PerpSide; collateral: string; leverage: number; takeProfit: string; stopLoss: string };
type Mark = PriceMap[string] | undefined;
type BorrowMarket = Pick<PerpMarket, "asset" | "longBorrowRatePerHour" | "shortBorrowRatePerHour">;

export function paperPrices(prices: ApiOk<PriceMap> | undefined) {
  return prices?.meta?.cacheStatus?.includes("STALE") ? undefined : prices?.data;
}

export function paperMarkets(snapshot: ApiOk<PerpSnapshot> | undefined, now: number) {
  const data = snapshot?.data;
  if (!data || snapshot?.meta?.cacheStatus?.includes("STALE") || !Number.isSafeInteger(data.fetchedAt)) return [];
  const age = now - data.fetchedAt;
  return age >= 120_000 || age < -10_000 ? [] : data.markets;
}

export function freshPaperMark(price: Mark, now: number): price is PriceMap[string] & { usd: number; lastUpdatedAt: number } {
  if (!price?.usd || !Number.isFinite(price.usd) || price.usd <= 0 || !price.lastUpdatedAt || !Number.isSafeInteger(price.lastUpdatedAt)) return false;
  const age = now - price.lastUpdatedAt;
  return age < 120_000 && age >= -10_000;
}

/** The same observations drive the global paper engine. No substitutions from a different oracle. */
export function paperTick(contract: FuturesContract, price: Mark, now: number): PriceTick | null {
  if (!freshPaperMark(price, now)) return null;
  return { assetId: contract.id, price: Dec.fromNumberUnsafe(price.usd).toString(), observedAt: price.lastUpdatedAt, source: "coingecko:simple/price" };
}

/** A percentage of available USDC includes the opening fee on leveraged size. */
export function collateralFor(cash: string, leverage: number, pct: number) {
  const multiplier = Dec.ONE.add(Dec.from(String(leverage)).mul(String(rules.perpFeeBps)).div("10000"));
  return Dec.from(cash).mul(String(pct)).div("100").div(multiplier, "FLOOR").round(6, "FLOOR").toString();
}

function amount(value: string, field: string) {
  const normalized = value.trim().replace(/^\./, "0.").replace(/\.$/, "");
  if (!/^\d{1,16}(?:\.\d{1,8})?$/.test(normalized) || !Dec.from(normalized).isPositive()) {
    throw new Error(`Enter a positive ${field} with up to eight decimal places.`);
  }
  return normalized;
}

export function borrowRate(market: BorrowMarket | undefined, side: PerpSide) {
  const rate = side === "LONG" ? market?.longBorrowRatePerHour : market?.shortBorrowRatePerHour;
  return rate && /^\d+(?:\.\d+)?$/.test(rate) ? Dec.from(rate) : null;
}

/** openPerp is pure. Use the same execution path to preview costs and to commit the fill. */
export function paperEntry(account: DemoAccount, contract: FuturesContract, price: Mark, draft: Draft, now: number, clientOrderId: string) {
  const tick = paperTick(contract, price, now);
  if (!tick) throw new Error("Waiting for a CoinGecko reference less than two minutes old.");
  const collateral = amount(draft.collateral, "collateral amount");
  const takeProfit = draft.takeProfit ? amount(draft.takeProfit, "take-profit price") : null;
  const stopLoss = draft.stopLoss ? amount(draft.stopLoss, "stop-loss price") : null;
  const next = openPerp(account, {
    clientOrderId, assetId: contract.id, symbol: contract.symbol, tick,
    side: draft.side, collateral, leverage: String(draft.leverage), takeProfit, stopLoss,
    feeBps: rules.perpFeeBps, slippageBps: rules.perpSlippageBps,
    maxLeverage: rules.maxLeverage, maintenanceMarginRate: rules.maintenanceMarginRate,
  }, now);
  const position = next.perps[next.perps.length - 1]!;
  const liquidation = perpLiquidationPrice(position);
  if (stopLoss && liquidation && (draft.side === "LONG" ? liquidation.gte(stopLoss) : liquidation.lte(stopLoss))) {
    throw new Error("Place the stop loss between entry and estimated liquidation.");
  }
  if (stopLoss && (draft.side === "LONG" ? Dec.from(stopLoss).gte(tick.price) : Dec.from(stopLoss).lte(tick.price))) {
    throw new Error("That stop loss has already been reached at the current reference price.");
  }
  return { account: next, position, liquidation, exposure: Dec.from(collateral).mul(position.leverage) };
}

export function paperExit(account: DemoAccount, id: string, contract: FuturesContract, price: Mark, market: BorrowMarket | undefined, now: number) {
  const position = account.perps.find((p) => p.id === id && p.status === "OPEN" && p.assetId === contract.id);
  if (!position) throw new Error("This position is no longer open on this market.");
  const tick = paperTick(contract, price, now);
  if (!tick) throw new Error("Wait for a fresh CoinGecko reference before closing.");
  const rate = market?.asset === contract.symbol ? borrowRate(market, position.side) : null;
  // Settle the partial interval since the app's last borrow accrual if the venue is available.
  const priced = rate ? accruePerpBorrow(account, id, rate.toString(), now, `Jupiter Perps ${contract.symbol} borrow`) : account;
  return closePerp(priced, id, tick, rules.perpFeeBps, rules.perpSlippageBps, "MANUAL", now);
}
