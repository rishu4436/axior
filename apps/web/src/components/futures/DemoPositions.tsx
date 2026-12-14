"use client";

import { useState } from "react";
import Link from "next/link";
import { Layers3 } from "lucide-react";
import { Dec, perpPnl } from "@axior/financial-engine";
import { perpLiquidationPrice, type DemoAccount } from "@axior/paper-trading";
import { changeClass, fmtUsd } from "@/lib/format";
import type { PriceMap } from "@/lib/types";
import { usePaperExit } from "./usePaperExit";
import { FUTURES_CONTRACTS, type PerpMarket } from "./contracts";
import { paperTick } from "./paper";

type Props = { account: DemoAccount; prices?: PriceMap; markets: PerpMarket[]; now: number };

export function DemoPositions({ account, prices, markets, now }: Props) {
  const [history, setHistory] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const closePaper = usePaperExit();
  const open = account.perps.filter((p) => p.status === "OPEN");
  const closed = account.perps.filter((p) => p.status !== "OPEN");
  const rows = (history ? closed : open).reverse();

  return (
    <section className="min-w-0 rounded-lg border border-line bg-surface" aria-label="Demo futures positions" data-testid="futures-positions">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-4 text-[12px] font-medium">
        {[false, true].map((past) => (
          <button key={String(past)} className={`flex items-center gap-2 border-b-2 py-3 ${past === history ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg-2"}`}
            onClick={() => { setHistory(past); setMessage(null); }} aria-pressed={history === past}>
            {past ? "History" : "Open positions"}
            <span className="num rounded bg-raised px-1.5 text-[11px] text-fg-2">{past ? closed.length : open.length}</span>
          </button>
        ))}
        <span className="ml-auto hidden text-[11px] font-normal text-fg-3 sm:inline">Demo account · All markets</span>
      </div>
      {message && <p className="border-b border-line px-4 py-2 text-[12px] text-fg-2" role="status">{message}</p>}
      {rows.length === 0 && (
        <div className="flex items-center justify-center gap-2 px-3 py-8 text-[12px] text-fg-3">
          <Layers3 size={16} aria-hidden />{history ? "No closed demo positions yet." : "No open demo positions."}
        </div>
      )}
      {rows.map((p) => {
        const contract = FUTURES_CONTRACTS.find((c) => c.id === p.assetId);
        const price = contract && prices?.[contract.coingeckoId];
        const tick = contract && paperTick(contract, price, now);
        const market = markets.find((m) => m.asset === contract?.symbol);
        const pnl = history ? (p.realizedPnl == null ? null : Number(p.realizedPnl))
          : tick ? perpPnl(p.side, Dec.from(p.size), Dec.from(p.entryPrice), Dec.from(tick.price)).add(p.fundingAccrued).sub(p.feesPaid).toNumber() : null;
        const close = () => {
          if (!contract) return;
          try {
            closePaper(p.id, contract);
            setMessage(`Closed ${p.symbol}-PERP in Demo. See History for net P&L.`);
          } catch (err) {
            setMessage((err as Error).message);
          }
        };
        return (
          <div key={p.id} data-position={p.assetId} className="grid grid-cols-3 items-center gap-3 border-b border-line px-4 py-3 text-[11px] last:border-0 sm:grid-cols-4 xl:grid-cols-[1.1fr_1fr_1fr_1fr_1fr_1fr_1fr_auto]">
            <div className="col-span-2 sm:col-span-1">
              <Link href={`/futures?market=${p.symbol}`} scroll={false} className="text-[13px] font-semibold text-fg hover:text-brand-fg">{p.symbol}-PERP</Link>
              <p className={p.side === "LONG" ? "text-pos" : "text-neg"}>{p.side === "LONG" ? "Long" : "Short"} · {p.leverage}×</p>
            </div>
            <Cell name="Margin" value={fmtUsd(Number(p.collateral))} />
            <Cell name="Entry" value={fmtUsd(Number(p.entryPrice), { dp: 4 })} />
            <Cell name={history ? "Exit" : "Demo mark"} value={fmtUsd(history ? p.exitPrice ? Number(p.exitPrice) : null : tick ? Number(tick.price) : null)} />
            <Cell name={history ? "Fees paid" : "Est. liquidation"} value={history ? fmtUsd(Number(p.feesPaid), { dp: 4 }) : fmtUsd(perpLiquidationPrice(p)?.toNumber())} />
            <Cell name="Borrow paid" value={fmtUsd(Number(p.borrowFeesAccrued ?? "0"), { dp: 5 })} />
            <Cell name={history ? "Net P&L" : "P&L before exit"} value={fmtUsd(pnl, { dp: 4 })} tone={changeClass(pnl)} />
            {history ? <span className={p.status === "LIQUIDATED" ? "text-neg" : "text-fg-3"}>{p.status === "LIQUIDATED" ? "Liquidated" : "Closed"}</span>
              : <button disabled={!tick} aria-label={`Close ${p.symbol} ${p.side.toLowerCase()} demo position`} onClick={close} className="rounded-md border border-line-strong px-3 py-2 font-medium text-fg-2 hover:bg-raised disabled:opacity-50">Close</button>}
            {!history && (p.stopLoss || p.takeProfit || !tick || !market) && (
              <div className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-fg-3">
                {p.takeProfit && <span>Take profit <span className="num text-pos">{fmtUsd(Number(p.takeProfit), { dp: 4 })}</span></span>}
                {p.stopLoss && <span>Stop loss <span className="num text-neg">{fmtUsd(Number(p.stopLoss), { dp: 4 })}</span></span>}
                {!tick && <span className="text-warn">Waiting for a fresh CoinGecko price to close.</span>}
                {!market && <span className="text-warn">Borrow rate unavailable. Costs may be incomplete.</span>}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Cell({ name, value, tone = "text-fg" }: { name: string; value: string; tone?: string }) {
  return <div className="min-w-0"><div className="text-fg-3">{name}</div><div className={`num mt-0.5 break-words text-[12px] ${tone}`}>{value}</div></div>;
}
