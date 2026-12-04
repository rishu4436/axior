"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { PriceMap } from "@/lib/types";
import { TRADABLE } from "@/lib/assets";

const IDS = [...new Set(TRADABLE.map((a) => a.coingeckoId).filter((x): x is string => !!x))].sort().join(",");

/** One shared price poll for every tradable asset (CoinGecko simple/price, server-cached 30s). */
export function useTradablePrices() {
  return useQuery({ queryKey: ["prices", IDS], queryFn: () => api<PriceMap>(`/api/v1/prices?ids=${IDS}`), refetchInterval: 30_000 });
}

/** Marks keyed by AXIOR asset id, as decimal strings (for the demo engine). */
export function marksFrom(prices: PriceMap | undefined): Record<string, string | undefined> {
  const m: Record<string, string | undefined> = {};
  if (!prices) return m;
  for (const a of TRADABLE) {
    const p = a.coingeckoId ? prices[a.coingeckoId]?.usd : null;
    if (p != null && Number.isFinite(p) && p > 0) m[a.id] = String(p);
  }
  return m;
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useHydrated() {
  const [h, setH] = useState(false);
  useEffect(() => setH(true), []);
  return h;
}
