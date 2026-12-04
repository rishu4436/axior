"use client";
import { useEffect, useRef } from "react";
import { onPriceTick } from "@axior/paper-trading";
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
  useEffect(() => {
    const data = prices.data?.data;
    if (!data) return;
    const { demo, updateDemo } = useApp.getState();
    if (!demo) return;
    const active = new Set([...demo.orders.filter((o) => o.status === "OPEN").map((o) => o.assetId), ...demo.perps.filter((p) => p.status === "OPEN").map((p) => p.assetId)]);
    for (const a of TRADABLE) {
      if (!active.has(a.id) || !a.coingeckoId) continue;
      const p = data[a.coingeckoId];
      if (!p?.usd || !p.lastUpdatedAt || last.current[a.id] === p.lastUpdatedAt) continue;
      last.current[a.id] = p.lastUpdatedAt;
      try {
        updateDemo((acct) => onPriceTick(acct, { assetId: a.id, price: String(p.usd), observedAt: p.lastUpdatedAt!, source: "coingecko:simple/price" }, DEMO_ASSUMPTIONS.perpFeeBps));
      } catch (e) {
        console.warn("demo tick rejected", a.id, (e as Error).message);
      }
    }
  }, [prices.data]);
  return null;
}
