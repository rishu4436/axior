"use client";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import { Badge, ErrorNote, Panel, Segmented, SourceTag } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { TrueCostPanel } from "@/components/cost/TrueCostPanel";

interface PerpMarket {
  asset: "SOL" | "ETH" | "BTC";
  markPrice: string | null;
  change24hPct: string | null;
  longBorrowRatePerHour: string;
  shortBorrowRatePerHour: string;
  api: { longBorrowRatePercent: string; shortBorrowRatePercent: string } | null;
  rateCheck: "MATCH" | "MISMATCH" | "API_UNAVAILABLE";
  longUtilization: string;
  shortUtilization: string;
  baseFeeBps: string;
  openingMaxLeverage: string;
  protocolMaxLeverage: string;
  availableLiquidityUsd: { long: string | null; short: string | null };
  maxRequestExecutionSec: string | null;
  permissions: { allowIncreasePosition: boolean; allowDecreasePosition: boolean };
}
interface Prepared {
  status: "PREPARED_NOT_SUBMITTED";
  positionPubkey: string;
  quote: Record<string, string>;
  txMetadata: { transactionFeeLamports?: string; accountRentLamports?: string } | null;
  inspection: { ok: boolean; issues: string[]; instructions: { label: string; allowed: boolean }[]; requiredSigners: string[]; sizeBytes: number } | null;
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null } | null;
  keeper: { jupiterSigners: string[]; keeperPresigned: boolean; submission: string };
}

const pctH = (frac: string) => `${(Number(frac) * 100).toFixed(5)}%/h`;
const apr = (frac: string) => `${(Number(frac) * 100 * 8760).toFixed(2)}%/yr`;

