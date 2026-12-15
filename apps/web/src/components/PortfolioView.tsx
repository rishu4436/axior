"use client";
import { paperPrices } from "./futures/paper";
import { useNow as useValuationTime } from "@/lib/hooks";
import { useEffect } from "react";
import Link from "next/link";
import { Dec, tradeStats } from "@axior/financial-engine";
import { valueAccount } from "@axior/paper-trading";
import { useApp } from "@/store/app";
import { marksFrom, useHydrated, useTradablePrices } from "@/lib/hooks";
import { changeClass, fmtPct, fmtUsd } from "@/lib/format";
import { Panel, EmptyState, Badge } from "@/components/ui";
import { LiveWalletTable } from "@/components/trade/BottomDrawer";
import { TrueCostPanel } from "@/components/cost/TrueCostPanel";
import { PortfolioIntel } from "@/components/intel/PortfolioIntel";
import { Journal } from "@/components/portfolio/Journal";

function Kpi({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
      <div className="text-[11px] text-fg-3">{k}</div>
      <div className={`num mt-1 text-[18px] font-semibold ${tone ?? ""}`}>{v}</div>
      {sub && <div className="mt-0.5 text-[11px] text-fg-3">{sub}</div>}
    </div>
  );
}

export function PortfolioView() {
  const hydrated = useHydrated();
  const demo = useApp((s) => s.demo);
  const ensureDemo = useApp((s) => s.ensureDemo);
  const prices = useTradablePrices();
  useEffect(() => { if (hydrated) ensureDemo(); }, [hydrated, ensureDemo]);
  const marks = marksFrom(paperPrices(prices.data), useValuationTime(5000));
  if (!hydrated || !demo) return <div className="p-6 text-fg-3">Loading portfolio…</div>;
  const v = valueAccount(demo, marks);
  const init = Dec.from(demo.initialBalance);
  const complete = !v.spotUnpriced.length;
  const ret = v.equity.sub(init).div(init).mul("100");
  const stats = tradeStats(demo.fills.filter((f) => f.realizedPnl).map((f) => Dec.from(f.realizedPnl!)));
  const holdings = Object.values(demo.spot).filter((h) => !Dec.from(h.quantity).isZero());
  const alloc = [
    { label: "Cash", usd: v.cash.add(v.reservedCash).toNumber() },
    ...holdings.map((h) => ({ label: h.symbol, usd: marks[h.assetId] ? Dec.from(h.quantity).mul(marks[h.assetId]!).toNumber() : 0 })),
    ...(v.perpMargin.isPositive() ? [{ label: "Perp margin + uPnL", usd: v.perpMargin.add(v.perpUnrealized).toNumber() }] : []),
  ].filter((a) => a.usd > 0);
  const total = alloc.reduce((s, a) => s + a.usd, 0) || 1;
  const costHolding = holdings.find((h) => h.symbol === "SOL" && marks[h.assetId]);
  const costNotional = costHolding ? Dec.from(costHolding.quantity).mul(marks[costHolding.assetId]!).toString(2) : "1000";
  const colors = ["var(--brand)", "var(--mint)", "#E9B44C", "#A78BFA", "#F472B6", "#60A5FA", "#F97316"];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 lg:p-6">
      <div className="flex items-end justify-between">
        <div><h1 className="text-[16px] font-semibold">Portfolio</h1><p className="text-[12px] text-fg-3">Demo account performance and your connected Solana wallet, kept separate.</p></div>
        <Link href="/trade/sol" className="rounded-md bg-brand px-3 py-1.5 text-[12px] font-semibold text-white">Open terminal</Link>
      </div>
      <section aria-label="Demo account">
        <div className="mb-2 flex items-center gap-2"><h2 className="text-[13px] font-semibold">Demo account</h2><Badge tone="mint">Virtual USDC</Badge></div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi k="Equity" v={complete ? fmtUsd(v.equity.toNumber()) : "Incomplete"} sub={`Started with ${fmtUsd(init.toNumber())}`} />
          <Kpi k="Total return" v={complete ? fmtPct(ret.toNumber()) : "—"} tone={complete ? changeClass(ret.toNumber()) : "text-fg-3"} sub={complete?"Marked to CoinGecko prices":"Waiting for fresh prices"} />
          <Kpi k="Realized PnL" v={fmtUsd(stats.netPnl.toNumber())} tone={changeClass(stats.netPnl.toNumber())} sub={`${stats.trades} closing trade${stats.trades === 1 ? "" : "s"}`} />
          <Kpi k="Win rate" v={stats.winRate ? fmtPct(stats.winRate.mul("100").toNumber(), 1, false) : "—"} sub={stats.profitFactor ? `Profit factor ${stats.profitFactor.toString(2)}` : "Needs closing trades"} />
          <Kpi k="Fees paid" v={fmtUsd(v.feesPaid.toNumber())} />
          <Kpi k="Unrealized (perps)" v={fmtUsd(v.perpUnrealized.toNumber())} tone={changeClass(v.perpUnrealized.toNumber())} />
          <Kpi k="Available cash" v={fmtUsd(v.cash.toNumber())} sub={`Reserved ${fmtUsd(v.reservedCash.toNumber())}`} />
          <Kpi k="Max drawdown" v="Not tracked yet" sub="Needs an equity snapshot history" />
          <Kpi k="Simulated loans (net)" v={fmtUsd(v.loanCollateral.sub(v.loanDebt).toNumber())} sub={`Collateral ${fmtUsd(v.loanCollateral.toNumber())} · debt ${fmtUsd(v.loanDebt.toNumber())}`} />
          <Kpi k="Perp borrow fees accrued" v={fmtUsd(demo.perps.reduce((s, p) => s + Number(p.borrowFeesAccrued ?? "0"), 0), { dp: 4 })} sub="Jupiter Perps live hourly rate" />
        </div>
        {v.spotUnpriced.length > 0 && <p className="mt-2 text-[12px] text-warn">Totals paused · unpriced holdings: {v.spotUnpriced.join(", ")}</p>}
        {complete && <Panel title="Allocation" className="mt-3">
          <div className="p-3">
            <div className="flex h-3 overflow-hidden rounded-full bg-raised" role="img" aria-label="Allocation bar">
              {alloc.map((a, i) => <div key={a.label} style={{ width: `${(a.usd / total) * 100}%`, background: colors[i % colors.length] }} title={`${a.label} ${fmtUsd(a.usd)}`} />)}
            </div>
            <ul className="mt-3 grid grid-cols-2 gap-2 text-[12px] md:grid-cols-4">
              {alloc.map((a, i) => <li key={a.label} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: colors[i % colors.length] }} />{a.label}<span className="num ml-auto text-fg-3">{((a.usd / total) * 100).toFixed(1)}%</span></li>)}
            </ul>
          </div>
        </Panel>}
        <Panel title="Holding cost projections" className="mt-3">
          <div className="p-3">
            <p className="mb-2 text-[11px] text-fg-3">{costHolding ? `Your demo SOL position (${fmtUsd(Number(costNotional))}) priced as spot, a Jupiter Lend vault and Jupiter Perps over 1–90 days.` : holdings.some(h=>h.symbol==="SOL") ? "SOL position unpriced. Example uses $1,000." : "No SOL holding yet. Example uses $1,000."} Estimates from live data, separate from the demo ledger.</p>
            <TrueCostPanel asset="SOL" defaultNotional={costNotional} />
          </div>
        </Panel>
      </section>
      <section aria-label="Connected wallet">
        <div className="mb-2 flex items-center gap-2"><h2 className="text-[13px] font-semibold">Connected wallet</h2><Badge tone="brand">Read-only · mainnet</Badge></div>
        <Panel><LiveWalletTable /></Panel>
        <div className="mt-3"><PortfolioIntel /></div>
      </section>
      <section aria-label="Journal" id="journal" className="scroll-mt-16">
        <Journal />
      </section>
      {demo.fills.length === 0 && <EmptyState title="No demo trades yet" body="Your demo performance appears here after your first fill." action={<Link className="text-brand-fg" href="/trade/sol">Place a demo trade</Link>} />}
    </div>
  );
}
