"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, Info, ScanLine } from "lucide-react";
import { api } from "@/lib/api";
import { fmtNum, fmtUsd } from "@/lib/format";
import { preTradeQuery, type SpotDraft, type SpotSide } from "./pretrade";
import type { Finding } from "./types";

interface Assessment {
  side: SpotSide;
  sizeUsd: number;
  sizeOfReservesPct: number | null;
  sizeOfVolumePct: number | null;
  cpImpactPct: number | null;
  quoteVsRefBps: number | null;
  refPriceUsd: number | null;
  flags: { level: "info" | "caution"; code: string; text: string }[];
}

function useAssessment(request: string | null, automatic = false) {
  return useQuery({
    queryKey: ["pretrade", request],
    queryFn: ({ signal }) => api<{ finding: Finding<Assessment>; generatedAt: string }>(`/api/v1/intelligence/pretrade?${request}`, { signal }),
    enabled: !!request,
    staleTime: 30_000,
    refetchInterval: automatic && request ? 60_000 : false,
    retry: false,
  });
}

const percent = (v: number | null) => v == null ? "—" : v > 0 && v < 0.001 ? "<0.001%" : `${fmtNum(v, 3)}%`;
const time = (timestamp: string) => new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

function AssessmentResult({ finding: f, generatedAt, manual = false }: { finding: Finding<Assessment>; generatedAt: string; manual?: boolean }) {
  const v = f.value;
  const deviation = v?.quoteVsRefBps;
  const timestamp = f.sources.find((s) => s.sourceTimestamp)?.sourceTimestamp;
  return (
    <div className="space-y-2 text-[12px] text-fg-2" data-testid={manual ? "pretrade-scenario-result" : "pretrade-order-result"}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-semibold text-fg">{manual ? f.title : `Pre-trade · ${v?.side ?? ""} ${fmtUsd(v?.sizeUsd)}`}</span>
        <time className="num text-[11px] text-fg-3" dateTime={generatedAt} title={new Date(generatedAt).toLocaleString()}>Checked {time(generatedAt)}</time>
      </div>
      {f.availability !== "AVAILABLE" && <p className="text-warn">{f.availability === "PARTIAL" ? "Partial data" : f.availability === "STALE" ? "Stale data" : "Check unavailable"} · {f.caveats.find((c) => /^Missing/.test(c)) ?? "Some market inputs are unavailable."}</p>}
      {v && (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
            <div><dt className="text-fg-3">Size / reserves</dt><dd className="num text-[12px] text-fg">{percent(v.sizeOfReservesPct)}</dd></div>
            <div><dt className="text-fg-3">Est. pool impact</dt><dd className="num text-[12px] text-fg">{percent(v.cpImpactPct)}</dd></div>
            {manual && <div><dt className="text-fg-3">Size / 24h volume</dt><dd className="num text-[12px] text-fg">{percent(v.sizeOfVolumePct)}</dd></div>}
            {deviation != null && <div className="col-span-full flex justify-between gap-2"><dt>{manual ? "Quote" : "Jupiter"} vs CoinGecko</dt><dd className="num">{fmtNum(Math.abs(deviation), 1)} bps {deviation > 0 ? "worse" : deviation < 0 ? "better" : "at par"}</dd></div>}
          </dl>
          {v.flags.map((flag) => (
            <p key={flag.code} data-warning={flag.code} className={`flex gap-1.5 text-[11px] leading-relaxed ${flag.level === "caution" ? "text-warn" : "text-fg-2"}`}>
              {flag.level === "caution" ? <AlertTriangle size={13} className="mt-0.5 shrink-0" /> : <Info size={13} className="mt-0.5 shrink-0" />}{flag.text}
            </p>
          ))}
        </>
      )}
      <p className="text-[11px] leading-relaxed text-fg-3">
        CoinGecko {v?.refPriceUsd != null ? fmtUsd(v.refPriceUsd) : "price unavailable"}{timestamp && <> at <time dateTime={timestamp} title={new Date(timestamp).toLocaleString()}>{time(timestamp)}</time></>}. Impact uses the largest pool’s constant-product estimate. Advisory only.
      </p>
    </div>
  );
}

