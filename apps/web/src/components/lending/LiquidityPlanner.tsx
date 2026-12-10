"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { clmmScenario, cpScenario, lpCompare, type LpPoolInput, type LpRow } from "@axior/financial-engine";
import { api } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import { TRADABLE } from "@/lib/assets";
import { Badge, ErrorNote, Panel, SourceTag } from "@/components/ui";

interface Pool extends LpPoolInput { program: string | null; programName: string | null; inverted: boolean; createdAt: string | null; feeNote: string }
interface Resp { base: { id: string; symbol: string; mint: string } | null; quote: { id: string; symbol: string } | null; pools: Pool[]; fetchedAt: number; notes: string[] }

const pct = (f: number | null | undefined, dp = 2) => (f == null || !Number.isFinite(f) ? "—" : `${f > 0 ? "+" : ""}${(f * 100).toFixed(dp)}%`);
const MODEL: Record<string, string> = { CONSTANT_PRODUCT: "Constant product", CLMM: "Concentrated (CLMM)", DLMM: "DLMM bins", UNSUPPORTED: "Unknown" };
const BASES = TRADABLE.filter((a) => !/^usd/i.test(a.symbol) && !a.categories.includes("TOKENIZED_SECURITY"));

function Num({ label, value, onChange, step = 1, min, max, suffix, testId }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; testId?: string }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12px] text-fg-3">{label}
      <span className="flex items-center gap-1"><input type="number" aria-label={label} data-testid={testId} value={value} step={step} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); }} className="num h-7 w-24 rounded border border-line bg-surface px-1.5 text-right text-fg" />{suffix}</span>
    </label>
  );
}

/** Scenario curve: LP vs HODL difference (IL) over end-price changes −60%…+100% for one pool model. */
function Curve({ row, price, range }: { row: LpRow | undefined; price: number | null; range: { lower: number; upper: number } }) {
  if (!row || !row.modeled) return <p className="text-[11px] text-fg-3">Select a modeled pool (constant product or CLMM) to see its curve.</p>;
  const xs = Array.from({ length: 41 }, (_, i) => -0.6 + i * 0.04);
  const ys = xs.map((x) => (row.model === "CLMM" && price ? clmmScenario(1000, price, price * (1 + x), price * (1 + range.lower), price * (1 + range.upper)).il : cpScenario(1000, 1 + x).il));
  const minY = Math.min(...ys, -0.01), W = 320, H = 110;
  const px = (x: number) => ((x + 0.6) / 1.6) * W, py = (y: number) => (y / minY) * (H - 10) + 5;
  return (
    <svg viewBox={`0 0 ${W} ${H + 14}`} className="w-full" role="img" aria-label={`Impermanent loss versus end price change for ${row.name} (${MODEL[row.model]})`} data-testid="lp-curve">
      <line x1={px(0)} x2={px(0)} y1={0} y2={H} className="stroke-line" strokeDasharray="2 2" />
      {row.model === "CLMM" && <><line x1={px(range.lower)} x2={px(range.lower)} y1={0} y2={H} stroke="currentColor" className="text-warn" strokeDasharray="3 2" /><line x1={px(range.upper)} x2={px(range.upper)} y1={0} y2={H} stroke="currentColor" className="text-warn" strokeDasharray="3 2" /></>}
      <polyline fill="none" stroke="currentColor" className="text-brand-fg" strokeWidth={1.5} points={xs.map((x, i) => `${px(x).toFixed(1)},${py(ys[i]!).toFixed(1)}`).join(" ")} />
      <text x={0} y={H + 12} className="fill-fg-3 text-[9px]">−60%</text><text x={px(0) - 6} y={H + 12} className="fill-fg-3 text-[9px]">0</text><text x={W - 30} y={H + 12} className="fill-fg-3 text-[9px]">+100%</text>
      <text x={4} y={H - 2} className="fill-fg-3 text-[9px]">IL {(minY * 100).toFixed(1)}%</text>
    </svg>
  );
}

