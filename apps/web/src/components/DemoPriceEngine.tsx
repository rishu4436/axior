"use client";
import { useEffect, useRef } from "react";
import { accrueLoan, accruePerpBorrow, onLoanPriceTick, onPriceTick } from "@axior/paper-trading";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useApp } from "@/store/app";
import { useTradablePrices, PRICE_ASSETS } from "@/lib/hooks";
import { DEMO_ASSUMPTIONS } from "@/lib/assets";
import type { PerpSnapshot } from "./futures/contracts";
import { borrowRate, freshPaperMark, paperMarkets, paperPrices } from "./futures/paper";

/**
 * Feeds CoinGecko price observations into the demo engine so resting limit
 * orders, TP/SL and simulated liquidations are evaluated. Each tick carries the
 * SOURCE timestamp (CoinGecko last_updated_at), so an order can only fill on a
 * price observed after it was placed. Mounted once in the app shell.
 */
export function DemoPriceEngine() {
  const prices = useTradablePrices();
  const last = useRef<Record<string, number>>({});
  const hasOpen = useApp((s) => !!s.demo && (s.demo.perps.some((p) => p.status === "OPEN") || (s.demo.loans ?? []).some((l) => l.status === "OPEN")));
  const hasPerp = useApp((s) => !!s.demo?.perps.some((p) => p.status === "OPEN"));
  const perps = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<PerpSnapshot>("/api/v1/perps/markets"), enabled: hasPerp, refetchInterval: 60_000 });
  // Financing accrual: demo perps pay Jupiter Perps' live hourly borrow rate (verified per-hour unit); loans accrue at their snapshot APRs.
  useEffect(() => {
    if (!hasOpen) return;
    const run = () => {
      const { demo, updateDemo } = useApp.getState();
      if (!demo) return;
      const now = Date.now();
      const markets = paperMarkets(perps.data, now);
      try {
        updateDemo((acct) => {
          let a = acct;
          for (const p of a.perps) {
            if (p.status !== "OPEN") continue;
            const market = markets.find((m) => m.asset.toLowerCase() === p.assetId);
            const rate = borrowRate(market, p.side);
            if (!market || !rate) continue;
            a = accruePerpBorrow(a, p.id, rate.toString(), now, `Jupiter Perps ${market.asset} ${p.side === "LONG" ? "long" : "short"} borrow, live`);
          }
          for (const l of a.loans ?? []) if (l.status === "OPEN") a = accrueLoan(a, l.id, now);
          return a;
        });
      } catch (e) {
        console.warn("demo accrual rejected", (e as Error).message);
      }
    };
    run();
    const t = setInterval(run, 60_000);
    return () => clearInterval(t);
  }, [hasOpen, perps.data]);
  useEffect(() => {
    const data = paperPrices(prices.data);
    if (!data) return;
    const { demo, updateDemo } = useApp.getState();
    if (!demo) return;
    const active = new Set([...demo.orders.filter((o) => o.status === "OPEN").map((o) => o.assetId), ...demo.perps.filter((p) => p.status === "OPEN").map((p) => p.assetId), ...(demo.loans ?? []).filter((l) => l.status === "OPEN").map((l) => l.collateralAssetId)]);
    for (const a of PRICE_ASSETS) {
      if (!active.has(a.id) || !a.coingeckoId) continue;
      const p = data[a.coingeckoId];
      if (!freshPaperMark(p, Date.now()) || (last.current[a.id] ?? 0) >= p.lastUpdatedAt) continue;
      last.current[a.id] = p.lastUpdatedAt;
      try {
        const t = { assetId: a.id, price: String(p.usd), observedAt: p.lastUpdatedAt!, source: "coingecko:simple/price" };
        updateDemo((acct) => onLoanPriceTick(onPriceTick(acct, t, DEMO_ASSUMPTIONS.perpFeeBps), t));
      } catch (e) {
        console.warn("demo tick rejected", a.id, (e as Error).message);
      }
    }
  }, [prices.data]);
  return null;
}
