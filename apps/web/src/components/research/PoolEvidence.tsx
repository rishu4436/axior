import Link from "next/link";
import { ArrowUpRight, ChartCandlestick, ShieldQuestion } from "lucide-react";
import type { ReactNode } from "react";
import type { SolanaResearch } from "@/server/discovery";
import type { ResearchPool } from "@/server/pool-research";
import { changeClass, fmtNum, fmtPct, fmtUsd, shortAddr } from "@/lib/format";
import { PoolActivity } from "./PoolActivity";

const stamp = (date: number | string | null) => {
  const ms = typeof date === "string" ? Date.parse(date) : date;
  return ms && Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "Unknown";
};
const usd = (value: number | null) => value == null ? "Unknown" : value > 0 && value < 0.000001 ? `$${value.toPrecision(4)}` : fmtUsd(value, { compact: true });
const share = (value: number | null) => value == null ? "Unknown" : fmtPct(value, 2, false);

function Metric({ label, value, color = "text-fg" }: { label: string; value: string; color?: string }) {
  return <div className="min-w-0">
    <dt className="text-[11px] text-fg-3">{label}</dt>
    <dd className={`num mt-0.5 text-sm font-medium ${value === "Unknown" ? "text-fg-3" : color}`}>{value}</dd>
  </div>;
}

export function PoolEvidence({ pool, children }: { pool: ResearchPool; children: ReactNode }) {
  const { address, buys, sells } = pool;
  const buyPct = buys != null && sells != null && buys + sells > 0 ? 100 * buys / (buys + sells) : null;
  return (
    <section className="min-w-0 rounded-lg border border-line bg-surface p-4" data-testid="selected-pool">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <ChartCandlestick size={17} className="text-brand-fg" aria-hidden />
        <h2 className="break-all text-sm font-semibold">{pool.name}</h2>
        <span className="rounded bg-raised px-1.5 py-0.5 text-[11px] text-fg-2">{pool.dex}</span>
        <a href={`https://www.geckoterminal.com/solana/pools/${address}`} target="_blank" rel="noopener noreferrer" title={address}
          className="ml-auto inline-flex items-center gap-1 font-mono text-xs text-brand-fg hover:underline">Pool {shortAddr(address, 5)}<ArrowUpRight size={13} /></a>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric label="Base price" value={usd(pool.price)} />
        <Metric label="24h change" value={pool.change == null ? "Unknown" : fmtPct(pool.change)} color={changeClass(pool.change)} />
        <Metric label="Liquidity" value={usd(pool.reserve)} />
        <Metric label="24h volume" value={usd(pool.volume)} />
      </dl>
      <div className="mt-3 space-y-1.5 text-[11px]">
        <div className="flex justify-between gap-2">
          <span className="text-pos">{buys == null ? "Unknown" : fmtNum(buys)} buys</span>
          <span className="text-fg-3">24h swaps</span>
          <span className="text-neg">{sells == null ? "Unknown" : fmtNum(sells)} sells</span>
        </div>
        {buyPct != null && <div aria-hidden className="h-1 overflow-hidden rounded-full bg-neg"><div className="h-full bg-pos" style={{ width: `${buyPct}%` }} /></div>}
        <p className="text-fg-3">{pool.stale && <strong className="text-warn">Stale · </strong>}{pool.provider} · fetched {stamp(pool.fetchedAt)} · pool created {stamp(pool.created)}</p>
        {pool.reserve != null && pool.reserve < 10_000 && <p className="text-warn">Less than $10,000 in liquidity. Even small swaps can move the price.</p>}
        {buyPct != null && buyPct > 95 && <p className="text-warn">Fewer than 5% of recorded swaps were sells. Exit liquidity is uncertain.</p>}
      </div>
      <div className="mt-4">{children}</div>
      <PoolActivity key={address} pool={pool} />
    </section>
  );
}

export function TokenEvidence({ r }: { r: SolanaResearch }) {
  const e = r.evidence;
  return (
    <section className="min-w-0 rounded-lg border border-line bg-surface p-4 text-xs" data-testid="token-evidence">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldQuestion size={16} className="text-brand-fg" />Token checks</h2>
      {e ? <>
        <dl className="mt-4 grid grid-cols-2 gap-4">
          <Metric label="GeckoTerminal score" value={e.score == null ? "Unknown" : `${e.score.toFixed(1)} / 100`} />
          <Metric label="Honeypot check" value={e.honeypot} color={e.honeypot === "Flagged" ? "text-neg" : "text-fg"} />
          <Metric label="Holders" value={e.holders == null ? "Unknown" : fmtNum(e.holders)} />
          <Metric label="Developer share" value={share(e.developerShare)} />
        </dl>
        <div className="my-4 rounded-lg bg-raised p-3">
          <div className="flex flex-wrap justify-between gap-1">
            <span>Top 10 holders</span><span className="num font-medium">{share(e.top10)}</span>
          </div>
          {e.top10 != null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <div className={`h-full ${e.top10 >= 50 ? "bg-warn" : "bg-brand"}`} style={{ width: `${e.top10}%` }} />
          </div>}
          <p className="mt-2 text-[11px] text-fg-3">Updated {stamp(e.holdersAt)}</p>
        </div>
        {e.top10 != null && e.top10 >= 50 && <p className="mb-2 text-warn">Ten addresses hold at least half the supply. These can include pools or custodians.</p>}
        <p className="text-fg-2">A score cannot establish safety. Unknown checks have no conclusive result.</p>
        <p className="mt-2 text-[11px] text-fg-3">{e.stale && <b className="text-warn">Stale · </b>}Fetched {stamp(e.fetchedAt)}</p>
      </> : <p className="mt-3 text-fg-2">CoinGecko token checks unavailable ({r.evidenceError?.toLowerCase().replaceAll("_", " ")}). Holder distribution and the GT score remain unknown.</p>}
      <a href={`https://www.geckoterminal.com/solana/tokens/${r.mint}`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-brand-fg hover:underline">GeckoTerminal token data <ArrowUpRight size={12} /></a>
      {!r.pool && <Link href={`/research/solana/${r.mint}?pool=top`} prefetch={false} className="mt-3 block rounded-md border border-line-strong px-3 py-2 text-center font-medium hover:bg-hover">View top matching pool</Link>}
    </section>
  );
}
