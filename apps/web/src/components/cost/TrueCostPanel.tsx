"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtUsd } from "@/lib/format";
import { Badge, Segmented } from "@/components/ui";

type Kind = "KNOWN" | "ESTIMATE" | "UNAVAILABLE";
interface Line { key: string; label: string; phase: "ENTRY" | "EXIT"; usd: string | null; kind: Kind; source: string; note?: string }
interface Carry { key: string; label: string; direction: "COST" | "INCOME"; principalUsd: string; rate: string | null; period: { per: string }; kind: Kind; source: string; note?: string }
interface Horizon { days: number; entryUsd: string; exitUsd: string; carryCostUsd: string; carryIncomeUsd: string; totalUsd: string; totalBps: string | null; missing: string[] }
export interface Strategy { id: string; label: string; venue: string; feasible: boolean; infeasibleReason: string | null; notionalUsd: string; capitalUsd: string; liquidationPrice: string | null; entry: Line[]; exit: Line[]; carry: Carry[]; notes: string[]; horizons: Horizon[] }
export interface CostCompare {
  classification: "LIVE_DATA";
  request: { asset: string; side: string; notionalUsd: string; leverage: string };
  markPrice: string;
  strategies: Strategy[];
  ranking: Record<string, { id: string; label: string; totalUsd: string; complete: boolean; deltaVsBestUsd: string }[]>;
  breakEvenHours: { perpVsSpot: string | null; perpVsLend: string | null; lendVsSpot: string | null };
  fetchedAt: number;
  sources: { name: string; ok: boolean }[];
  refinancing: { fromId: string; toId: string; days: number; remainingCurrentFinancingUsd: string; alternativeFinancingUsd: string; closeCostsUsd: string; openCostsUsd: string; uncertaintyBufferUsd: string; benefitUsd: string | null; missing: string[] }[];
  refinancingPolicy: string;
}

function Refinancing({ d, days }: { d: CostCompare; days: number }) {
  const feasible = d.strategies.filter((s) => s.feasible);
  const [from, setFrom] = useState(feasible.find((s) => s.id === "perp")?.id ?? feasible[0]?.id ?? "");
  if (feasible.length < 2) return null;
  const rows = d.refinancing.filter((r) => r.fromId === from && r.days === days);
  const name = (id: string) => d.strategies.find((s) => s.id === id)?.label ?? id;
  return (
    <div className="rounded-md border border-line p-2.5" data-testid="refinancing">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-fg-2">Refinancing check · if you hold via</span>
        <Segmented label="Current route" value={from} onChange={setFrom} options={feasible.map((s) => ({ value: s.id, label: s.venue }))} />
      </div>
      {rows.map((r) => (
        <div key={r.toId} className="flex items-start justify-between gap-2 py-0.5" data-refi={`${r.fromId}-${r.toId}`} title={`Remaining financing ${usd(r.remainingCurrentFinancingUsd, 4)} − alternative ${usd(r.alternativeFinancingUsd, 4)} − close ${usd(r.closeCostsUsd, 4)} − open ${usd(r.openCostsUsd, 4)} − buffer ${usd(r.uncertaintyBufferUsd, 4)}`}>
          <span className="text-fg-3">Move to {name(r.toId)} for the next {days}d</span>
          <span className={`num ${r.benefitUsd == null ? "text-fg-3" : Number(r.benefitUsd) > 0 ? "text-pos" : "text-fg-2"}`}>{r.benefitUsd == null ? "Unavailable" : Number(r.benefitUsd) > 0 ? `saves ~${usd(r.benefitUsd)}` : `costs ~${usd(String(-Number(r.benefitUsd)))} more`}</span>
        </div>
      ))}
      <p className="mt-1 text-[10px] text-fg-3">Benefit = remaining financing − alternative financing − close − open − buffer (10 bps of exposure). {d.refinancingPolicy}</p>
    </div>
  );
}

const KIND_TONE: Record<Kind, "neutral" | "brand" | "warn"> = { KNOWN: "brand", ESTIMATE: "neutral", UNAVAILABLE: "warn" };
const n = (s: string | null | undefined) => (s == null ? null : Number(s));
const signedUsd = (v: number, dp = 2) => (v < 0 ? `−${fmtUsd(-v, { dp })}` : fmtUsd(v, { dp }));
const usd = (s: string | null | undefined, dp = 2) => (s == null ? "—" : signedUsd(Number(s), dp));

