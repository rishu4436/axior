"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { byMint, SOL_MINT, USDC_MINT, type AssetRecord } from "@axior/asset-registry";
import { Dec } from "@axior/financial-engine";
import { api, ApiError } from "@/lib/api";
import type { MintWarning } from "@/lib/unreviewed";
import { LiveExecution } from "@/components/trade/LiveExecution";
import { Segmented } from "@/components/ui";

interface Admission { mint: string; reviewed: boolean; record: AssetRecord; warnings: MintWarning[]; liquidityUsd?: number | null; checkedAt?: number; sources?: string[] }
interface Quote { outAmountAtomic: string; minimumReceivedAtomic: string; priceImpactPct: string | null; route: { label: string; percent: number | null }[]; quotedAt: number; expiresAt: number }

const USDC = byMint(USDC_MINT)!;
const SOL = byMint(SOL_MINT)!;

export function NotReviewedBadge() {
  return <span className="inline-flex items-center gap-1 rounded bg-warn-soft px-2 py-0.5 text-[12px] font-semibold text-warn" data-testid="not-reviewed-badge"><ShieldAlert size={13} />Not reviewed by AXIOR</span>;
}

export function WarningList({ warnings }: { warnings: MintWarning[] }) {
  return (
    <ul className="space-y-1 rounded-md border border-warn/40 bg-warn-soft p-2.5 text-[12px] text-warn" data-testid="unreviewed-warnings">
      {warnings.map((w) => <li key={w.code} className="flex gap-1.5 [overflow-wrap:anywhere]" data-warning={w.code}><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w.message}</li>)}
    </ul>
  );
}

/**
 * User-signed spot swap for a token outside AXIOR's reviewed registry. Eligibility: Jupiter token search + on-chain mint
 * read (server). Blocks only on "no Jupiter route" or a failed simulation; every gate in LiveExecution still applies.
 */
export function UnreviewedSwap({ mint }: { mint: string }) {
  const adm = useQuery({ queryKey: ["admission", mint], queryFn: () => api<Admission>(`/api/v1/tokens/admission?mint=${mint}`), staleTime: 60_000, retry: false });
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [quoteAsset, setQuoteAsset] = useState<"USDC" | "SOL">("USDC");
  const [amount, setAmount] = useState("10");
  const [slippage, setSlippage] = useState(100);
  const token = adm.data?.data.record;
  const counter = quoteAsset === "USDC" ? USDC : SOL;
  const input = side === "buy" ? counter : token;
  const output = side === "buy" ? token : counter;
  const atomic = useMemo(() => {
    if (!input || !/^\d+(\.\d+)?$/.test(amount)) return 0n;
    try { return Dec.from(amount).toAtomic(input.decimals); } catch { return 0n; }
  }, [amount, input]);
  const quote = useQuery({
    queryKey: ["uq", input?.mint, output?.mint, atomic.toString(), slippage],
    enabled: !!input && !!output && atomic > 0n,
    queryFn: () => api<Quote>(`/api/v1/quotes?inputMint=${input!.mint}&outputMint=${output!.mint}&amount=${atomic}&slippageBps=${slippage}`),
    refetchInterval: 25_000, retry: false,
  });

  if (adm.isLoading) return <section className="rounded-lg border border-line bg-surface p-3 text-[13px] text-fg-3" data-testid="unreviewed-swap">Checking whether Jupiter can trade this token…</section>;
  if (adm.error || !token) return <section className="rounded-lg border border-line bg-surface p-3 text-[13px]" data-testid="unreviewed-swap"><p className="text-fg-2" data-testid="not-tradable">Not tradable: {(adm.error as ApiError | null)?.message ?? "unknown"}</p></section>;
  const q = quote.data?.data;
  const fmt = (a: string, d: number) => Dec.fromAtomic(BigInt(a), d).toString(Math.min(d, 8));
  return (
    <section className="space-y-3 rounded-lg border border-warn/50 bg-surface p-3 text-[13px]" data-testid="unreviewed-swap">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-wide text-fg-3">Swap {token.symbol} · Jupiter</h2>
        <NotReviewedBadge />
      </div>
      <WarningList warnings={adm.data!.data.warnings} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Segmented label="Side" value={side} onChange={setSide} options={[{ value: "buy", label: `Buy ${token.symbol}` }, { value: "sell", label: `Sell ${token.symbol}` }]} />
        <Segmented label="Against" value={quoteAsset} onChange={setQuoteAsset} options={[{ value: "USDC", label: "USDC" }, { value: "SOL", label: "SOL" }]} />
        <Segmented label="Slippage" value={String(slippage)} onChange={(v) => setSlippage(Number(v))} options={[{ value: "50", label: "0.5%" }, { value: "100", label: "1%" }, { value: "300", label: "3%" }]} />
      </div>
      <label className="block text-[12px] text-fg-3">Pay ({input!.symbol})
        <input value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" className="num mt-1 h-9 w-full rounded-md border border-line bg-raised px-2 text-fg" data-testid="unreviewed-amount" />
      </label>
      <div className="rounded-md border border-line p-2.5 text-[12px]" data-testid="unreviewed-quote">
        {quote.isFetching && !q ? <p className="text-fg-3">Quoting on Jupiter…</p>
          : quote.error ? <p className="text-neg" data-testid="no-route">Blocked: {(quote.error as ApiError).message}</p>
          : q ? <>
            <div className="flex justify-between"><span className="text-fg-3">Receive (quoted)</span><span className="num">{fmt(q.outAmountAtomic, output!.decimals)} {output!.symbol}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Minimum received</span><span className="num">{fmt(q.minimumReceivedAtomic, output!.decimals)} {output!.symbol}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Price impact</span><span className="num">{q.priceImpactPct != null ? `${(Number(q.priceImpactPct) * 100).toFixed(3)}%` : "—"}</span></div>
            <div className="flex justify-between"><span className="text-fg-3">Route</span><span>{q.route.map((r) => r.label).join(" → ")}</span></div>
          </> : <p className="text-fg-3">Enter an amount to quote.</p>}
      </div>
      <LiveExecution input={input!} output={output!} atomic={atomic} slippage={slippage} quoteReady={!!q && !quote.error} />
      <p className="text-[11px] text-fg-3">Eligibility: Jupiter Tokens V2 lists this mint and its account was read on-chain ({adm.data!.data.record.tokenProgram.startsWith("Tokenz") ? "Token-2022" : "SPL Token"}, {token.decimals} decimals). Warnings never block; only a missing Jupiter route or a failed simulation does. The per-transaction USD limit, inspection, simulation and confirmation apply exactly as for reviewed markets.</p>
    </section>
  );
}
