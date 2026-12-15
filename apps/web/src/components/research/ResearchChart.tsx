"use client";
import { useMemo } from "react";
import { PriceChart } from "../trade/PriceChart";
import type { Feed } from "../trade/ChartCanvas";

interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

/** Use the research page's validated, closed candles. A snapshot never polls or reads a trade ticket. */
export function ResearchChart({
  candles,
  label,
  identity,
  interval,
  fetchedAt,
  provider,
  stale,
}: {
  fetchedAt?: number;
  provider?: string;
  stale?: boolean;
  candles: Bar[];
  label: string;
  identity: string;
  interval: "1d" | "4h" | "1h";
}) {
  const snapshot = useMemo<Feed>(
    () => ({
      label,
      snapshotAt: fetchedAt,
      provider,
      stale,
      coinId: identity,
      granularity: interval,
      source: "research",
      seconds: interval === "1d" ? 86400 : interval === "1h" ? 3600 : 14400,
      candles: candles.map((b) => ({
        time: Math.floor(b.t / 1000),
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        ...(interval === "4h" ? {} : { volume: b.v }),
      })),
    }),
    [identity, candles, interval, label, fetchedAt, provider, stale],
  );
  return (
    <div data-testid="research-chart" className="h-[430px]">
      <PriceChart coinId={identity} assetId={"research:" + identity} fills={[]} perps={[]} snapshot={snapshot} />
    </div>
  );
}