function StrategyRow({ s, days }: { s: Strategy; days: number }) {
  const [open, setOpen] = useState(false);
  const h = s.horizons.find((x) => x.days === days);
  const noLiquidation = s.id === "spot" || (s.id === "lend" && Number(s.capitalUsd) === Number(s.notionalUsd));
  const carryNet = h ? Number(h.carryCostUsd) - Number(h.carryIncomeUsd) : null;
  return (
    <>
      <tr className="border-b border-line/70" data-strategy={s.id}>
        <td className="px-2 py-1.5">
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex items-center gap-1 text-left text-fg hover:text-brand-fg">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{s.label}</span>
          </button>
          {!s.feasible && <div className="pl-4 text-[10px] text-warn">{s.infeasibleReason}</div>}
        </td>
        <td className="num px-2 py-1.5 text-right">{usd(s.capitalUsd)}</td>
        <td className="num px-2 py-1.5 text-right">{s.feasible && h ? usd(String(Number(h.entryUsd) + Number(h.exitUsd)), 2) : "—"}</td>
        <td className="num px-2 py-1.5 text-right">{s.feasible && carryNet != null ? signedUsd(carryNet) : "—"}</td>
        <td className="num px-2 py-1.5 text-right font-medium text-fg" data-testid={`cost-total-${s.id}`}>{s.feasible && h ? usd(h.totalUsd) : "—"}{s.feasible && h?.missing.length ? "+" : ""}</td>
        <td className="num px-2 py-1.5 text-right text-fg-3">{s.feasible && h?.totalBps ? `${Number(h.totalBps).toFixed(1)}` : "—"}</td>
        <td className="num px-2 py-1.5 text-right">{!s.feasible ? "—" : s.liquidationPrice ? fmtUsd(Number(s.liquidationPrice)) : noLiquidation ? "None" : "Unavailable"}</td>
      </tr>
      {open && (
        <tr className="border-b border-line/70 bg-bg/60">
          <td colSpan={7} className="px-3 py-2 text-[11px]">
            <div className="grid gap-3 md:grid-cols-2">
              {(["ENTRY", "EXIT"] as const).map((ph) => (
                <div key={ph}>
                  <div className="mb-1 font-medium text-fg-2">{ph === "ENTRY" ? "Entry" : "Exit"}</div>
                  {(ph === "ENTRY" ? s.entry : s.exit).map((l) => (
                    <div key={l.key} className="flex items-start justify-between gap-2 py-0.5" title={`${l.source}${l.note ? ` — ${l.note}` : ""}`}>
                      <span className="text-fg-3">{l.label} <Badge tone={KIND_TONE[l.kind]}>{l.kind.toLowerCase()}</Badge></span>
                      <span className="num text-fg-2">{l.usd == null ? "Unavailable" : signedUsd(Number(l.usd), 4)}</span>
                    </div>
                  ))}
                </div>
              ))}
              <div className="md:col-span-2">
                <div className="mb-1 font-medium text-fg-2">Carry over {days} day{days > 1 ? "s" : ""}</div>
                {s.carry.length === 0 && <div className="text-fg-3">None.</div>}
                {s.carry.map((c) => {
                  const hv = s.horizons.find((x) => x.days === days) as (Horizon & { carry?: { key: string; usd: string | null }[] }) | undefined;
                  const v = hv?.carry?.find((x) => x.key === c.key)?.usd ?? null;
                  return (
                    <div key={c.key} className="flex items-start justify-between gap-2 py-0.5" title={`${c.source}${c.note ? ` — ${c.note}` : ""}`}>
                      <span className="text-fg-3">{c.label} on {fmtUsd(Number(c.principalUsd))} · {c.rate == null ? "rate unavailable" : c.period.per === "HOUR" ? `${(Number(c.rate) * 100).toFixed(5)}%/h` : `${(Number(c.rate) * 100).toFixed(2)}% APR`} <Badge tone={KIND_TONE[c.kind]}>{c.kind.toLowerCase()}</Badge></span>
                      <span className={`num ${c.direction === "INCOME" ? "text-pos" : "text-fg-2"}`}>{v == null ? "Unavailable" : `${c.direction === "INCOME" ? "−" : ""}${fmtUsd(Number(v), { dp: 4 })}`}</span>
                    </div>
                  );
                })}
              </div>
              {s.notes.length > 0 && <ul className="list-disc pl-4 text-fg-3 md:col-span-2">{s.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * True Cost V2 comparison (estimates over live data). Spot vs Jupiter Lend leveraged spot vs
 * Jupiter Perps for the same exposure, projected over 1/7/30/90 days. Nothing here places an order.
 */
export function TrueCostPanel({ asset, defaultNotional = "1000", defaultSide = "long", compact = false }: { asset: "SOL" | "ETH" | "BTC"; defaultNotional?: string; defaultSide?: "long" | "short"; compact?: boolean }) {
  const [notional, setNotional] = useState(defaultNotional);
  const [lev, setLev] = useState("3");
  const [side, setSide] = useState<"long" | "short">(defaultSide);
  const [days, setDays] = useState(7);
  const [req, setReq] = useState<string | null>(null);
  const valid = /^\d+(\.\d{1,2})?$/.test(notional) && Number(notional) > 0 && /^\d+(\.\d{1,2})?$/.test(lev) && Number(lev) >= 1;
  const qs = `asset=${asset}&side=${side}&notionalUsd=${notional}&leverage=${lev}`;
  const q = useQuery({ queryKey: ["cost", req], queryFn: () => api<CostCompare>(`/api/v1/cost/compare?${req}`), enabled: !!req, staleTime: 30_000, retry: false });
  const d = q.data?.data;
  const ranked = d?.ranking[String(days)]?.filter((r) => r.complete) ?? [];
  const best = ranked[0];
  const partial = d?.strategies.some((s) => s.feasible && s.horizons.find((h) => h.days === days)?.missing.length);
  return (
    <div className="space-y-2 text-[12px]" data-testid="true-cost-panel">
      <div className={`grid gap-2 ${compact ? "grid-cols-2" : "grid-cols-2 md:grid-cols-4"}`}>
        <label className="block"><span className="mb-1 block text-[11px] text-fg-3">Exposure (USD)</span><input aria-label="Exposure (USD)" inputMode="decimal" className="num h-8 w-full rounded-md border border-line bg-bg px-2 outline-none focus:border-brand" value={notional} onChange={(e) => setNotional(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block text-[11px] text-fg-3">Leverage</span><input aria-label="Leverage" inputMode="decimal" className="num h-8 w-full rounded-md border border-line bg-bg px-2 outline-none focus:border-brand" value={lev} onChange={(e) => setLev(e.target.value)} /></label>
        <div><span className="mb-1 block text-[11px] text-fg-3">Direction</span><Segmented label="Direction" value={side} onChange={setSide} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} /></div>
        <div className="flex items-end"><button data-testid="cost-compare" disabled={!valid || q.isFetching} onClick={() => (req === qs ? q.refetch() : setReq(qs))} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-brand px-3 font-semibold text-white disabled:opacity-50"><RefreshCw size={12} className={q.isFetching ? "animate-spin" : ""} />{d ? "Refresh" : "Compare costs"}</button></div>
      </div>
      {q.error && <p className="text-neg">{(q.error as ApiError).message}</p>}
      {!d && !q.isFetching && !q.error && <p className="text-[11px] text-fg-3">Compares holding the same {asset} exposure via spot, a Jupiter Lend vault and Jupiter Perps, from live quotes, vault rates and on-chain perps parameters. Estimates only; no order is placed.</p>}
      {d && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented label="Horizon" value={days} onChange={setDays} options={[1, 7, 30, 90].map((x) => ({ value: x, label: `${x}d` }))} />
            <span className="text-[11px] text-fg-3">Mark {fmtUsd(Number(d.markPrice))} · Jupiter Perps oracle · {new Date(d.fetchedAt).toLocaleTimeString()}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[12px]" data-testid="cost-table">
              <thead className="text-fg-3"><tr className="border-b border-line"><th className="px-2 py-1.5 text-left font-medium">Route</th><th className="px-2 py-1.5 text-right font-medium">Capital</th><th className="px-2 py-1.5 text-right font-medium">Entry + exit</th><th className="px-2 py-1.5 text-right font-medium">Carry (net)</th><th className="px-2 py-1.5 text-right font-medium">Total ({days}d)</th><th className="px-2 py-1.5 text-right font-medium">bps</th><th className="px-2 py-1.5 text-right font-medium">Liq. price</th></tr></thead>
              <tbody>{d.strategies.map((s) => <StrategyRow key={s.id} s={s} days={days} />)}</tbody>
            </table>
          </div>
          {best && <p className="text-[11px] text-fg-2" data-testid="cost-best">Lowest estimated {days}-day cost{partial ? " among complete estimates" : ""} is <span className="font-medium text-fg">{best.label}</span> ({usd(best.totalUsd)}).{ranked.slice(1).map((r) => ` ${r.label} costs ${usd(r.deltaVsBestUsd)} more.`).join("")}</p>}
          {partial && <p className="text-[11px] text-warn" data-testid="cost-partial">{!best && "No complete estimate is available for comparison. "}A + marks a partial total. Expand the route to see missing costs.</p>}
          {(d.breakEvenHours.perpVsSpot || d.breakEvenHours.lendVsSpot) && (
            <p className="text-[11px] text-fg-3">Break-even holding time{d.breakEvenHours.perpVsSpot ? ` · perps vs spot ${(n(d.breakEvenHours.perpVsSpot)! / 24).toFixed(1)} days` : ""}{d.breakEvenHours.lendVsSpot ? ` · lend vs spot ${(n(d.breakEvenHours.lendVsSpot)! / 24).toFixed(1)} days` : ""}.</p>
          )}
          <Refinancing d={d} days={days} />
          <p className="text-[10px] text-fg-3">Known = published deterministic charge; estimate = depends on future prices, rates or liquidity; unavailable = no source (never guessed). Rates are held constant over the horizon. Actual costs appear only on settled receipts.</p>
        </>
      )}
    </div>
  );
}
