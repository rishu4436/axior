"use client";
import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { useRecord } from "./record-store";
import { replay, scope, totals, type Setup } from "./setup-history";
import { Price } from "./format";
import type { PlanInput } from "./trade-plan";

const result = {
  pending: "Watching",
  target: "Target hit",
  invalidated: "Invalidated",
  expired: "Expired",
  missing: "Missing bar",
  ambiguous: "Both touched",
};
const at = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";

export function TrackRecord({ preview, now }: { preview: Omit<PlanInput, "now">; now: number }) {
  const [open, setOpen] = useState(false);
  const [historic, setHistoric] = useState(false);
  const [extended, setExtended] = useState(false);
  const [limit, setLimit] = useState(5);
  const { rows, temporary } = useRecord();
  const { data, fetchedAt, stale, futures } = preview;
  // The exact same snapshot cannot gain closed candles as the wall clock advances.
  const cutoff = fetchedAt && now - fetchedAt <= 300000 ? Math.min(now, fetchedAt) : 0;
  const simulated = useMemo(
    () => open && historic
      ? replay({ data, fetchedAt, stale, futures, now: cutoff, capital: 1000, riskPct: 1 }, extended)
      : null,
    [open, historic, extended, data, fetchedAt, stale, futures, cutoff],
  );
  if (!data?.seconds || !data.candles.some((c) => c.volume != null)) return null;
  const selected = scope(data, preview.futures);
  const entries = simulated?.rows ?? rows.filter((r) => r.key === selected);
  const stats = totals(entries);
  return (
    <section className="rounded-lg border border-line" data-testid="track-record">
      <button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 p-3 text-left"
      >
        <span className="flex items-center gap-2 font-semibold text-fg">
          <History size={14} className="text-brand-fg" />
          Setup track record
        </span>
        <span className="text-[11px] text-brand-fg">{open ? "Close" : entries.length + " observed · View"}</span>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          <div className="flex gap-1 rounded-md bg-raised p-1">
            {["Observed", "Historical replay"].map((name, i) => (
              <button
                key={name}
                aria-pressed={historic === !!i}
                onClick={() => {
                  setHistoric(!!i);
                  setLimit(5);
                }}
                className="flex-1 rounded py-1 aria-pressed:bg-brand-soft aria-pressed:text-brand-fg"
              >
                {name}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-fg-3">
            {data.pool?.name ?? data.coinId} · {data.granularity} · {preview.futures ? "Perp simulation" : "Spot"} · One
            candle after confirmation
          </p>
          {historic ? (
            <p>
              Simulated from {simulated?.checked} earlier closes · {simulated?.skipped} unusable. Each check uses only the
              preceding history up to that close. $1,000 paper capital, 1% risk.
            </p>
          ) : (
            <p>
              Ready setups you saw in this browser. Reopen this chart to check pending outcomes. The latest 500 observations
              across markets are kept locally.
            </p>
          )}
          {temporary && !historic && <p className="text-warn">Browser storage unavailable. History will reset on reload.</p>}
          {simulated && simulated.failures.size > 0 && (
            <details className="text-[11px]" open={!entries.length}>
              <summary className="cursor-pointer text-brand-fg">Why setups were filtered out</summary>
              <p className="text-fg-3">A close can fail several checks. Only evaluated checks are counted.</p>
              {[...simulated.failures].sort((a, b) => b[1] - a[1]).map(([label, count]) => (
                <div key={label} className="flex justify-between gap-2">
                  <span>{label}</span><span className="num">{count} failed</span>
                </div>
              ))}
            </details>
          )}
          {simulated?.more && (
            <button className="text-brand-fg" onClick={() => setExtended(true)}>Check up to 1,000 earlier closes</button>
          )}
          <div className="grid grid-cols-3 gap-1 rounded-md bg-raised p-2">
            {[
              ["Target rate", stats.hitRate == null ? "—" : (stats.hitRate * 100).toFixed(1) + "%"],
              ["Targets", stats.target],
              ["Invalidated", stats.invalidated],
              ["Expired", stats.expired],
              ["Unclear", stats.ambiguous + stats.missing],
              ["Watching", stats.pending],
            ].map(([name, n]) => (
              <div key={name}>
                <p className="text-[10px] text-fg-3">{name}</p>
                <b className="num text-fg">{n}</b>
              </div>
            ))}
          </div>
          <p className="text-[11px]">
            Targets ÷ {stats.scored} scored setups, including expiries. Pending, missing and both-touch candles are excluded.
            Scores use the full candle after confirmation, even if first shown later. They measure price touches only.
          </p>
          {!entries.length && (
            <p className="text-fg-3">
              {historic
                ? simulated?.checked
                  ? "No setup passed all checks in this sample."
                  : "Replay needs a fresh feed with 61 consecutive closed candles and a follow-up candle."
                : "No ready setups recorded here yet. Try historical replay."}
            </p>
          )}
          {entries.slice(0, limit).map((row) => (
            <RecordRow key={row.at} row={row} historical={historic} />
          ))}
          {entries.length > limit && (
            <button className="text-brand-fg" onClick={() => setLimit(limit + 10)}>
              Show older setups
            </button>
          )}
        </div>
      )}
    </section>
  );
}
function RecordRow({ row, historical }: { row: Setup; historical: boolean }) {
  return (
    <details className="border-t border-line pt-2">
      <summary className="cursor-pointer">
        <span className={row.outcome === "target" ? "text-pos" : row.outcome === "invalidated" ? "text-neg" : "text-fg"}>
          {result[row.outcome]}
        </span>{" "}
        · {row.short ? "Short" : "Long"} · {at(row.at)}
      </summary>
      <p className="num">
        Entry <Price x={row.entry} sig={6} /> · Stop <Price x={row.stop} sig={6} /> · Target <Price x={row.target} sig={6} />
      </p>
      {!historical && <p>First shown {at(row.observed)}</p>}
      <p>Expires {at(row.end)}</p>
      {row.outcome === "ambiguous" && <p>Stop and target were both touched. OHLC cannot tell which came first.</p>}
    </details>
  );
}
