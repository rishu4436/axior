import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import { createDemoAccount, onPriceTick } from "@axior/paper-trading";
import { FUTURES_CONTRACTS, futuresContract } from "./contracts";
import { borrowRate, collateralFor, paperEntry, paperExit, paperTick, type Draft } from "./paper";

const now = 1_800_000_000_000;
const account = createDemoAccount("test", "1000", now - 60_000);
const quote = { usd: 100, lastUpdatedAt: now - 15_000, change24h: 0 };
const order: Draft = { side: "LONG", leverage: 5, collateral: "100", takeProfit: "120", stopLoss: "90" };
const rates = { asset: "BTC", longBorrowRatePerHour: "0.0001", shortBorrowRatePerHour: "0.0002" } as const;
const btc = futuresContract("btc");

describe("Futures paper ticket", () => {
  it("maps URLs to the correct CoinGecko ids and defaults unknown markets to SOL", () => {
    expect(btc.coingeckoId).toBe("bitcoin");
    expect(futuresContract("ETH").coingeckoId).toBe("ethereum");
    expect(futuresContract("not-a-contract").coingeckoId).toBe("solana");
    expect(futuresContract(null).symbol).toBe("SOL");
  });

  it.each(FUTURES_CONTRACTS)("opens $symbol on a fresh tick without mutating the preview account", (contract) => {
    const result = paperEntry(account, contract, quote, order, now, "test");
    expect(account.perps).toHaveLength(0);
    expect(result.position).toMatchObject({ side: "LONG", symbol: contract.symbol, assetId: contract.id, entryPrice: "100.05", feesPaid: "0.3" });
    expect(result.exposure.toString()).toBe("500");
    expect(result.account.cash).toBe("899.7");
    expect(result.account.fills[0]).toMatchObject({ priceObservedAt: quote.lastUpdatedAt, priceSource: "coingecko:simple/price" });
    expect(result.liquidation?.lt("90")).toBe(true);
    const after = onPriceTick(result.account, { assetId: contract.id, price: "121", source: "test", observedAt: now + 10_000 }, 6);
    expect(after.perps[0]).toMatchObject({ status: "CLOSED", exitPrice: "121" });
  });

  it("reserves enough USDC for the fee at maximum collateral and leverage", () => {
    const collateral = collateralFor(account.cash, 20, 100);
    const { account: next } = paperEntry(account, btc, quote, { ...order, leverage: 20, collateral, stopLoss: "" }, now, "max");
    expect(Dec.from(next.cash).gte("0")).toBe(true);
    expect(Dec.from(next.cash).lt("0.000002")).toBe(true);
  });

  it("closes only the intended market and charges the short rate for the remaining borrow interval", () => {
    const { account: opened, position } = paperEntry(account, btc, quote, { ...order, side: "SHORT", stopLoss: "105", takeProfit: "90" }, now, "short");
    expect(() => paperExit(opened, position.id, futuresContract("SOL"), quote, rates, now)).toThrow(/no longer open/);
    const at = now + 1_800_000;
    const closeQuote = { ...quote, usd: 98, lastUpdatedAt: at - 20_000 };
    const closed = paperExit(opened, position.id, btc, closeQuote, rates, at);
    expect(closed.perps[0]).toMatchObject({ status: "CLOSED", closedAt: at });
    expect(closed.fills.at(-1)).toMatchObject({ at, priceObservedAt: closeQuote.lastUpdatedAt });
    expect(Number(closed.perps[0]?.borrowFeesAccrued)).toBeCloseTo(0.05, 8);
    expect(Number(closed.cash)).toBeCloseTo(1000 + Number(closed.perps[0]?.realizedPnl), 8);
    expect(() => paperExit(closed, position.id, btc, closeQuote, rates, at)).toThrow(/no longer open/);
  });

  it("allows a paper close if rates are unavailable and keeps the observation time separate", () => {
    const { account: opened, position } = paperEntry(account, btc, quote, order, now, "entry");
    expect(borrowRate(undefined, "LONG")).toBeNull();
    const closed = paperExit(opened, position.id, btc, quote, undefined, now + 1);
    expect(closed.perps[0]?.closedAt).toBe(now + 1);
    expect(closed.fills.at(-1)?.priceObservedAt).toBeLessThan(position.openedAt);
  });

  it("rejects stale marks, missing or invalid quotes and future timestamps on entry and exit", () => {
    const { account: opened, position } = paperEntry(account, btc, quote, order, now, "entry");
    for (const bad of [undefined, { ...quote, usd: -100 }, { ...quote, usd: NaN }, { ...quote, lastUpdatedAt: null }, { ...quote, lastUpdatedAt: now + 30_000 }, { ...quote, lastUpdatedAt: now - 120_000 }]) {
      expect(paperTick(btc, bad, now)).toBeNull();
      expect(() => paperEntry(account, btc, bad, order, now, "bad")).toThrow(/CoinGecko/);
      expect(() => paperExit(opened, position.id, btc, bad, rates, now)).toThrow(/CoinGecko/);
    }
  });

  it("rejects malformed or unreachable exits before committing a position", () => {
    for (const invalid of [{ takeProfit: "-10" }, { takeProfit: "80" }, { stopLoss: "70" }, { stopLoss: "100.02" }, { leverage: 21 }, { collateral: "3000" }, { collateral: "1e3" }]) {
      expect(() => paperEntry(account, btc, quote, { ...order, ...invalid }, now, "invalid")).toThrow();
    }
    expect(account.perps).toHaveLength(0);
  });
});