/** Advisory only. Drop the old request immediately on any draft change, including quote expiry. */
export function OrderAdvisory({ assetId, draft }: { assetId: string; draft: SpotDraft }) {
  const request = preTradeQuery(assetId, draft);
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(request), 450);
    return () => clearTimeout(timer);
  }, [request]);
  const current = settled === request ? request : null;
  const check = useAssessment(current, true);
  if (draft.sizeUsd == null || draft.sizeUsd <= 0) return null;
  return (
    <div className="rounded-lg border border-line bg-bg/50 p-3 text-[12px] text-fg-2" data-testid="pretrade-order" aria-live="polite">
      {!request ? <p>Pre-trade check unavailable for this size.</p>
        : check.error ? <p className="text-warn">Pre-trade check unavailable. The order form remains active.</p>
        : current && check.data ? <AssessmentResult {...check.data.data} />
        : <p className="flex items-center gap-2"><ScanLine size={14} className="text-brand-fg" />Checking liquidity for this order…</p>}
    </div>
  );
}

/** This separate what-if form never writes to the ticket. */
export function PreTradeCheck({ assetId, symbol }: { assetId: string; symbol: string }) {
  const [side, setSide] = useState<SpotSide>("buy");
  const [size, setSize] = useState("1000");
  const [quote, setQuote] = useState("");
  const [run, setRun] = useState<string | null>(null);
  const query = preTradeQuery(assetId, { side, sizeUsd: Number(size), quotePriceUsd: quote.trim() ? Number(quote) : null });
  const check = useAssessment(query === run ? run : null);
  return (
    <details className="group border-t border-line pt-3" data-testid="pretrade-check">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px] font-medium text-fg-2 hover:text-fg">
        <ScanLine size={15} className="text-brand-fg" />Pre-trade check
        <span className="ml-auto text-[11px] text-fg-3">What-if size</span>
        <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
      </summary>
      <p className="mt-2 text-[11px] leading-relaxed text-fg-3">Advisory only. Compare another size without changing your order.</p>
      <form className="my-3 grid grid-cols-2 gap-2 text-[12px]" onSubmit={(e) => {
        e.preventDefault();
        if (query && run === query) void check.refetch();
        else setRun(query);
      }}>
        <div className="col-span-2 flex gap-1" role="group" aria-label="What-if side">
          {(["buy", "sell"] as const).map((s) => <button type="button" key={s} onClick={() => { setSide(s); setRun(null); }} aria-pressed={side === s} className={`h-8 flex-1 rounded-md border capitalize ${side === s ? "border-brand/50 bg-brand-soft text-brand-fg" : "border-line text-fg-3"}`}>{s}</button>)}
        </div>
        <label className="flex min-w-0 flex-col gap-1 text-fg-2">Size (USD)<input value={size} onChange={(e) => { setSize(e.target.value); setRun(null); }} inputMode="decimal" data-testid="pretrade-size" className="num h-10 rounded-md border border-line bg-raised px-2 text-fg" /></label>
        <label className="flex min-w-0 flex-col gap-1 text-fg-2">Quote price (optional)<input value={quote} onChange={(e) => { setQuote(e.target.value); setRun(null); }} inputMode="decimal" placeholder={`USD per ${symbol}`} className="num h-10 rounded-md border border-line bg-raised px-2 text-fg" /></label>
        <button type="submit" disabled={!query || check.isFetching} data-testid="pretrade-run" className="col-span-2 h-10 rounded-md border border-line-strong font-semibold text-fg hover:bg-hover disabled:opacity-40">Run check</button>
      </form>
      {check.isLoading && <p className="text-[12px] text-fg-3">Checking pools and reference price…</p>}
      {check.error ? <p role="alert" className="text-[12px] text-warn">Check unavailable. {check.error.message}</p> : check.data && <AssessmentResult {...check.data.data} manual />}
    </details>
  );
}
