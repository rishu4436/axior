"use client";
import Link from "next/link";
import { byCoingeckoId } from "@axior/asset-registry";
import { ago } from "@/lib/format";
import { AvailabilityBadge } from "./FindingCard";
import type { Availability, SourceRef } from "./types";

/** Server shape from `latestInsight()` in @axior/intelligence (client mirror, no server imports). */
export interface LatestInsightData {
  availability: Availability;
  reason: string | null;
  item: { title: string; excerpt: string; truncated: boolean; postedAt: string | null; relatedCoinIds: string[] } | null;
  attribution: "CoinGecko";
  source: SourceRef | null;
}

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export const fmtIst = (iso: string) => `${IST.format(new Date(iso))} IST`;

/**
 * Compact "Latest insight" card for the research Overview (owner request t26u). Shows CoinGecko's newest Insight verbatim, attributed
 * to CoinGecko. It never generates text and never presents the insight as AXIOR analysis. Missing data shows its availability status.
 */
export function LatestInsightCard({ data, loading, onSeeAll }: { data: LatestInsightData | undefined; loading: boolean; onSeeAll: () => void }) {
  const it = data?.item;
  const ts = it?.postedAt ? Date.parse(it.postedAt) : NaN;
  return (
    <section className="rounded-lg border border-line bg-surface p-3" data-testid="latest-insight" aria-label="Latest CoinGecko insight">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h2 className="text-[12px] font-semibold text-fg">Latest insight</h2>
        <span className="text-[11px] text-fg-3" data-testid="latest-insight-attribution">by CoinGecko</span>
        {data && <AvailabilityBadge a={data.availability} />}
        <button type="button" onClick={onSeeAll} className="ml-auto text-[11px] text-brand hover:underline" data-testid="latest-insight-see-all">See all insights</button>
      </div>
      {loading && !data && <p className="text-[12px] text-fg-3">Loading the latest CoinGecko insight…</p>}
      {it ? (
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg" data-testid="latest-insight-title">{it.title}</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-fg-2" data-testid="latest-insight-excerpt">{it.excerpt}{it.truncated ? "…" : ""}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-3">
            {Number.isFinite(ts) ? <time dateTime={it.postedAt!} data-testid="latest-insight-time">Posted {fmtIst(it.postedAt!)} · {ago(ts)}</time> : <span>Publish time not provided</span>}
            {it.relatedCoinIds.length > 0 && (
              <span className="flex flex-wrap items-center gap-1" data-testid="latest-insight-related">Related:
                {it.relatedCoinIds.map((id) => { const a = byCoingeckoId(id); return a ? <Link key={id} href={`/intelligence/asset/${a.id}`} className="rounded border border-line px-1.5 py-px text-fg-2 hover:text-fg">{a.symbol}</Link> : <span key={id} className="rounded border border-line px-1.5 py-px">{id}</span>; })}
              </span>
            )}
          </div>
          <p className="mt-1 text-[10px] text-fg-3">Written by CoinGecko and shown verbatim; not AXIOR analysis. Verify material claims at the source.</p>
        </div>
      ) : data ? (
        <p className="text-[12px] text-fg-3" data-testid="latest-insight-status">{data.reason ?? "No CoinGecko insight is available for this asset."}</p>
      ) : !loading ? (
        <p className="text-[12px] text-fg-3" data-testid="latest-insight-status">Unavailable: the overview request failed, so the latest insight could not be loaded.</p>
      ) : null}
    </section>
  );
}
