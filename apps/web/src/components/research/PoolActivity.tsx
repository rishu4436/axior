"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import type { ActivityKind, ResearchPool, poolActivity } from "@/server/pool-research";

const stamp = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " ");

export function PoolActivity({ pool }: { pool: ResearchPool }) {
  const [feed, setFeed] = useState<ActivityKind | null>(null);
  const q = useQuery({
    queryKey: ["pool-activity", pool.address, pool.mint, feed], enabled: !!feed,
    queryFn: () => api<ReturnType<typeof poolActivity>>(`/api/v1/markets/pool?mint=${pool.mint}&pool=${pool.address}&feed=${feed}`),
    refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false, staleTime: feed === "liquidity" ? 300_000 : 30_000,
  });
  const data = q.data?.data, meta = q.data?.meta;
  return (
    <div className="mt-3 border-t border-line pt-3 text-xs" data-testid="pool-activity">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto font-medium text-fg">Pool activity</span>
        {(["trades", "liquidity"] as const).map((k) => (
          <button key={k} type="button" disabled={k === "liquidity" && !!pool.eventsUnavailable} aria-pressed={feed === k}
            onClick={() => setFeed(feed === k ? null : k)}
            className="rounded-md border border-line px-2.5 py-1.5 text-fg-2 hover:bg-hover disabled:opacity-45 aria-pressed:bg-brand-soft aria-pressed:text-brand-fg">
            {k === "trades" ? "Recent swaps" : "Liquidity events"}
          </button>
        ))}
        {feed && <button className="p-1 text-fg-2 hover:text-brand-fg" aria-label="Refresh pool activity" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw size={14} className={q.isFetching ? "animate-spin" : ""} /></button>}
      </div>
      {pool.eventsUnavailable && <p className="mt-2 text-[11px] text-fg-3">{pool.eventsUnavailable}</p>}
      {feed && q.isLoading && <p className="mt-2 text-fg-3" role="status">Reading CoinGecko pool activity…</p>}
      {feed && q.error && <p className="mt-2 text-warn" role="alert">Could not load the selected activity. {q.error.message}</p>}
      {feed && data && meta && !q.error && <>
        <p className="mt-3 text-[11px] text-fg-3">
          {pool.provider} · {meta.cacheStatus === "STALE" && <span className="text-warn">stale · </span>}fetched {stamp(meta.fetchedAt)} UTC · {data.rows.length} of {data.count} returned entries
          {data.skipped > 0 && ` · ${data.skipped} inconsistent entries omitted`}. Coverage may be incomplete.
        </p>
        {!data.rows.length ? <p className="mt-2 text-fg-2">No matching entries in this sample. Earlier activity may exist.</p> :
          <div className="mt-2 overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-fg-2">
            <thead className="text-[11px] text-fg-3"><tr><th>Time (UTC)</th><th>Action</th><th className="text-right">Value</th><th className="text-right">Solscan</th></tr></thead>
            <tbody>{data.rows.map((r, i) => <tr key={r.id + i} className="border-t border-line">
              <td className="num py-2 pr-2">{stamp(r.time).slice(5)}</td>
              <td className={r.kind === "buy" || r.kind === "add" ? "text-pos" : "text-neg"}>{r.kind}{r.anomalous && <span className="text-warn"> · anomalous</span>}</td>
              <td className="num pl-2 text-right">{r.amount == null ? "Unknown" : fmtUsd(r.amount)}</td>
              <td className="pl-2 text-right">{r.tx ? <a href={`https://solscan.io/tx/${r.tx}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-fg hover:underline">{shortAddr(r.tx, 3)}<ArrowUpRight size={12} /></a> : "—"}</td>
            </tr>)}</tbody>
          </table></div>}
      </>}
    </div>
  );
}
