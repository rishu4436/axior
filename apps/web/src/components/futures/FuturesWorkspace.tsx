"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { ago, changeClass, fmtPct, fmtUsd } from "@/lib/format";
import { useHydrated, useNow, useTradablePrices } from "@/lib/hooks";
import { useApp } from "@/store/app";
import { useAlerts } from "@/store/alerts";
import { BetaBadge, PerpsPositions, PerpsTicket } from "@/components/perps/PerpsTicket";
import { VenueRates } from "../trade/MarketDesk";
import { PriceChart } from "@/components/trade/PriceChart";
import { Badge } from "@/components/ui";
import { FUTURES_CONTRACTS, futuresContract, type PerpSnapshot } from "./contracts";
import { borrowRate, paperMarkets, paperPrices, paperTick } from "./paper";
import { DemoTicket } from "./DemoTicket";
import { DemoPositions } from "./DemoPositions";

const panel = "min-w-0 rounded-lg border border-line bg-surface";
const none: never[] = [];

function Metric({ name, value, tone = "text-fg" }: { name: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="mb-1 text-[11px] text-fg-3">{name}</dt>
      <dd className={`num text-[13px] font-medium ${tone}`}>{value}</dd>
    </div>
  );
}

export function FuturesWorkspace() {
  const contract = futuresContract(useSearchParams().get("market"));
  const hydrated = useHydrated();
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  const investigate = useAlerts((s) => s.investigate);
  useEffect(() => { if (hydrated) investigate(contract.id); }, [hydrated, contract.id, investigate]);
  const paper = mode === "demo";
  const account = useApp((s) => s.demo);
  const ensureDemo = useApp((s) => s.ensureDemo);
  useEffect(() => { if (hydrated && paper) ensureDemo(); }, [hydrated, paper, ensureDemo]);

  const now = useNow(5_000);
  const quotes = useTradablePrices();
  const venue = useQuery({
    queryKey: ["perps-markets"],
    queryFn: () => api<PerpSnapshot>("/api/v1/perps/markets"),
    refetchInterval: 60_000,
  });
  const snapshot = venue.data?.data;
  const markets = paperMarkets(venue.data, now);
  const market = markets.find((m) => m.asset === contract.symbol);
  const prices = paperPrices(quotes.data);
  const price = prices?.[contract.coingeckoId];
  const tick = paperTick(contract, price, now);
  const change = tick && price ? price.change24h : null;
  const busy = quotes.isFetching || venue.isFetching;
  const fills = useMemo(() => paper && account ? account.fills.filter((f) => f.instrument === "PERP") : none, [account?.fills, paper]);

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1800px] space-y-3" data-testid="futures-workspace">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h1 className="text-[19px] font-semibold tracking-tight text-fg">Perpetual futures</h1>
          {hydrated && (paper ? <Badge tone="brand">Demo</Badge> : <BetaBadge />)}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-fg-3">
          <Link href="/funding" className="inline-flex items-center gap-1 text-fg-2 hover:text-brand-fg">Compare costs <ArrowUpRight size={13} aria-hidden /></Link>
          <button className="rounded-md border border-line p-1.5 hover:bg-raised hover:text-fg disabled:opacity-50" aria-label="Refresh futures prices and borrow rates" disabled={busy} onClick={() => { void quotes.refetch(); void venue.refetch(); }}>
            <RefreshCw size={14} className={busy ? "animate-spin" : ""} aria-hidden />
          </button>
        </div>
      </header>

      {hydrated && !paper && account?.perps.some((p) => p.status === "OPEN" && p.assetId === contract.id) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-2 text-[12px] text-fg-2">
          You also have an open {contract.symbol} position in your demo account.
          <button onClick={() => setMode("demo")} className="font-medium text-brand-fg hover:underline">Review in Demo</button>
        </div>
      )}

      <section aria-label="Contract and market data" className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-3 py-2.5">
          <nav className="flex gap-1 text-[12px] font-semibold sm:gap-2" aria-label="Perpetual contracts">
            {FUTURES_CONTRACTS.map((c) => (
              <Link href={`/futures?market=${c.symbol}`} key={c.id} scroll={false} aria-current={c.id === contract.id ? "page" : undefined}
                className={`rounded-md border px-2.5 py-1.5 transition-colors sm:px-4 ${c.id === contract.id ? "border-brand/30 bg-brand-soft text-brand-fg" : "border-transparent text-fg-2 hover:bg-raised hover:text-fg"}`}>
                {c.symbol}<span className="text-[10px] font-medium opacity-80">-PERP</span>
              </Link>
            ))}
          </nav>
          <div className="flex gap-3 text-[11px] text-fg-3">
            <span>CoinGecko · {tick ? ago(tick.observedAt, now) : quotes.isLoading ? "Loading" : "Unavailable"}</span>
            <span>Jupiter · {market ? ago(snapshot?.fetchedAt, now) : venue.isLoading ? "Loading" : "Unavailable"}</span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
          <Metric name="Jupiter mark" value={fmtUsd(market?.markPrice ? Number(market.markPrice) : null)} />
          <Metric name="CoinGecko spot" value={fmtUsd(tick ? Number(tick.price) : null)} />
          <Metric name="Spot change · 24h" value={fmtPct(change)} tone={changeClass(change)} />
          <Metric name="Jupiter volume · 24h" value={fmtUsd(market?.volume24hUsd ? Number(market.volume24hUsd) : null, { compact: true })} />
          <Metric name="Long borrow / hour" value={fmtPct(borrowRate(market, "LONG")?.mul("100").toNumber(), 5, false)} />
          <Metric name="Short borrow / hour" value={fmtPct(borrowRate(market, "SHORT")?.mul("100").toNumber(), 5, false)} />
        </dl>
        {(!market && !venue.isLoading || market && !market.markPrice || market?.rateCheck === "MISMATCH" || !tick && !quotes.isLoading) && (
          <div className="space-y-1 border-t border-line px-4 py-2 text-[11px] text-warn" role="status">
            {!market && !venue.isLoading && <p>Jupiter market data unavailable. Borrow estimates are paused.</p>}
            {market && !market.markPrice && <p>Jupiter mark unavailable. Borrow rates come from on-chain custody data.</p>}
            {market?.rateCheck === "MISMATCH" && <p>Jupiter’s API rates differ from its custody accounts. The rates above use on-chain values.</p>}
            {!tick && !quotes.isLoading && <p>CoinGecko reference missing or stale. Demo fills need a price less than two minutes old.</p>}
          </div>
        )}
        <CrossVenue symbol={contract.symbol}/>
      </section>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_334px] xl:grid-cols-[minmax(0,1fr)_356px]">
        <section className={`${panel} flex h-[420px] flex-col overflow-hidden lg:h-auto lg:min-h-[520px] lg:self-stretch`} aria-label={`${contract.symbol} chart`}>
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 className="text-[14px] font-semibold">{contract.symbol}-PERP</h2>
            <span className="text-[11px] text-fg-3">CoinGecko spot candles</span>
          </div>
          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
              <PriceChart futures key={contract.id} assetId={contract.id} coinId={contract.coingeckoId} fills={fills} perps={paper && account ? account.perps : none} />
            </div>
          </div>
        </section>

        <aside className={`${panel} w-full`} aria-label="Futures order entry">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-[14px] font-semibold">{contract.symbol}-PERP order</h2>
            {hydrated && (paper ? <Badge tone="brand">Demo</Badge> : <Badge tone="warn">Live · Mainnet</Badge>)}
          </div>
          <div className="p-3.5">
            {!hydrated || paper && !account ? <p className="text-fg-3">Loading order ticket…</p>
              : paper && account ? <DemoTicket key={contract.id} account={account} contract={contract} price={price} market={market} now={now} />
              : <PerpsTicket key={contract.id} markets={markets} market={contract.symbol} compact />}
          </div>
        </aside>
      </div>

      {hydrated && (paper ? account && <DemoPositions account={account} prices={prices} markets={markets} now={now} />
        : <section className={`${panel} space-y-3 p-4`} aria-label="Live futures positions">
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">Jupiter Perps positions</h2><BetaBadge /></div>
            <PerpsPositions />
          </section>)}
    </div>
  );
}

function CrossVenue({symbol}:{symbol:string}){
  const [open,setOpen]=useState(false);
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="border-t border-line px-4 py-2 text-xs text-fg-2">
    <summary className="cursor-pointer">Open interest, funding and basis · CoinGecko</summary>
    {open && <VenueRates symbol={symbol}/>}
  </details>
}
