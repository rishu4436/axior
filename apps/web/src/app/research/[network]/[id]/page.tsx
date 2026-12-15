import { DiscoveryBrief } from "@/components/babygecko/DiscoveryBrief";
import { researchRead } from "@/server/intel/research-read";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";
import { coinResearch, solanaResearch, type CoinResearch, type SolanaResearch } from "@/server/discovery";
import { ResearchChart } from "@/components/research/ResearchChart";
import { PoolEvidence, TokenEvidence } from "@/components/research/PoolEvidence";
import { NotReviewedBadge, UnreviewedSwap } from "@/components/research/UnreviewedSwap";
import type { Capability } from "@axior/intelligence";

/** Dynamic research route for any resolved asset (§6.1): /research/coin/{coingeckoId} (global) and /research/solana/{mint}. Research only. */
export const dynamic = "force-dynamic";

type P = { params: Promise<{ network: string; id: string }>; searchParams: Promise<{ pool?: string | string[]; source?: string | string[] }> };
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { network, id } = await params;
  return { title: network === "solana" ? `Token ${id.slice(0, 4)}…${id.slice(-4)} research` : `${id} research` };
}

const usd = (x: number | null | undefined) => (x == null ? "—" : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}K` : x >= 0.01 ? `$${x.toFixed(4)}` : `$${x.toPrecision(4)}`);
const pct = (x: number | null | undefined) => (x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(2)}%`);
const ist = (t: string | number | null) => (t == null ? "—" : `${new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })} IST`);

function Caps({ caps }: { caps: Capability[] }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-3" data-testid="research-capabilities">
      <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Capabilities</h2>
      <ul className="space-y-1">{caps.map((c) => (
        <li key={c.capability} className="flex flex-wrap gap-2 text-[12px] sm:flex-nowrap" data-cap={c.capability} data-state={c.state}>
          <span className="w-40 shrink-0 font-mono text-fg-2">{c.capability}</span>
          <span className={`w-24 shrink-0 font-semibold ${c.state === "YES" ? (c.capability === "RESTRICTED" ? "text-neg" : "text-pos") : "text-fg-3"}`}>{c.state.replace("_", " ")}</span>
          <span className="text-fg-2">{c.reason}</span>
        </li>))}</ul>
    </section>
  );
}

export default async function Page({ params, searchParams }: P) {
  const { network, id } = await params;
  if (network === "solana") {
    const { pool, source } = await searchParams;
    if (Array.isArray(pool)) notFound();
    const r = await solanaResearch(id, pool);
    if (!r) notFound();
    return <Solana r={r} source={source === "megafilter" || source === "new" ? source : "trending"} />;
  }
  if (network === "coin") {
    let r: CoinResearch | null;
    try { r = await coinResearch(id); } catch (e) {
      // Upstream outage/rate limit: say so instead of erroring or inventing data.
      return <div className="mx-auto max-w-5xl space-y-3 p-4" data-testid="research-page"><Header title={id} sub="Global asset · CoinGecko" registry={null} /><DiscoveryBrief symbol={id} coin={id} identity={"CoinGecko · "+id} read={{levels:null,source:"CoinGecko",interval:"4h",problem:"Chart history unavailable."}}/><p className="text-fg-3" data-testid="research-unavailable">CoinGecko data is unavailable right now ({(e as Error).message.slice(0, 120)}). Nothing is shown rather than stale or invented numbers; try again shortly.</p></div>;
    }
    if (!r) notFound();
    return <Coin r={r} />;
  }
  notFound();
}

function Header({ title, sub, registry, tradable }: { title: string; sub: string; registry: { id: string; verified: boolean } | null; tradable?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="break-all text-xl font-semibold text-fg" data-testid="research-title">{title}</h1>
      <span className="text-fg-3">{sub}</span>
      {registry?.verified ? <Link href={`/trade/${registry.id}`} className="rounded-md bg-brand-soft px-3 py-1.5 text-[12px] font-medium text-brand-fg hover:underline" data-testid="research-trade-link">Open AXIOR market</Link>
        : tradable ? <NotReviewedBadge />
        : <span className="rounded bg-raised px-2 py-0.5 text-[12px] text-fg-2" data-testid="research-only">Research only — not an AXIOR market</span>}
    </div>
  );
}

function Chart({ candles, source, note, label, identity, interval, fetchedAt, stale, provider }: { fetchedAt?:number; stale?:boolean; provider?:string; identity: string; interval: "1d" | "4h" | "1h"; candles: { t: number; o: number; h: number; l: number; c: number }[]; source: string | null; note: string; label: string }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-3">
      {candles.length ? <ResearchChart fetchedAt={fetchedAt} provider={provider} stale={stale} candles={candles} label={label} identity={identity} interval={interval} /> : <p className="text-fg-3" data-testid="research-no-chart">{note}</p>}
      {source && <p className="mt-1 text-[11px] text-fg-3">{source} · {note}</p>}
    </section>
  );
}

