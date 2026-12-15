"use client";
import { tradable as spotMarket } from "@/lib/assets";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { Star, ArrowUpDown, ArrowUpRight, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import type { FundingRow, LongTailRow, MarketRow, RwaRow } from "@/lib/types";
import { changeClass, fmtCompact, fmtPct, fmtUsd, shortAddr } from "@/lib/format";
import { useApp } from "@/store/app";
import { Badge, ErrorNote, Panel, SourceTag, Sparkline, EmptyState } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";

const TABS = [
  { id: "crypto", label: "Crypto" },
  { id: "solana", label: "Solana ecosystem" },
  { id: "perps", label: "Perpetuals" },
  { id: "equities", label: "Tokenized equities" },
  { id: "etfs", label: "ETFs" },
  { id: "commodities", label: "Commodities" },
  { id: "longtail", label: "Long-tail" },
  { id: "watchlist", label: "Watchlist" },
] as const;
type Tab = (typeof TABS)[number]["id"];

interface Col<T> { key: string; label: string; align?: "right"; sort?: (r: T) => number | string | null; render: (r: T) => ReactNode; hideSm?: boolean }

function DataTable<T>({ rows, cols, rowKey, onRow, initialSort, filter }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; onRow?: (r: T) => void; initialSort?: string; filter: string; }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(initialSort ? { key: initialSort, dir: -1 } : null);
  const sorted = useMemo(() => {
    const f = filter.toLowerCase();
    let r = f ? rows.filter((x) => JSON.stringify(x).toLowerCase().includes(f)) : rows;
    if (sort) {
      const c = cols.find((c) => c.key === sort.key);
      if (c?.sort) r = [...r].sort((a, b) => {
        const va = c.sort!(a), vb = c.sort!(b);
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va > vb ? 1 : va < vb ? -1 : 0) * sort.dir;
      });
    }
    return r;
  }, [rows, sort, filter, cols]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-[12px]">
        <thead className="sticky top-0 z-10 bg-surface text-fg-3">
          <tr className="border-b border-line">
            {cols.map((c) => (
              <th key={c.key} scope="col" className={`px-3 py-2 font-medium ${c.align === "right" ? "text-right" : "text-left"} ${c.hideSm ? "hidden md:table-cell" : ""}`} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                {c.sort ? (
                  <button className="inline-flex items-center gap-1 hover:text-fg-2" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: -1 }))}>
                    {c.label} <ArrowUpDown size={11} aria-hidden />
                  </button>
                ) : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={`border-b border-line/70 ${onRow ? "cursor-pointer hover:bg-hover" : ""}`}>
              {cols.map((c) => (
                <td key={c.key} className={`px-3 py-2 ${c.align === "right" ? "num text-right" : ""} ${c.hideSm ? "hidden md:table-cell" : ""}`}>{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length === 0 && <EmptyState title="No markets match" body="Try another search term." />}
    </div>
  );
}

function AssetCell({ image, symbol, name, extra }: { image?: string; symbol: string; name: string; extra?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      {image ? <img src={image} alt="" width={20} height={20} className="rounded-full" loading="lazy" /> : <span className="h-5 w-5 rounded-full bg-raised" />}
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 font-medium text-fg">{symbol}{extra}</div>
        <div className="truncate text-[11px] text-fg-3">{name}</div>
      </div>
    </div>
  );
}

function WatchStar({ id }: { id: string }) {
  const on = useApp((s) => s.watchlist.includes(id));
  const toggle = useApp((s) => s.toggleWatch);
  return (
    <button aria-label={on ? "Remove from watchlist" : "Add to watchlist"} aria-pressed={on} onClick={(e) => { e.stopPropagation(); toggle(id); }} className="rounded p-1 text-fg-3 hover:text-warn">
      <Star size={14} fill={on ? "var(--warn)" : "none"} stroke={on ? "var(--warn)" : "currentColor"} />
    </button>
  );
}

const TradeLink = ({ assetId }: { assetId: string }) => (
  <span className="inline-flex items-center gap-1">
    <Link href={`/intelligence/asset/${assetId}`} onClick={(e) => e.stopPropagation()} className="rounded px-1.5 py-0.5 text-[11px] text-fg-3 hover:bg-hover hover:text-fg-2" title="Research this asset">Research</Link>
    {spotMarket(assetId) && <Link href={`/trade/${assetId}`} onClick={(e) => e.stopPropagation()} className="rounded bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-fg hover:bg-brand hover:text-white">Trade</Link>}
  </span>
);

function useMarkets(view: "crypto" | "solana", enabled: boolean, ids?: string) {
  return useQuery({ queryKey: ["markets", view, ids], queryFn: () => api<MarketRow[]>(`/api/v1/markets?view=${view}${ids ? `&ids=${ids}` : ""}`), enabled, refetchInterval: 60_000 });
}

function cryptoCols(): Col<MarketRow>[] {
  return [
    { key: "w", label: "", render: (r) => <WatchStar id={r.id} /> },
    { key: "rank", label: "#", sort: (r) => r.rank, render: (r) => <span className="text-fg-3">{r.rank ?? "—"}</span>, hideSm: true },
    { key: "asset", label: "Asset", sort: (r) => r.symbol, render: (r) => <AssetCell image={r.image} symbol={r.symbol} name={r.name} extra={r.solana ? <Badge tone="brand" title="Verified Solana mint in AXIOR registry">SOL</Badge> : null} /> },
    { key: "price", label: "Price", align: "right", sort: (r) => r.price, render: (r) => fmtUsd(r.price) },
    { key: "1h", label: "1h", align: "right", sort: (r) => r.change1h, render: (r) => <span className={changeClass(r.change1h)}>{fmtPct(r.change1h)}</span>, hideSm: true },
    { key: "24h", label: "24h", align: "right", sort: (r) => r.change24h, render: (r) => <span className={changeClass(r.change24h)}>{fmtPct(r.change24h)}</span> },
    { key: "7d", label: "7d", align: "right", sort: (r) => r.change7d, render: (r) => <span className={changeClass(r.change7d)}>{fmtPct(r.change7d)}</span>, hideSm: true },
    { key: "vol", label: "Volume 24h", align: "right", sort: (r) => r.volume24h, render: (r) => fmtUsd(r.volume24h, { compact: true }) },
    { key: "mcap", label: "Market cap", align: "right", sort: (r) => r.marketCap, render: (r) => fmtUsd(r.marketCap, { compact: true }), hideSm: true },
    { key: "spark", label: "7 days", align: "right", render: (r) => <Sparkline data={r.sparkline} />, hideSm: true },
    { key: "t", label: "", align: "right", render: (r) => (r.solana ? <TradeLink assetId={r.solana.assetId} /> : <span className="text-[11px] text-fg-3">Data only</span>) },
  ];
}

function rwaCols(): Col<RwaRow>[] {
  return [
    { key: "asset", label: "Asset", sort: (r) => r.symbol, render: (r) => <AssetCell image={r.image} symbol={r.symbol} name={r.name} /> },
    { key: "type", label: "Type", render: (r) => <span className="capitalize text-fg-2">{r.assetType}</span>, hideSm: true },
    { key: "price", label: "Tokenized price", align: "right", sort: (r) => r.price, render: (r) => fmtUsd(r.price) },
    { key: "24h", label: "24h", align: "right", sort: (r) => r.change24h, render: (r) => <span className={changeClass(r.change24h)}>{fmtPct(r.change24h)}</span> },
    { key: "7d", label: "7d", align: "right", sort: (r) => r.change7d, render: (r) => <span className={changeClass(r.change7d)}>{fmtPct(r.change7d)}</span>, hideSm: true },
    { key: "vol", label: "Volume 24h", align: "right", sort: (r) => r.volume24h, render: (r) => fmtUsd(r.volume24h, { compact: true }) },
    { key: "mcap", label: "Tokenized mcap", align: "right", sort: (r) => r.marketCap, render: (r) => fmtUsd(r.marketCap, { compact: true }), hideSm: true },
    { key: "sol", label: "Solana route", render: (r) => r.solanaInstruments.length ? <div className="flex flex-wrap gap-1">{r.solanaInstruments.map((i) => <Badge key={i.assetId} tone="brand" title={`${i.mint} · issuer ${i.issuerId}`}>{i.symbol}</Badge>)}</div> : <span className="text-[11px] text-fg-3">None verified</span> },
    { key: "t", label: "", align: "right", render: (r) => (r.solanaInstruments[0] ? <TradeLink assetId={r.solanaInstruments[0].assetId} /> : null) },
  ];
}

function poolLink(r: LongTailRow, source: string) {
  if (!r.baseTokenAddress || !r.poolAddress) return null;
  return `/research/solana/${encodeURIComponent(r.baseTokenAddress)}?pool=${encodeURIComponent(r.poolAddress)}&source=${source}`;
}

function longtailCols(source: string): Col<LongTailRow>[] {
  return [
    { key: "pool", label: "Pool", sort: (r) => r.name, render: (r) => {
      const href = poolLink(r, source);
      return <div className="min-w-36">
        {href ? <Link href={href} prefetch={false} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 font-medium text-fg hover:text-brand-fg" data-testid="longtail-pool-link">
          {r.name} <ArrowUpRight size={13} className="shrink-0 text-brand-fg" aria-hidden />
        </Link> : <span>{r.name} · Mint unavailable</span>}
        <div className="num text-[11px] text-fg-3">{r.dex} · {shortAddr(r.poolAddress)}</div>
      </div>;
    } },
    { key: "price", label: "Price", align: "right", sort: (r) => r.priceUsd, render: (r) => fmtUsd(r.priceUsd) },
    { key: "24h", label: "24h", align: "right", sort: (r) => r.change24hPct, render: (r) => <span className={changeClass(r.change24hPct)}>{fmtPct(r.change24hPct)}</span> },
    { key: "liq", label: "Liquidity", align: "right", sort: (r) => r.liquidityUsd, render: (r) => fmtUsd(r.liquidityUsd, { compact: true }) },
    { key: "vol", label: "Volume 24h", align: "right", sort: (r) => r.volume24hUsd, render: (r) => fmtUsd(r.volume24hUsd, { compact: true }) },
    { key: "tx", label: "Buys / sells", align: "right", sort: (r) => r.txns24h, render: (r) => <span>{fmtCompact(r.buys24h)} / {fmtCompact(r.sells24h)}</span>, hideSm: true },
    { key: "age", label: "Age", align: "right", sort: (r) => r.ageHours, render: (r) => (r.ageHours == null ? "—" : r.ageHours < 48 ? `${r.ageHours.toFixed(0)}h` : `${(r.ageHours / 24).toFixed(0)}d`), hideSm: true },
    { key: "q", label: "Quality", align: "right", sort: (r) => r.qualityScore, render: (r) => <span title={r.flags.join("\n")} className={r.qualityScore >= 60 ? "text-pos" : r.qualityScore >= 35 ? "text-warn" : "text-neg"}>{r.qualityScore}</span> },
    { key: "flags", label: "Flags", render: (r) => <span className="inline-flex items-center gap-1 text-[11px] text-fg-3" title={r.flags.join("\n")}><ShieldAlert size={12} className="text-warn" />{r.flags.length - 1 > 0 ? `${r.flags.length - 1} risk flag${r.flags.length > 2 ? "s" : ""}` : "No heuristic flags"}</span>, hideSm: true },
  ];
}

function perpCols(): Col<FundingRow>[] {
  return [
    { key: "m", label: "Market", sort: (r) => r.symbol, render: (r) => <div><div className="font-medium text-fg">{r.symbol}</div><div className="text-[11px] text-fg-3">{r.venue}</div></div> },
    { key: "price", label: "Price", align: "right", sort: (r) => r.price, render: (r) => fmtUsd(r.price) },
    { key: "idx", label: "Index", align: "right", sort: (r) => r.indexPrice, render: (r) => fmtUsd(r.indexPrice), hideSm: true },
    { key: "basis", label: "Basis", align: "right", sort: (r) => r.basisPct, render: (r) => fmtPct(r.basisPct, 3) , hideSm: true },
    { key: "f", label: "Funding / period", align: "right", sort: (r) => r.periodicRate, render: (r) => (r.periodicRate == null ? "Unknown" : fmtPct(r.periodicRate * 100, 4)) },
    { key: "oi", label: "Open interest", align: "right", sort: (r) => r.openInterestUsd, render: (r) => fmtUsd(r.openInterestUsd, { compact: true }) },
    { key: "vol", label: "Volume 24h", align: "right", sort: (r) => r.volume24hUsd, render: (r) => fmtUsd(r.volume24hUsd, { compact: true }), hideSm: true },
  ];
}

export function MarketsView() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = (params.get("tab") as Tab) ?? "crypto";
  const [filter, setFilter] = useState(params.get("focus") ?? "");
  const watchlist = useApp((s) => s.watchlist);

  const crypto = useMarkets(tab === "solana" ? "solana" : "crypto", tab === "crypto" || tab === "solana");
  const watch = useMarkets("crypto", tab === "watchlist" && watchlist.length > 0, watchlist.join(","));
  const rwaType = tab === "equities" ? "stock" : tab === "etfs" ? "etf" : tab === "commodities" ? "commodity" : null;
  const rwa = useQuery({ queryKey: ["rwa", rwaType], queryFn: () => api<RwaRow[]>(`/api/v1/rwa?asset_type=${rwaType}`), enabled: !!rwaType, refetchInterval: 120_000 });
  const source = params.get("source");
  const ltSource = source === "megafilter" || source === "new" ? source : "trending";
  const lt = useQuery({ queryKey: ["longtail", ltSource], queryFn: () => api<LongTailRow[]>(`/api/v1/markets/longtail?source=${ltSource}`), enabled: tab === "longtail", refetchInterval: 60_000 });
  const perps = useQuery({ queryKey: ["funding"], queryFn: () => api<FundingRow[]>(`/api/v1/funding`), enabled: tab === "perps", refetchInterval: 120_000 });

  const active = tab === "crypto" || tab === "solana" ? crypto : tab === "watchlist" ? watch : rwaType ? rwa : tab === "longtail" ? lt : perps;
  const meta = active.data?.meta;

  return (
    <div className="flex h-full flex-col p-3 lg:p-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[16px] font-semibold">Markets</h1>
          <p className="text-[12px] text-fg-3">Discovery across crypto, Solana long-tail and tokenized real-world assets. Rows marked Trade route through Jupiter on Solana.</p>
        </div>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" aria-label="Filter markets" className="h-8 w-56 rounded-md border border-line bg-surface px-2.5 text-[12px] outline-none placeholder:text-fg-3 focus:border-brand" />
      </div>
      <div role="tablist" aria-label="Market categories" className="mb-3 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => router.replace(`/markets?tab=${t.id}`)} className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-[12px] font-medium ${tab === t.id ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg-2"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <Panel className="flex min-h-0 flex-1 flex-col" title={TABS.find((t) => t.id === tab)?.label} actions={<>
        {tab === "longtail" && (
          <div className="inline-flex rounded-md border border-line p-0.5 text-[11px]">
            {([{ id: "trending", label: "Trending" }, { id: "new", label: "New pools" }, { id: "megafilter", label: "Megafilter" }] as const).map((s) => <button key={s.id} onClick={() => router.replace(`/markets?tab=longtail&source=${s.id}`)} aria-pressed={ltSource === s.id} className={`rounded px-2 py-0.5 ${ltSource === s.id ? "bg-brand-soft text-brand-fg" : "text-fg-3"}`}>{s.label}</button>)}
          </div>
        )}
        <SourceTag source={meta?.source} fetchedAt={meta?.fetchedAt} cacheStatus={meta?.cacheStatus} />
      </>}>
        {meta?.notes?.map((n) => <p key={n} className="border-b border-line bg-raised px-3 py-1.5 text-[11px] text-fg-3">{n}</p>)}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "watchlist" && watchlist.length === 0 ? (
            <EmptyState title="Your watchlist is empty" body="Star any market to pin it here and in the trading terminal." />
          ) : active.isLoading ? (
            <div className="flex justify-center py-16"><AxiorLoader variant="lockup" size={48} /></div>
          ) : active.error ? (
            <ErrorNote error={active.error} />
          ) : tab === "crypto" || tab === "solana" || tab === "watchlist" ? (
            <DataTable rows={(active.data?.data as MarketRow[]) ?? []} cols={cryptoCols()} rowKey={(r) => r.id} filter={filter} onRow={(r) => r.solana && router.push(spotMarket(r.solana.assetId) ? `/trade/${r.solana.assetId}` : `/intelligence/asset/${r.solana.assetId}`)} />
          ) : rwaType ? (
            <DataTable rows={(rwa.data?.data ?? [])} cols={rwaCols()} rowKey={(r) => r.id} filter={filter} initialSort="mcap" onRow={(r) => r.solanaInstruments[0] && router.push(`/trade/${r.solanaInstruments[0].assetId}`)} />
          ) : tab === "longtail" ? (
            <>
              <div className="border-b border-line px-3 py-2 text-[12px] text-fg-2">
                Open a pool to inspect its base mint, candles and trades. {meta?.plan === "keyless"
                  ? <a href="https://www.geckoterminal.com/solana/pools" target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">Data by GeckoTerminal ↗</a>
                  : <a href="https://www.coingecko.com/" target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">Data by CoinGecko ↗</a>}
                <p className="mt-1 text-[11px] text-fg-3">Quality score is a transparent heuristic based on liquidity, turnover, volatility, age and buy/sell balance. A high score cannot establish token safety.</p>
              </div>
              <DataTable rows={lt.data?.data ?? []} cols={longtailCols(ltSource)} rowKey={(r) => r.poolAddress} filter={filter} onRow={(r) => { const href = poolLink(r, ltSource); if (href) router.push(href); }} />
            </>
          ) : (
            <DataTable rows={perps.data?.data ?? []} cols={perpCols()} rowKey={(r) => r.venueId + r.symbol} filter={filter} initialSort="oi" />
          )}
        </div>
      </Panel>
    </div>
  );
}
