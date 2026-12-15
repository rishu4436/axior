"use client";
import { Activity } from "lucide-react";
import { fmtPct } from "@/lib/format";
import { nearMove, type Development } from "@/lib/move-evidence";
import type { MarketRead } from "./market-read";
import { when, chartMove, type currentChart } from "./data";

export function MoveEvidence({
  read,
  chart,
  now,
  stories,
  loading,
}: {
  read?: MarketRead;
  chart?: ReturnType<typeof currentChart>;
  now: number;
  stories: Development[];
  loading: boolean;
}) {
  const move = chart?.preview
    ? chartMove(chart, now)
    : read?.move && !read.stale && now < read.move.end + (read.move.end - read.move.start)
      ? read.move
      : null;
  if (!chart && !read?.move) return null;
  const nearby = move ? nearMove(move, stories) : [];
  return (
    <section className="space-y-2 rounded-lg border border-line p-3" data-testid="move-evidence">
      <h3 className="flex items-center gap-2 font-semibold text-fg">
        <Activity className="text-brand-fg" size={14} />
        What moved · {chart?.timeframe ?? read?.interval}
      </h3>
      {!move ? (
        <p>Need 22 consecutive closed bars and a fresh feed to compare this move.</p>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-2">
            <strong className={move.change >= 0 ? "text-pos" : "text-neg"}>{fmtPct(move.change)}</strong>
            <span>{move.volumeRatio == null ? "Candle volume unavailable" : move.volumeRatio.toFixed(2) + "× volume"}</span>
            <span className="rounded bg-raised px-1.5 text-[11px]">
              {move.priceSpike
                ? move.volumeSpike
                  ? "Price & volume spike"
                  : "Unusual price move"
                : move.volumeSpike
                  ? "Volume spike"
                  : "Within thresholds"}
            </span>
          </p>
          <p className="text-[11px] text-fg-3">
            {when(move.start)} – {when(move.end)} · Mean absolute move {move.average.toFixed(2)}%
          </p>
          {(move.priceSpike || move.volumeSpike) && (
            <>
              {nearby.map((item) => (
                <div key={item.url}>
                  <a className="text-brand-fg hover:underline" href={item.url} target="_blank" rel="noreferrer">
                    {item.title} ↗
                  </a>
                  <p className="text-[10px] text-fg-3">
                    {item.timing} · {item.source} · {when(item.time)}
                  </p>
                </div>
              ))}
              <p>
                {nearby.length
                  ? "Timing overlaps. These reports do not establish what caused the move."
                  : loading
                    ? "Checking nearby reports…"
                    : "No matching timed report in the available coverage. Cause unknown."}
              </p>
            </>
          )}
          <details className="text-[11px] text-fg-3">
            <summary className="cursor-pointer">How this is checked</summary>
            Most recent spike within {Math.max(1, Math.min(96, Math.floor(86400 / ((move.end - move.start) / 1000))))} closed
            bars, otherwise the latest close. Price threshold is 2× the previous 20 absolute percentage moves on average,
            minimum 0.5%. Volume threshold is 2× the previous 20-bar mean. Only publications during or up to two bars before
            the move qualify, capped at 24 hours before it. Date-only events are excluded.
          </details>
        </>
      )}
    </section>
  );
}