function Coin({ r }: { r: CoinResearch }) {
  return (
    <div className="mx-auto max-w-5xl space-y-3 p-4" data-testid="research-page">
      <Header title={`${r.name} (${r.symbol})`} sub={`Global asset · CoinGecko ${r.id}${r.rank ? ` · rank #${r.rank}` : ""}`} registry={r.registry} />
      <DiscoveryBrief symbol={r.symbol || r.id} identity={"CoinGecko · "+r.id} coin={r.id} read={researchRead(r)}>
        <p className="text-fg-3">Global prices combine multiple venues. Check the actual pair and trading costs on your venue.</p>
      </DiscoveryBrief>
      <section className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-3 text-[13px] sm:grid-cols-5">
        {[["Price", usd(r.price)], ["24h", pct(r.ch24h)], ["7d", pct(r.ch7d)], ["Market cap", usd(r.mcap)], ["24h volume", usd(r.vol24h)]].map(([k, v]) => <div key={k}><p className="text-[11px] text-fg-3">{k}</p><p className="font-mono text-fg">{v}</p></div>)}
        <p className="col-span-full text-[11px] text-fg-3">CoinGecko /coins/markets · updated {ist(r.updatedAt)} · aggregate across venues (not an AXIOR execution price)</p>
      </section>
      <Chart identity={r.id} interval="4h" candles={r.candles} source={r.candleSource} note={r.candleNote} label={`${r.symbol} 4h candles`} />
      {r.solanaMint && <p className="text-[13px] text-fg-2">Solana mint per CoinGecko: <Link className="font-mono text-brand-fg hover:underline" href={`/research/solana/${r.solanaMint}`} data-testid="research-mint-link">{r.solanaMint}</Link> (verify on-chain identity on the token page).</p>}
      <Caps caps={r.capabilities} />
      <p className="text-[11px] text-fg-3">Global research uses <a href="https://www.coingecko.com/" className="text-brand-fg hover:underline" target="_blank" rel="noopener noreferrer">CoinGecko</a>. Trading in AXIOR is limited to eligible Solana mints.</p>
    </div>
  );
}

function Solana({ r, source }: { r: SolanaResearch; source: string }) {
  const oc = "error" in r.onchain ? null : r.onchain;
  const j = r.jupiter;
  const unreviewedTradable = !r.registry?.verified && r.capabilities.some((c) => c.capability === "LIVE_ELIGIBLE" && c.state === "YES");
  const rows: [string, string][] = [
    ["Mint", r.mint], ["Token program (on-chain owner)", oc?.program ? `${oc.program}${oc.program.startsWith("Tokenz") ? " (Token-2022)" : oc.program.startsWith("Tokenkeg") ? " (SPL Token)" : " (unknown program)"}` : "—"],
    ["Decimals (on-chain)", oc ? String(oc.decimals) : "—"], ["Mint authority", oc ? oc.mintAuthority ?? "None (disabled)" : "—"], ["Freeze authority", oc ? oc.freezeAuthority ?? "None (disabled)" : "—"],
    ["Token-2022 extensions", oc ? (oc.extensions.length ? oc.extensions.join(", ") : "None") : "—"],
  ];
  const chart = <Chart provider={r.pool?.provider??"CoinGecko"} fetchedAt={r.candleAt} stale={r.candleStale} identity={[r.mint, r.pool?.address ?? "top"].join(":")} interval={r.pool ? "1h" : "1d"} candles={r.candles} source={r.candleSource} note={r.candleNote} label={`${r.identity.symbol ?? "Token"} ${r.pool ? "hourly pool" : "daily"} candles`} />;
  return (
    <div className="mx-auto max-w-6xl space-y-3 p-3 sm:p-5" data-testid="research-page">
      <nav className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <Link href={`/markets?tab=longtail&source=${source}`} className="text-fg-2 hover:text-brand-fg">← Long-tail pools</Link>
        <a href="https://www.coingecko.com/" target="_blank" rel="noopener noreferrer" className="text-brand-fg hover:underline">Data by CoinGecko ↗</a>
      </nav>
      <Header title={`${r.identity.name ?? "Unknown token"}${r.identity.symbol ? ` (${r.identity.symbol})` : ""}`} sub={`Solana token · identity from ${r.identity.source}`} registry={r.registry} tradable={unreviewedTradable} />
      <DiscoveryBrief symbol={r.identity.symbol ?? "Solana token"} identity={r.mint + (r.pool ? " · "+r.pool.dex+" · "+r.pool.address : "")}
        coin={r.mismatches.length ? null : r.coingeckoCoinId} read={researchRead(r)}>
        <section className="space-y-1 rounded-lg border border-line p-3">
          <h3 className="font-semibold text-fg">Liquidity &amp; mint controls</h3>
          {r.pool ? <p>{r.pool.provider} · {r.pool.dex} · {ist(r.pool.fetchedAt)}{r.pool.stale ? " · stale" : ""}<br/>Pool reserves {usd(r.pool.reserve)} · 24h volume {usd(r.pool.volume)}<br/>{r.pool.buys ?? "—"} buys · {r.pool.sells ?? "—"} sells over 24h</p> : <p>{r.poolError ?? "No selected pool snapshot. Verify depth before estimating slippage."}</p>}
          {"error" in r.onchain ? <p>Mint controls unavailable.</p> : <p>Solana RPC · {ist(r.onchain.readAt)}<br/>Mint authority {r.onchain.mintAuthority ? "enabled" : "revoked"} · Freeze authority {r.onchain.freezeAuthority ? "enabled" : "revoked"}</p>}
          {r.mismatches.map(m=><p key={m} className="text-warn">{m}</p>)}
          {!r.registry?.verified && <p className="text-warn">Unreviewed mint. Verify the address and whether trading can be restricted.</p>}
        </section>
      </DiscoveryBrief>
      <p className="break-all font-mono text-xs text-fg-2">Mint <a href={`https://solscan.io/token/${r.mint}`} target="_blank" rel="noopener noreferrer" className="hover:underline">{r.mint} ↗</a></p>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        {r.pool ? <PoolEvidence pool={r.pool}>{chart}</PoolEvidence>
          : r.poolError ? <p role="alert" className="rounded-lg border border-warn/30 bg-warn-soft p-4 text-sm text-warn">{r.poolError} <Link href={`/research/solana/${r.mint}`} prefetch={false} className="underline">Open token history</Link></p> : chart}
        <TokenEvidence r={r} />
      </div>
      {unreviewedTradable && <UnreviewedSwap mint={r.mint} pool={r.pool} />}
      <section className="rounded-lg border border-line bg-surface p-3 text-[13px]" data-testid="research-onchain">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-fg-3">On-chain mint account (Solana RPC)</h2>
        {oc ? <dl className="grid grid-cols-1 gap-1 sm:grid-cols-[220px_1fr]">{rows.map(([k, v]) => <Fragment key={k}><dt className="text-fg-3">{k}</dt><dd className="break-all font-mono text-fg">{v}</dd></Fragment>)}</dl> : <p className="text-fg-3">{(r.onchain as { error: string }).error}</p>}
        {oc && <p className="mt-1 text-[11px] text-fg-3">Read {ist(oc.readAt)} via getMultipleAccounts.</p>}
      </section>
      <section className="rounded-lg border border-line bg-surface p-3 text-[13px]" data-testid="research-jupiter">
        <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-fg-3">Jupiter Tokens V2 metadata <span className="normal-case">(routing/metadata, not a safety verdict)</span></h2>
        {j ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Price", usd(j.usdPrice)], ["Liquidity", usd(j.liquidityUsd)], ["Market cap", usd(j.mcapUsd)], ["Holders", j.holderCount?.toLocaleString("en-US") ?? "—"], ["Jupiter verified tag", j.isVerified == null ? "—" : j.isVerified ? "Yes" : "No"], ["Organic score", j.organicScoreLabel ?? "—"], ["Top holders %", j.audit?.topHoldersPercentage != null ? `${j.audit.topHoldersPercentage.toFixed(1)}%` : "—"], ["Updated", ist(j.updatedAt)]].map(([k, v]) => <div key={k}><p className="text-[11px] text-fg-3">{k}</p><p className="font-mono text-fg">{v}</p></div>)}
        </div> : <p className="text-fg-3">{r.jupiterError}</p>}
      </section>
      {r.mismatches.length > 0 && <section className="rounded-lg border border-neg/40 bg-surface p-3 text-[13px] text-neg" data-testid="research-mismatch">{r.mismatches.map((m) => <p key={m}>{m}</p>)}</section>}
      {r.coingeckoCoinId && <p className="text-[13px] text-fg-2">CoinGecko listing: <Link className="text-brand-fg hover:underline" href={`/research/coin/${r.coingeckoCoinId}`}>{r.coingeckoCoinId}</Link></p>}
      <Caps caps={r.capabilities} />
      <p className="text-[11px] text-fg-3">Symbols are display labels only; AXIOR identifies tokens by mint. Tokens outside AXIOR's reviewed registry can be swapped only against USDC or SOL, with the warnings above; nothing here is a recommendation.</p>
    </div>
  );
}
