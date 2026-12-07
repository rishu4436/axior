"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ErrorNote } from "@/components/ui";
import { FindingCard } from "./FindingCard";
import type { Finding } from "./types";

/**
 * Optional pre-trade check (owner brief Phase 4). Collapsed by default and runs only on request. It never gates, delays or
 * changes the order form, and it has no access to signing or sending.
 */
export function PreTradeCheck({ assetId, symbol }: { assetId: string; symbol: string }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [size, setSize] = useState("1000");
  const [quote, setQuote] = useState("");
  const [run, setRun] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["pretrade", run], queryFn: () => api<{ finding: Finding }>(`/api/v1/intelligence/pretrade?${run}`), enabled: !!run, staleTime: 30_000 });
  const sizeN = Number(size), quoteN = quote ? Number(quote) : null;
  const valid = Number.isFinite(sizeN) && sizeN > 0 && (quoteN == null || (Number.isFinite(quoteN) && quoteN > 0));
  return (
    <details className="shrink-0 border-t border-line lg:max-h-[55%] lg:overflow-y-auto" data-testid="pretrade-check">
      <summary className="cursor-pointer px-3 py-2 text-[12px] text-fg-3 hover:text-fg">Pre-trade check <span className="text-fg-3">(optional · liquidity, impact, quote vs reference)</span></summary>
      <form className="grid grid-cols-2 gap-2 px-3 pb-2 text-[12px]" onSubmit={(e) => { e.preventDefault(); if (valid) setRun(new URLSearchParams({ asset: assetId, side, sizeUsd: String(sizeN), ...(quoteN ? { quotePriceUsd: String(quoteN) } : {}) }).toString()); }}>
        <label className="col-span-2 flex gap-1" aria-label="Side">
          {(["buy", "sell"] as const).map((s) => <button type="button" key={s} onClick={() => setSide(s)} aria-pressed={side === s} className={`flex-1 rounded border px-2 py-1 capitalize ${side === s ? "border-brand text-fg" : "border-line text-fg-3"}`}>{s}</button>)}
        </label>
        <label className="flex flex-col gap-0.5 text-fg-3">Size (USD)<input value={size} onChange={(e) => setSize(e.target.value)} inputMode="decimal" data-testid="pretrade-size" className="num rounded border border-line bg-raised px-2 py-1 text-fg" /></label>
        <label className="flex flex-col gap-0.5 text-fg-3">Quote price (optional)<input value={quote} onChange={(e) => setQuote(e.target.value)} inputMode="decimal" placeholder={`USD per ${symbol}`} className="num rounded border border-line bg-raised px-2 py-1 text-fg" /></label>
        <button type="submit" disabled={!valid} data-testid="pretrade-run" className="col-span-2 rounded-md border border-line px-2 py-1.5 font-medium hover:bg-hover disabled:opacity-40">Run check</button>
      </form>
      <div className="px-3 pb-3">
        <p className="mb-2 text-[11px] text-fg-3">Advisory only. It never blocks, signs or routes your order, and it is not a trading signal.</p>
        {q.isLoading && <p className="text-[12px] text-fg-3">Checking pools and reference price…</p>}
        {q.error && <ErrorNote error={q.error} />}
        {q.data && <FindingCard f={q.data.data.finding} defaultRows={10} />}
      </div>
    </details>
  );
}
