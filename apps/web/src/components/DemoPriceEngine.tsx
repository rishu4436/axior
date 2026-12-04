"use client";
import { useEffect, useRef } from "react";
import { accrueLoan, accruePerpBorrow, onLoanPriceTick, onPriceTick } from "@axior/paper-trading";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useApp } from "@/store/app";
import { useTradablePrices } from "@/lib/hooks";
import { TRADABLE, DEMO_ASSUMPTIONS } from "@/lib/assets";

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
  const perps = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<{ markets: { asset: string; longBorrowRatePerHour: string; shortBorrowRatePerHour: string }[] }>("/api/v1/perps/markets"), enabled: hasOpen, refetchInterval: 300_000 });
  // Financing accrual: demo perps pay Jupiter Perps' live hourly borrow rate (verified per-hour unit); loans accrue at their snapshot APRs.
  useEffect(() => {
    if (!hasOpen) return;
    const run = () => {
      const { demo, updateDemo } = useApp.getState();
      if (!demo) return;
      const now = Date.now();
      const sol = perps.data?.data.markets.find((m) => m.asset === "SOL");
      try {
        updateDemo((acct) => {
          let a = acct;
          for (const p of a.perps) {
            if (p.status !== "OPEN" || p.assetId !== "sol" || !sol) continue;
            a = accruePerpBorrow(a, p.id, p.side === "LONG" ? sol.longBorrowRatePerHour : sol.shortBorrowRatePerHour, now, `Jupiter Perps SOL ${p.side === "LONG" ? "long" : "short"} borrow, live`);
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
    const data = prices.data?.data;
    if (!data) return;
    const { demo, updateDemo } = useApp.getState();
    if (!demo) return;
    const active = new Set([...demo.orders.filter((o) => o.status === "OPEN").map((o) => o.assetId), ...demo.perps.filter((p) => p.status === "OPEN").map((p) => p.assetId), ...(demo.loans ?? []).filter((l) => l.status === "OPEN").map((l) => l.collateralAssetId)]);
    for (const a of TRADABLE) {
      if (!active.has(a.id) || !a.coingeckoId) continue;
      const p = data[a.coingeckoId];
      if (!p?.usd || !p.lastUpdatedAt || last.current[a.id] === p.lastUpdatedAt) continue;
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