function PreparePerp({ markets }: { markets: PerpMarket[] }) {
  const { publicKey } = useWallet();
  const [asset, setAsset] = useState<"SOL" | "ETH" | "BTC">("SOL");
  const [side, setSide] = useState<"long" | "short">("long");
  const [usdc, setUsdc] = useState("10");
  const [lev, setLev] = useState("3");
  const m = markets.find((x) => x.asset === asset);
  const prep = useMutation({
    mutationFn: () =>
      api<Prepared>("/api/v1/perps/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ walletAddress: publicKey!.toBase58(), asset, inputToken: "USDC", inputTokenAmount: String(Math.round(Number(usdc) * 1e6)), side, leverage: lev, maxSlippageBps: "100" }),
      }),
  });
  const d = prep.data?.data;
  return (
    <div className="space-y-2 text-[12px]" data-testid="perps-prepare">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Segmented label="Market" value={asset} onChange={setAsset} options={["SOL", "ETH", "BTC"].map((a) => ({ value: a as "SOL", label: a }))} />
        <Segmented label="Side" value={side} onChange={setSide} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} />
        <label><span className="sr-only">Collateral USDC</span><input aria-label="Collateral (USDC)" className="num h-8 w-full rounded-md border border-line bg-bg px-2" value={usdc} onChange={(e) => setUsdc(e.target.value)} /></label>
        <label><span className="sr-only">Leverage</span><input aria-label="Perp leverage" className="num h-8 w-full rounded-md border border-line bg-bg px-2" value={lev} onChange={(e) => setLev(e.target.value)} /></label>
        <button data-testid="perps-prepare-btn" disabled={!publicKey || prep.isPending || !(Number(usdc) > 0)} onClick={() => prep.mutate()} className="h-8 rounded-md bg-brand px-3 font-semibold text-white disabled:opacity-50">{prep.isPending ? "Preparing…" : "Prepare request"}</button>
      </div>
      {!publicKey && <p className="flex items-center gap-1.5 text-fg-3"><Lock size={12} />Connect a Solana wallet to prepare. Jupiter only builds requests for wallets that hold the collateral on mainnet.</p>}
      {m && <p className="text-[11px] text-fg-3">Keeper deadline {m.maxRequestExecutionSec ?? "?"} s · opening limit {m.openingMaxLeverage}× · base fee {m.baseFeeBps} bps.</p>}
      {prep.error && <p className="text-neg">{(prep.error as ApiError).message}</p>}
      {d && (
        <div className="grid gap-2 rounded-md border border-line p-2.5 md:grid-cols-2" data-testid="perps-prepared">
          <div>
            <div className="mb-1 flex items-center gap-2 font-medium text-fg-2">Jupiter v2 quote <Badge tone="warn">Prepared · not submitted</Badge></div>
            {[["Entry price", fmtUsd(Number(d.quote.entryPriceUsd))], ["Size", fmtUsd(Number(d.quote.sizeUsd))], ["Collateral", fmtUsd(Number(d.quote.collateralUsd))], ["Leverage", `${d.quote.leverage}×`], ["Liquidation price", fmtUsd(Number(d.quote.liquidationPriceUsd))], ["Open fee", fmtUsd(Number(d.quote.openFeeUsd), { dp: 4 })], ["Price impact fee", `${fmtUsd(Number(d.quote.priceImpactFeeUsd), { dp: 4 })} (${d.quote.priceImpactFeeBps} bps)`], ["Position account", shortAddr(d.positionPubkey)]].map(([k, v]) => (
              <div key={k} className="flex justify-between py-0.5"><span className="text-fg-3">{k}</span><span className="num">{v}</span></div>
            ))}
          </div>
          <div>
            <div className="mb-1 font-medium text-fg-2">Inspection & simulation</div>
            {d.inspection && <div className="flex items-center gap-1.5">{d.inspection.ok ? <CheckCircle2 size={12} className="text-pos" /> : <XCircle size={12} className="text-neg" />}Programs: {[...new Set(d.inspection.instructions.map((i) => i.label))].join(", ")}</div>}
            {d.simulation && <div className="flex items-center gap-1.5">{d.simulation.ok ? <CheckCircle2 size={12} className="text-pos" /> : <XCircle size={12} className="text-neg" />}Mainnet simulation {d.simulation.ok ? `ok · ${d.simulation.unitsConsumed ?? "?"} CU` : `failed: ${JSON.stringify(d.simulation.err)}`}</div>}
            <div className="mt-1 text-fg-3">Jupiter co-signers: {d.keeper.jupiterSigners.map((s) => shortAddr(s)).join(", ")} {d.keeper.keeperPresigned ? "(keeper pre-signed)" : ""}</div>
            <p className="mt-1 text-[11px] text-fg-3">{d.keeper.submission}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function JupiterPerpsPanel() {
  const q = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<{ markets: PerpMarket[]; fetchedAt: number }>("/api/v1/perps/markets"), refetchInterval: 60_000 });
  const [costAsset, setCostAsset] = useState<"SOL" | "ETH" | "BTC">("SOL");
  const ms = q.data?.data.markets ?? [];
  return (
    <div className="space-y-3">
      <Panel title="Jupiter Perps · JLP markets" actions={<SourceTag source={q.data?.meta.source} fetchedAt={q.data?.meta.fetchedAt} />}>
        {q.isLoading ? <div className="flex justify-center py-8"><AxiorLoader variant="mark" size={32} /></div> : q.error ? <ErrorNote error={q.error} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[12px]" data-testid="perps-markets">
              <thead className="text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">Market</th><th className="px-3 py-2 text-right font-medium">Mark</th><th className="px-3 py-2 text-right font-medium">Long borrow</th><th className="px-3 py-2 text-right font-medium">Short borrow</th><th className="px-3 py-2 text-right font-medium">Utilization L / S</th><th className="px-3 py-2 text-right font-medium">Base fee</th><th className="px-3 py-2 text-right font-medium">Max lev.</th><th className="px-3 py-2 text-left font-medium">Rate check</th></tr></thead>
              <tbody>
                {ms.map((m) => (
                  <tr key={m.asset} className="border-b border-line/70" data-perp={m.asset}>
                    <td className="px-3 py-2 font-medium">{m.asset}-PERP</td>
                    <td className="num px-3 py-2 text-right">{m.markPrice ? fmtUsd(Number(m.markPrice)) : "—"}</td>
                    <td className="num px-3 py-2 text-right" title={apr(m.longBorrowRatePerHour)}>{pctH(m.longBorrowRatePerHour)}</td>
                    <td className="num px-3 py-2 text-right" title={apr(m.shortBorrowRatePerHour)}>{pctH(m.shortBorrowRatePerHour)}</td>
                    <td className="num px-3 py-2 text-right">{(Number(m.longUtilization) * 100).toFixed(2)}% / {(Number(m.shortUtilization) * 100).toFixed(2)}%</td>
                    <td className="num px-3 py-2 text-right">{(Number(m.baseFeeBps) / 100).toFixed(2)}%</td>
                    <td className="num px-3 py-2 text-right">{m.openingMaxLeverage}×</td>
                    <td className="px-3 py-2"><Badge tone={m.rateCheck === "MATCH" ? "pos" : "warn"} title={m.api ? `API: long ${m.api.longBorrowRatePercent}%/h, short ${m.api.shortBorrowRatePercent}%/h` : "API unavailable"}>{m.rateCheck === "MATCH" ? "On-chain = API" : m.rateCheck === "MISMATCH" ? "Mismatch" : "API down"}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2 text-[11px] text-fg-3">JLP markets charge an hourly borrow fee on the full position size (no funding). Rates are derived from each custody account&apos;s on-chain jump-rate curve and checked against Jupiter&apos;s API. Trades are executed by Jupiter keepers.</p>
          </div>
        )}
      </Panel>
      <Panel title="Prepare a perps request" actions={<Badge tone="warn">Prepare only</Badge>}><div className="p-3"><PreparePerp markets={ms} /></div></Panel>
      <Panel title="Holding cost: spot vs Jupiter Lend vs Jupiter Perps" actions={<Segmented label="Cost asset" value={costAsset} onChange={setCostAsset} options={["SOL", "ETH", "BTC"].map((a) => ({ value: a as "SOL", label: a }))} />}>
        <div className="p-3"><TrueCostPanel key={costAsset} asset={costAsset} /></div>
      </Panel>
    </div>
  );
}
