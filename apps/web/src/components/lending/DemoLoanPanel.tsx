"use client";
import { useState } from "react";
import { Dec } from "@axior/financial-engine";
import { closeLoan, leveragedBuy, loanHealthFactor, loanLiquidationPrice, openLoan, repayLoan, type LoanMarketSnapshot } from "@axior/paper-trading";
import type { BorrowMarket } from "@axior/lending";
import { TRADABLE, DEMO_ASSUMPTIONS } from "@/lib/assets";
import { useTradablePrices } from "@/lib/hooks";
import { useApp } from "@/store/app";
import { fmtUsd } from "@/lib/format";
import { Badge, Panel, Segmented } from "@/components/ui";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const cid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const num = (s: string) => /^\d*\.?\d+$/.test(s.trim());

/** Simulated borrowing / leveraged spot in the demo account, with this market's live parameters as a snapshot. PAPER only. */
export function DemoLoanPanel({ m }: { m: BorrowMarket }) {
  const asset = TRADABLE.find((a) => a.mint === m.collateral.mint);
  const prices = useTradablePrices();
  const demo = useApp((s) => s.demo);
  const updateDemo = useApp((s) => s.updateDemo);
  const [op, setOp] = useState<"lever" | "borrow">("lever");
  const [equity, setEquity] = useState("1000");
  const [lev, setLev] = useState("2");
  const [colQty, setColQty] = useState("1");
  const [borrow, setBorrow] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!asset || m.debt.mint !== USDC_MINT) return null;
  if (m.rateKind !== "APR" || m.borrowRate == null || m.liquidationThreshold == null) {
    return <Panel title="Simulate in demo account"><p className="p-3 text-[12px] text-fg-3">Demo simulation needs an APR borrow rate and a published liquidation threshold; this market does not provide both.</p></Panel>;
  }
  const p = asset.coingeckoId ? prices.data?.data[asset.coingeckoId] : undefined;
  const market: LoanMarketSnapshot = { source: `${m.venue} ${m.venue === "jupiter-lend" ? `vault #${m.id}` : m.id} snapshot`, maxLtv: String(m.maxLtv), liquidationThreshold: String(m.liquidationThreshold), borrowApr: String(m.borrowRate), supplyApr: m.collateralSupplyApr ? String(m.collateralSupplyApr) : null, snapshotAt: Date.now() };
  const tick = p?.usd && p.lastUpdatedAt ? { assetId: asset.id, price: String(p.usd), observedAt: Date.now(), source: "coingecko:simple/price" } : null;
  const run = (f: () => void, ok: string) => {
    try {
      f();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  const loans = (demo?.loans ?? []).filter((l) => l.status === "OPEN" && l.collateralAssetId === asset.id);
  const free = demo?.spot[asset.id] ? Dec.from(demo.spot[asset.id]!.quantity).sub(Dec.from(demo.spot[asset.id]!.reservedQty)) : Dec.ZERO;
  return (
    <Panel title="Simulate in demo account" actions={<Badge tone="mint">Paper · virtual USDC</Badge>}>
      <div className="space-y-2 p-3 text-[12px]" data-testid="demo-loan">
        <Segmented label="Demo operation" value={op} onChange={setOp} options={[{ value: "lever", label: "Leveraged buy" }, { value: "borrow", label: "Borrow against holding" }]} />
        {op === "lever" ? (
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-fg-3">Own USDC<input aria-label="Demo equity" value={equity} onChange={(e) => setEquity(e.target.value)} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-fg" /></label>
            <label className="text-[11px] text-fg-3">Leverage<input aria-label="Demo leverage" value={lev} onChange={(e) => setLev(e.target.value)} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-fg" /></label>
            <div className="flex items-end"><button data-testid="demo-lever" disabled={!tick || !num(equity) || !num(lev)} onClick={() => run(() => updateDemo((a) => leveragedBuy(a, { clientOrderId: cid(), assetId: asset.id, symbol: asset.symbol, equityUsd: equity, leverage: lev, tick: tick!, feeBps: DEMO_ASSUMPTIONS.spotFeeBps, slippageBps: DEMO_ASSUMPTIONS.spotSlippageBps, market }, Date.now())), `Opened ${lev}× ${asset.symbol} in the demo account`)} className="h-8 w-full rounded-md bg-brand font-semibold text-white disabled:opacity-50">Simulate</button></div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[11px] text-fg-3">{asset.symbol} (free {free.toString(4)})<input aria-label="Demo collateral" value={colQty} onChange={(e) => setColQty(e.target.value)} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-fg" /></label>
            <label className="text-[11px] text-fg-3">Borrow USDC<input aria-label="Demo borrow" value={borrow} onChange={(e) => setBorrow(e.target.value)} className="num mt-0.5 h-8 w-full rounded-md border border-line bg-surface px-2 text-fg" /></label>
            <div className="flex items-end"><button data-testid="demo-borrow" disabled={!tick || !num(colQty) || !num(borrow || "0")} onClick={() => run(() => updateDemo((a) => openLoan(a, { clientOrderId: cid(), collateralAssetId: asset.id, collateralSymbol: asset.symbol, collateralQty: colQty, borrowUsd: borrow || "0", tick: tick!, market }, Date.now())), "Demo loan opened")} className="h-8 w-full rounded-md bg-brand font-semibold text-white disabled:opacity-50">Simulate</button></div>
          </div>
        )}
        {!tick && <p className="text-fg-3">Waiting for a CoinGecko price for {asset.symbol}.</p>}
        {msg && <p className={msg.ok ? "text-pos" : "text-neg"} role="status">{msg.text}</p>}
        {loans.length > 0 && (
          <table className="w-full text-[11px]" data-testid="demo-loans">
            <thead className="text-fg-3"><tr><th className="py-1 text-left font-medium">Loan</th><th className="text-right font-medium">Collateral</th><th className="text-right font-medium">Debt</th><th className="text-right font-medium">Health</th><th className="text-right font-medium">Liq. price</th><th /></tr></thead>
            <tbody>
              {loans.map((l) => {
                const hf = tick ? loanHealthFactor(l, Dec.from(tick.price)) : null;
                const lp = loanLiquidationPrice(l);
                return (
                  <tr key={l.id} className="border-t border-line/70">
                    <td className="py-1">{l.id}</td>
                    <td className="num text-right">{Dec.from(l.collateralQty).toString(4)} {l.collateralSymbol}</td>
                    <td className="num text-right">{fmtUsd(Number(l.debtUsd), { dp: 2 })}</td>
                    <td className="num text-right">{hf ? hf.toString(2) : "—"}</td>
                    <td className="num text-right">{lp ? fmtUsd(lp.toNumber()) : "—"}</td>
                    <td className="space-x-2 text-right">
                      <button className="text-brand-fg" onClick={() => run(() => updateDemo((a) => repayLoan(a, l.id, Dec.min(Dec.from(l.debtUsd), Dec.from(a.cash)).toString(6), Date.now())), "Repaid from demo cash")}>Repay</button>
                      <button className="text-brand-fg" onClick={() => run(() => updateDemo((a) => closeLoan(a, l.id, Date.now())), "Loan closed; collateral returned")}>Close</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="text-[10px] text-fg-3">Uses this market&apos;s max LTV, liquidation LTV, borrow APR and collateral APR as a snapshot. Simple interest, continuous accrual, 1% liquidation penalty: AXIOR simulation assumptions (docs/DEMO.md). Never touches a wallet.</p>
      </div>
    </Panel>
  );
}
