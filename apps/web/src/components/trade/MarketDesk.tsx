"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AssetRecord } from "@axior/asset-registry";
import { api } from "@/lib/api";
import { isRwa } from "@/lib/assets";
import { fmtPct, fmtUsd, shortAddr, ago } from "@/lib/format";
import type { benchmark, flowForMint } from "@/lib/market-flow";
import type { FundingRow } from "@/lib/types";
import { SourceTag, ErrorNote } from "../ui";
import { useRwaIntel, RwaInstrumentIntel } from "../RwaIntel";
import { FindingCard } from "../intel/FindingCard";
import type { Finding } from "../intel/types";
import { useBabyGecko, type BgUiTab } from "@/store/babygecko";

export function openBrief(assetId: string, tab: BgUiTab) {
  useBabyGecko.getState().set({ assetId, mode: "deep", tab });
}

export function TradeTape({ asset }: { asset: AssetRecord }) {
  const [large, setLarge] = useState(false);
  const q = useQuery({
    queryKey: ["trade-tape", asset.mint],
    queryFn: ({ signal }) =>
      api<ReturnType<typeof flowForMint> & { pool?: string; dex?: string }>("/api/v1/markets/activity?asset=" + asset.id, { signal }),
    staleTime: 25_000,
    refetchInterval: (query) => (query.state.data?.meta.plan === "keyless" ? 60_000 : 30_000),
    retry: false,
  });
  const d = q.data?.data;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!d?.trades.length)
    return (
      <p className="p-4 text-xs text-fg-3">{q.isLoading ? "Loading CoinGecko swaps…" : "No usable recent swaps for this mint."}</p>
    );
  const total = d.buyUsd + d.sellUsd;
  return (
    <div className="text-[11px]">
      <div className="sticky top-0 bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-pos">
            {d.buyers} buyers · {fmtUsd(d.buyUsd, { compact: true })}
          </span>
          <span className="text-neg">
            {d.sellers} sellers · {fmtUsd(d.sellUsd, { compact: true })}
          </span>
          <span className="text-fg-3">
            {d.trades.length} swaps · latest {ago(d.trades[0]!.time)}
          </span>
          <span title="Net buy minus sell turnover for this sample only">Net {fmtUsd(d.buyUsd - d.sellUsd, { compact: true })}</span>
          <button
            disabled={!d.threshold}
            className="rounded bg-raised px-2 py-1 aria-pressed:text-brand-fg disabled:opacity-50"
            aria-pressed={large}
            onClick={() => setLarge(!large)}
          >
            Top 5% by size
          </button>
          {d.pool && <span>{d.pool} only</span>}
          <SourceTag
            className="ml-auto"
            source={d.pool ? "GeckoTerminal" : "CoinGecko"}
            fetchedAt={q.data?.meta.fetchedAt}
            cacheStatus={q.data?.meta.cacheStatus}
          />
        </div>
        <div className="my-1.5 h-0.5 bg-neg">
          <div className="h-full bg-pos" style={{ width: (d.buyUsd / total) * 100 + "%" }} />
        </div>
        <p className="text-fg-3">
          Last {d.trades.length} observed swaps · {ago(d.trades.at(-1)!.time)} to {ago(d.trades[0]!.time)} · flagged anomalies excluded
          · known wallets only for counts
        </p>
      </div>
      <table className="w-full whitespace-nowrap text-right num">
        <thead className="text-fg-3">
          <tr>
            {["Time", "Side", "Price", "Value", "Wallet", "DEX"].map((l) => (
              <th key={l} className="px-3 py-1 font-normal">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.trades
            .filter((t) => !large || !d.threshold || t.usd >= d.threshold)
            .map((t, i) => (
              <tr key={t.tx + i} className="border-t border-line/60 hover:bg-hover">
                <td className="px-3 py-1">
                  <a
                    className="hover:underline"
                    href={"https://solscan.io/tx/" + encodeURIComponent(t.tx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {new Date(t.time).toLocaleTimeString()}
                  </a>
                </td>
                <td className={t.buy ? "text-pos" : "text-neg"}>{t.buy ? "Buy" : "Sell"}</td>
                <td className="px-3">{fmtUsd(t.price)}</td>
                <td className="px-3">{fmtUsd(t.usd)}</td>
                <td className="px-3 text-fg-3">{t.wallet ? shortAddr(t.wallet) : "—"}</td>
                <td className="px-3">{t.dex ?? d.dex ?? "—"}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

function Underlying({ asset }: { asset: AssetRecord }) {
  const q = useRwaIntel();
  if (q.error) return <ErrorNote error={q.error} />;
  return <RwaInstrumentIntel intel={q.data?.data.assets.find((x) => x.assetId === asset.id)} loading={q.isLoading} />;
}
function Compare({ asset }: { asset: AssetRecord }) {
  const q = useQuery({
    queryKey: ["benchmark", asset.id],
    queryFn: () => api<(ReturnType<typeof benchmark> & { id: string })[]>("/api/v1/markets/activity?view=compare&asset=" + asset.id),
    staleTime: 300_000,
    retry: false,
  });
  return q.error ? (
    <ErrorNote error={q.error} />
  ) : (
    <div className="space-y-2">
      {q.isLoading && "Matching hourly observations…"}
      {q.data?.data.map((b) => (
        <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2">
          <span className="capitalize">
            {asset.symbol} vs {b.id}
          </span>
          <span>24h difference {b.spread == null ? "—" : b.spread.toFixed(2) + " pp"}</span>
          <span>7d correlation {b.correlation?.toFixed(2) ?? "—"}</span>
          <span className="text-fg-3">
            {b.samples} paired returns · {b.asOf ? ago(b.asOf) : "—"}
          </span>
        </div>
      ))}
      <p className="text-fg-3">
        Asset return minus benchmark in percentage points. Pearson correlation uses matched hourly returns with at least 24
        observations.
      </p>
      {q.data && <SourceTag source="CoinGecko" fetchedAt={q.data.meta.fetchedAt} cacheStatus={q.data.meta.cacheStatus} />}
    </div>
  );
}

export function VenueRates({ symbol }: { symbol: string }) {
  const q = useQuery({
    queryKey: ["funding-compare", symbol],
    queryFn: () => api<FundingRow[]>("/api/v1/funding?underlying=" + encodeURIComponent(symbol)),
    staleTime: 120_000,
    retry: false,
  });
  const rows = (q.data?.data ?? [])
    .filter((r) => r.underlying === symbol)
    .sort((a, b) => (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0))
    .slice(0, 8);
  return (
    <div className="overflow-x-auto text-[11px]">
      {q.error ? (
        <ErrorNote error={q.error} />
      ) : !rows.length ? (
        <p>{q.isLoading ? "Loading venues…" : "No matching perpetuals reported."}</p>
      ) : (
        <>
          <table className="w-full whitespace-nowrap text-right num">
            <thead>
              <tr>
                {["Venue", "Contract", "Open interest", "Funding / period", "Basis"].map((x) => (
                  <th key={x} className="px-2 py-1 font-normal text-fg-3">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-2 py-1">{r.venue}</td>
                  <td>{r.symbol}</td>
                  <td>{fmtUsd(r.openInterestUsd, { compact: true })}</td>
                  <td>
                    {r.periodicRate == null ? "—" : fmtPct(r.periodicRate * 100, 4)}
                    {r.intervalHours ? " / " + r.intervalHours + "h" : ""}
                  </td>
                  <td>{fmtPct(r.basisPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-fg-3">
            CoinGecko derivatives · funding intervals can differ across venues. Jupiter charges hourly borrow.
          </p>
          <SourceTag source="CoinGecko" fetchedAt={q.data?.meta.fetchedAt} cacheStatus={q.data?.meta.cacheStatus} />
        </>
      )}
    </div>
  );
}

export function MarketDesk({ asset }: { asset: AssetRecord }) {
  const rwa = isRwa(asset);
  const [tab, setTab] = useState(rwa ? "underlying" : "onchain");
  const sections = {
    ...(rwa ? { underlying: "Underlying" } : {}),
    onchain: "Liquidity",
    holders: "Holders",
    risk: "Risk",
    compare: "Compare",
    ...(!rwa ? { perps: "Perps" } : {}),
    overview: "Overview",
    news: "News",
  };
  const q = useQuery({
    queryKey: ["intel-asset", asset.id, tab],
    queryFn: () => api<{ findings: Finding[] }>("/api/v1/intelligence/asset/" + asset.id + "?tab=" + tab),
    enabled: !["compare", "perps", "underlying"].includes(tab),
    staleTime: 60_000,
    retry: false,
  });
  return (
    <div className="text-xs">
      <div className="sticky top-0 z-[1] flex gap-1 overflow-x-auto bg-surface px-2 py-1.5">
        {Object.entries(sections).map(([k, l]) => (
          <button
            key={k}
            aria-pressed={tab === k}
            className="rounded px-2 py-1 text-[11px] text-fg-3 hover:bg-hover aria-pressed:bg-brand-soft aria-pressed:text-brand-fg"
            onClick={() => setTab(k)}
          >
            {l}
          </button>
        ))}
        <button className="ml-auto whitespace-nowrap px-2 text-brand-fg" onClick={() => openBrief(asset.id, "events")}>
          Events ↗
        </button>
      </div>
      <div className="space-y-2 px-3 pb-4">
        {tab === "underlying" ? (
          <Underlying asset={asset} />
        ) : tab === "compare" ? (
          <Compare asset={asset} />
        ) : tab === "perps" ? (
          <VenueRates symbol={asset.symbol} />
        ) : q.error ? (
          <ErrorNote error={q.error} />
        ) : q.isLoading ? (
          "Loading CoinGecko research…"
        ) : q.data?.data.findings.length ? (
          q.data.data.findings.map((f) => <FindingCard key={f.id} f={f} />)
        ) : (
          "No observations available."
        )}
      </div>
    </div>
  );
}
