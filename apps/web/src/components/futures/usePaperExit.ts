"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { ApiOk } from "@/lib/api";
import { TRADABLE_PRICES_KEY } from "@/lib/hooks";
import type { PriceMap } from "@/lib/types";
import { useApp } from "@/store/app";
import type { FuturesContract, PerpSnapshot } from "./contracts";
import { paperExit, paperMarkets, paperPrices } from "./paper";

/** Check both shared feeds again at click time, even if a tab was asleep or a quote just changed. */
export function usePaperExit() {
  const client = useQueryClient();
  return (positionId: string, contract: FuturesContract) => {
    const now = Date.now();
    const prices = paperPrices(client.getQueryData<ApiOk<PriceMap>>(TRADABLE_PRICES_KEY));
    const markets = paperMarkets(client.getQueryData<ApiOk<PerpSnapshot>>(["perps-markets"]), now);
    const market = markets.find((m) => m.asset === contract.symbol);
    const { mode, updateDemo } = useApp.getState();
    if (mode !== "demo") throw new Error("Switch to Demo to close a paper position.");
    updateDemo((account) => paperExit(account, positionId, contract, prices?.[contract.coingeckoId], market, now));
  };
}