/** Liquidity Planner (§14): research and simulation only; no liquidity transactions are built. */
export function LiquidityPlanner() {
  const [base, setBase] = useState("sol");
  const [capital, setCapital] = useState(1000);
  const [days, setDays] = useState(30);
  const [chg, setChg] = useState(0);
  const [lo, setLo] = useState(-10);
  const [hi, setHi] = useState(10);
  const [volF, setVolF] = useState(1);
  const [feeAss, setFeeAss] = useState<string>("");
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { const s = new URLSearchParams(window.location.search); const b = s.get("base"); if (b && BASES.some((a) => a.id === b)) setBase(b); const c = Number(s.get("chg")); if (s.get("chg") && Number.isFinite(c)) setChg(c); }, []);
  const q = useQuery({ queryKey: ["lp-pools", base], queryFn: () => api<Resp>(`/api/v1/lp/pools?base=${base}&quote=usdc`), staleTime: 120_000 });
  const pools = q.data?.data.pools ?? [];
  const rows = useMemo(() => lpCompare(pools, { capital, days, priceChange: chg / 100, range: { lower: lo / 100, upper: hi / 100 }, feeOverride: feeAss ? Number(feeAss) / 100 : null, volumeFactor: volF }), [pools, capital, days, chg, lo, hi, feeAss, volF]);
  const selRow = rows.find((r) => r.address === sel) ?? rows.find((r) => r.modeled);
  const selPool = pools.find((p) => p.address === selRow?.address);
  const invalidRange = !(lo < 0 && hi > 0);
  const sym = BASES.find((a) => a.id === base)?.symbol ?? base.toUpperCase();
  return (
    <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px]" data-testid="lp-planner">
      <Panel className="flex min-h-0 flex-col" title={`Liquidity Planner · ${sym}/USDC pools (${pools.length})`} actions={<SourceTag source={q.data ? "CoinGecko onchain + Solana RPC" : undefined} fetchedAt={q.data?.meta.fetchedAt} />}>
        <div className="min-h-0 flex-1 overflow-auto">
          {q.isLoading ? <p className="p-3 text-[12px] text-fg-3">Loading pools…</p> : q.error ? <ErrorNote error={q.error} /> : (
            <table className="w-full min-w-[980px] text-[12px]" data-testid="lp-table">
              <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line">{["Pool", "Model", "Fee (LP share)", "Liquidity", "24h volume", `Fees ${days}d`, "IL", "Net vs HODL", "Range", "Unknowns"].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i < 2 ? "text-left" : "text-right"}`}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => { const p = pools.find((x) => x.address === r.address)!; return (
                  <tr key={r.address} onClick={() => setSel(r.address)} aria-selected={selRow?.address === r.address} className={`cursor-pointer border-b border-line/70 hover:bg-raised ${selRow?.address === r.address ? "bg-brand-soft/40" : ""}`} data-testid="lp-row" data-model={r.model}>
                    <td className="px-3 py-2"><span className="font-medium">{p.programName ?? p.dex ?? "—"}</span> <span className="num text-[10px] text-fg-3">{shortAddr(r.address)}</span></td>
                    <td className="px-3 py-2 text-fg-2">{MODEL[r.model]}</td>
                    <td className="num px-3 py-2 text-right" title={p.fee?.source ?? p.feeNote}>{r.feeRate == null ? "unknown" : `${(r.feeRate * 100).toFixed(3)}%${r.feeAssumed ? " (assumed)" : ""}`}{r.lpShare != null && <span className="text-fg-3"> ({Math.round(r.lpShare * 100)}%)</span>}</td>
                    <td className="num px-3 py-2 text-right">{fmtUsd(p.liquidityUsd, { compact: true })}</td>
                    <td className="num px-3 py-2 text-right">{fmtUsd(p.volume24hUsd == null ? null : p.volume24hUsd * volF, { compact: true })}</td>
                    <td className="num px-3 py-2 text-right" data-testid="lp-fees">{r.fees == null ? "—" : `${fmtUsd(r.fees)}${r.feesUpperBound ? "*" : ""}`}</td>
                    <td className="num px-3 py-2 text-right" data-testid="lp-il">{pct(r.il)}</td>
                    <td className={`num px-3 py-2 text-right ${r.net == null ? "" : r.net >= 0 ? "text-pos" : "text-neg"}`}>{r.net == null ? "—" : fmtUsd(r.net)}</td>
                    <td className="px-3 py-2 text-right text-[11px]">{r.model === "CLMM" ? (r.outOfRange ? <Badge tone="warn">out ({r.outOfRange})</Badge> : "in range") : r.model === "CONSTANT_PRODUCT" ? "full range" : "—"}</td>
                    <td className="px-3 py-2 text-right text-[11px] text-fg-3">{r.unknowns.join("; ") || "—"}</td>
                  </tr>); })}
                {!rows.length && <tr><td colSpan={10} className="px-3 py-6 text-center text-fg-3" data-testid="lp-empty">{q.data?.data.notes[0] ?? "No pools found for this exact pair."}</td></tr>}
              </tbody>
            </table>
          )}
        </div>
        <div className="space-y-1 border-t border-line px-3 py-2 text-[10px] text-fg-3" data-testid="lp-assumptions">
          <p>Fees = 24h volume × fee × LP share × your capital ÷ (pool liquidity + capital) × days{volF !== 1 ? ` × volume factor ${volF}` : ""}. Pool liquidity (TVL) is not active liquidity: concentrated pools earn only while in range and in proportion to liquidity at the active tick, so these figures are scenarios, not expected earnings. *Out of range at the end price: fees shown assume the position stayed in range the whole period (upper bound).</p>
          <p>Fee and LP share are read from each pool&apos;s on-chain account (Orca Whirlpool, Raydium AMM v4/CPMM/CLMM). Meteora and other programs: fee unknown unless you enter an assumption. DLMM bin distributions are not modeled. Values in USDC; no transaction costs or rebalancing included. Research only: AXIOR does not open liquidity positions.</p>
          {(q.data?.data.notes ?? []).map((n) => <p key={n}>{n}</p>)}
        </div>
      </Panel>
      <div className="space-y-3">
        <Panel title="Scenario">
          <div className="space-y-1.5 p-3">
            <label className="flex items-center justify-between gap-2 text-[12px] text-fg-3">Pair
              <select aria-label="Base asset" data-testid="lp-base" value={base} onChange={(e) => { setBase(e.target.value); setSel(null); }} className="h-7 rounded border border-line bg-surface px-1.5 text-fg">{BASES.map((a) => <option key={a.id} value={a.id}>{a.symbol}/USDC</option>)}</select>
            </label>
            <Num label="Capital (USDC)" value={capital} onChange={setCapital} step={100} min={1} testId="lp-capital" />
            <Num label="Period" value={days} onChange={(v) => setDays(Math.max(1, Math.min(365, v)))} suffix="days" min={1} max={365} />
            <Num label="End price change" value={chg} onChange={(v) => setChg(Math.max(-95, Math.min(500, v)))} suffix="%" testId="lp-change" />
            <Num label="CLMM range lower" value={lo} onChange={setLo} suffix="%" />
            <Num label="CLMM range upper" value={hi} onChange={setHi} suffix="%" />
            <Num label="Volume factor (sensitivity)" value={volF} onChange={(v) => setVolF(Math.max(0, v))} step={0.25} />
            <label className="flex items-center justify-between gap-2 text-[12px] text-fg-3">Fee assumption (unknown-fee pools)
              <span className="flex items-center gap-1"><input aria-label="Fee assumption" value={feeAss} onChange={(e) => setFeeAss(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="none" className="num h-7 w-24 rounded border border-line bg-surface px-1.5 text-right text-fg" />%</span>
            </label>
            {invalidRange && <p className="text-[11px] text-neg">The range must contain the entry price (lower &lt; 0% &lt; upper).</p>}
          </div>
        </Panel>
        <Panel title={selRow ? `Curve · ${selPool?.programName ?? selRow.dex ?? ""}` : "Curve"}>
          <div className="p-3">
            {!invalidRange && <Curve row={selRow} price={selPool?.price ?? null} range={{ lower: lo / 100, upper: hi / 100 }} />}
            {selRow?.modeled && selPool?.price ? <p className="mt-1 text-[11px] text-fg-3">Entry {selPool.price.toPrecision(6)} USDC per {sym}{selRow.model === "CLMM" ? `; range ${(selPool.price * (1 + lo / 100)).toPrecision(5)}–${(selPool.price * (1 + hi / 100)).toPrecision(5)}` : ""}. Fee sensitivity ({days}d): {[0.5, 1, 2].map((k) => { const f = lpCompare([selPool], { capital, days, priceChange: chg / 100, range: { lower: lo / 100, upper: hi / 100 }, feeOverride: feeAss ? Number(feeAss) / 100 : null, volumeFactor: k })[0]!.fees; return `${k}× volume ${f == null ? "—" : fmtUsd(f)}`; }).join(" · ")}.</p> : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
