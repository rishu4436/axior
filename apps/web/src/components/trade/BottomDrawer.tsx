"use client";
import type { AssetRecord } from "@axior/asset-registry";
import { MarketDesk, TradeTape } from "./MarketDesk";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { Dec, perpPnl } from "@axior/financial-engine";
import { cancelOrder, perpLiquidationPrice, type DemoAccount } from "@axior/paper-trading";
import { api, type ApiOk } from "@/lib/api";
import { useApp } from "@/store/app";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import type { PriceMap } from "@/lib/types";
import { FUTURES_CONTRACTS, type PerpSnapshot } from "@/components/futures/contracts";
import { paperMarkets, paperPrices, paperTick } from "@/components/futures/paper";
import { usePaperExit } from "@/components/futures/usePaperExit";
import { EmptyState, Badge, ErrorNote } from "@/components/ui";
import { PaperReport } from "./ExecutionReport";

const TABS = ["Positions", "Open orders", "Fills", "Ledger", "Trades", "Market"] as const;
const th = "px-3 py-1.5 text-left font-medium text-fg-3";
const td = "px-3 py-1.5";
const t = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const n = (s: string, dp = 4) => Dec.from(s).toString(dp);

export interface WalletHolding { mint: string; native: boolean; uiAmountString: string; assetId: string | null; symbol: string | null; verified: boolean; coingeckoId: string | null }

export function LiveWalletTable() {
  const { publicKey } = useWallet();
  const addr = publicKey?.toBase58();
  const q = useQuery({ queryKey: ["balances", addr], queryFn: () => api<{ holdings: WalletHolding[]; unverifiedCount: number }>(`/api/v1/wallet/${addr}/balances`), enabled: !!addr, refetchInterval: 60_000 });
  if (!addr) return <EmptyState title="No wallet connected" body="Connect a Solana wallet to see its real balances here (read-only). EVM addresses are not used for Solana trading." />;
  if (q.isLoading) return <p className="p-3 text-fg-3">Reading balances from Solana mainnet…</p>;
  if (q.error) return <ErrorNote error={q.error} />;
  const rows = q.data!.data.holdings.filter((h) => h.native || Number(h.uiAmountString) > 0);
  return (
    <table className="w-full text-[12px]">
      <thead><tr className="border-b border-line"><th className={th}>Token</th><th className={th}>Mint</th><th className={`${th} text-right`}>Balance</th><th className={th}>Registry</th></tr></thead>
      <tbody>
        {rows.map((h) => (
          <tr key={h.mint + h.native} className="border-b border-line/60">
            <td className={td}>{h.native ? "SOL (native)" : h.symbol ?? "Unknown token"}</td>
            <td className={`${td} num text-fg-3`}>{shortAddr(h.mint)}</td>
            <td className={`${td} num text-right`}>{h.uiAmountString}</td>
            <td className={td}>{h.verified ? <Badge tone="pos">Verified</Badge> : <Badge tone="warn">Unverified mint</Badge>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Positions({ demo, marks, prices }: { demo: DemoAccount; marks: Record<string, string | undefined>; prices?: ApiOk<PriceMap> }) {
  const closePaper = usePaperExit();
  const now = useNow(5_000);
  const quotes = paperPrices(prices);
  // DemoPriceEngine owns the poll. Observe the same cache without starting another network request.
  const venue = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<PerpSnapshot>("/api/v1/perps/markets"), enabled: false });
  const markets = paperMarkets(venue.data, now);
  const [err, setErr] = useState<string | null>(null);
  const spot = Object.values(demo.spot).filter((h) => !Dec.from(h.quantity).isZero());
  const perps = demo.perps.filter((p) => p.status === "OPEN");
  if (!spot.length && !perps.length) return <EmptyState title="No open demo positions" body="Place a demo order to see positions, PnL and liquidation estimates here." />;
  return (
    <>
      {err && <p className="px-3 py-1 text-[12px] text-neg">{err}</p>}
      <table className="w-full min-w-[760px] text-[12px]">
        <thead><tr className="border-b border-line"><th className={th}>Instrument</th><th className={`${th} text-right`}>Size</th><th className={`${th} text-right`}>Entry / avg</th><th className={`${th} text-right`}>Mark</th><th className={`${th} text-right`}>Value</th><th className={`${th} text-right`}>Unrealized PnL</th><th className={`${th} text-right`}>Liq. est.</th><th className={th} /></tr></thead>
        <tbody>
          {spot.map((h) => {
            const q = Dec.from(h.quantity);
            const avg = Dec.from(h.costBasis).div(q);
            const m = marks[h.assetId];
            const pnl = m ? q.mul(m).sub(Dec.from(h.costBasis)) : null;
            return (
              <tr key={h.assetId} className="border-b border-line/60">
                <td className={td}>{h.symbol} <Badge>Spot</Badge></td>
                <td className={`${td} num text-right`}>{q.toString(6)}</td>
                <td className={`${td} num text-right`}>{fmtUsd(avg.toNumber())}</td>
                <td className={`${td} num text-right`}>{m ? fmtUsd(Number(m)) : "Unpriced"}</td>
                <td className={`${td} num text-right`}>{m ? fmtUsd(q.mul(m).toNumber()) : "—"}</td>
                <td className={`${td} num text-right ${pnl == null ? "" : pnl.isNegative() ? "text-neg" : "text-pos"}`}>{pnl ? fmtUsd(pnl.toNumber()) : "—"}</td>
                <td className={`${td} num text-right text-fg-3`}>n/a</td>
                <td className={td} />
              </tr>
            );
          })}
          {perps.map((p) => {
            const contract = FUTURES_CONTRACTS.find((c) => c.id === p.assetId);
            const m = contract && paperTick(contract, quotes?.[contract.coingeckoId], now)?.price;
            const market = markets.find((v) => v.asset === contract?.symbol);
            const pnl = m ? perpPnl(p.side, Dec.from(p.size), Dec.from(p.entryPrice), Dec.from(m)).add(p.fundingAccrued).sub(p.feesPaid) : null;
            const liq = perpLiquidationPrice(p);
            const close = () => {
              if (!contract) return;
              setErr(null);
              try { closePaper(p.id, contract); } catch (e) { setErr((e as Error).message); }
            };
            return (
              <tr key={p.id} className="border-b border-line/60">
                <td className={td}>{p.symbol}-PERP <Badge tone={p.side === "LONG" ? "pos" : "neg"}>{p.side} {Dec.from(p.leverage).toString(0)}x</Badge>{p.takeProfit && <span className="ml-1 text-[10px] text-fg-3">TP {fmtUsd(Number(p.takeProfit))}</span>}{p.stopLoss && <span className="ml-1 text-[10px] text-fg-3">SL {fmtUsd(Number(p.stopLoss))}</span>}</td>
                <td className={`${td} num text-right`}>{n(p.size, 6)}</td>
                <td className={`${td} num text-right`}>{fmtUsd(Number(p.entryPrice))}</td>
                <td className={`${td} num text-right`}>{m ? fmtUsd(Number(m)) : "Unpriced"}</td>
                <td className={`${td} num text-right`}>{fmtUsd(Number(p.collateral))} margin</td>
                <td className={`${td} num text-right ${pnl == null ? "" : pnl.isNegative() ? "text-neg" : "text-pos"}`}>{pnl ? fmtUsd(pnl.toNumber()) : "—"}</td>
                <td className={`${td} num text-right text-warn`}>{liq ? fmtUsd(liq.toNumber()) : "—"}</td>
                <td className={`${td} text-right`}>
                  <button disabled={!m} onClick={close} className="rounded border border-line px-2 py-0.5 text-[11px] hover:bg-hover disabled:opacity-40">Close</button>
                  {!m ? <p className="text-[10px] text-warn">Waiting for a fresh mark</p> : !market && <p className="text-[10px] text-warn">Borrow rate unavailable</p>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function BottomDrawer({ marks, prices,asset }: {asset:AssetRecord; marks: Record<string, string | undefined>; prices?: ApiOk<PriceMap> }) {
  const mode = useApp((s) => s.mode);
  const demo = useApp((s) => s.demo);
  const updateDemo = useApp((s) => s.updateDemo);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Positions");
  const detail=tab==="Market"?<MarketDesk asset={asset}/>:tab==="Trades"?<TradeTape asset={asset}/>:null;
  if (mode === "live") {
    return (
      <div className="flex h-full flex-col">
        <div role="tablist" aria-label="Live market" className="flex h-9 items-center gap-2 border-b border-line px-3 text-xs">
          <button role="tab" aria-selected={!detail} onClick={()=>setTab("Positions")}>Wallet balances</button>
          <button role="tab" aria-selected={tab==="Trades"} onClick={()=>setTab("Trades")}>Trades</button>
          <button role="tab" aria-selected={tab==="Market"} onClick={()=>setTab("Market")}>Market</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{detail??<LiveWalletTable />}</div>
      </div>
    );
  }
  const open = demo?.orders.filter((o) => o.status === "OPEN") ?? [];
  const counts: Record<string, number> = { Positions: demo ? Object.values(demo.spot).filter((h) => !Dec.from(h.quantity).isZero()).length + demo.perps.filter((p) => p.status === "OPEN").length : 0, "Open orders": open.length, Fills: demo?.fills.length ?? 0, Ledger: demo?.ledger.length ?? 0 };
  return (
    <div className="flex h-full flex-col">
      <div role="tablist" aria-label="Account" className="flex h-9 items-center gap-1 border-b border-line px-2">
        {TABS.map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={`rounded px-2 py-1 text-[12px] ${tab === x ? "bg-raised text-fg" : "text-fg-3 hover:text-fg-2"}`}>{x}{counts[x] ? <span className="num ml-1 text-fg-3">{counts[x]}</span> : null}</button>
        ))}
        <span className="ml-auto text-[11px] text-fg-3">Demo account · virtual USDC</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {detail ? detail : !demo ? <EmptyState title="Demo account not created yet" /> : tab === "Positions" ? <Positions demo={demo} marks={marks} prices={prices} /> : tab === "Open orders" ? (
          open.length === 0 ? <EmptyState title="No open demo orders" /> : (
            <table className="w-full text-[12px]"><thead><tr className="border-b border-line"><th className={th}>Placed</th><th className={th}>Market</th><th className={th}>Side</th><th className={`${th} text-right`}>Qty</th><th className={`${th} text-right`}>Limit</th><th className={`${th} text-right`}>Mark</th><th className={th} /></tr></thead>
              <tbody>{open.map((o) => (
                <tr key={o.id} className="border-b border-line/60"><td className={`${td} num text-fg-3`}>{t(o.createdAt)}</td><td className={td}>{o.symbol}/USDC</td><td className={`${td} ${o.side === "BUY" ? "text-pos" : "text-neg"}`}>{o.side} limit</td><td className={`${td} num text-right`}>{n(o.quantity, 6)}</td><td className={`${td} num text-right`}>{fmtUsd(Number(o.limitPrice))}</td><td className={`${td} num text-right`}>{marks[o.assetId] ? fmtUsd(Number(marks[o.assetId])) : "—"}</td>
                  <td className={`${td} text-right`}><button onClick={() => updateDemo((a) => cancelOrder(a, o.id, Date.now()))} className="rounded border border-line px-2 py-0.5 text-[11px] hover:bg-hover">Cancel</button></td></tr>
              ))}</tbody></table>
          )
        ) : tab === "Fills" ? (
          demo.fills.length === 0 ? <EmptyState title="No demo fills yet" /> : (
            <>
            <PaperReport fill={demo.fills[demo.fills.length - 1]!} />
            <table className="w-full min-w-[760px] text-[12px]"><thead><tr className="border-b border-line"><th className={th}>Time</th><th className={th}>Market</th><th className={th}>Side</th><th className={`${th} text-right`}>Qty</th><th className={`${th} text-right`}>Ref. price</th><th className={`${th} text-right`}>Fill price</th><th className={`${th} text-right`}>Fee</th><th className={`${th} text-right`}>Realized</th><th className={th}>Price source</th></tr></thead>
              <tbody>{[...demo.fills].reverse().map((f) => (
                <tr key={f.id} className="border-b border-line/60"><td className={`${td} num text-fg-3`}>{t(f.at)}</td><td className={td}>{f.symbol}{f.instrument === "PERP" ? "-PERP" : "/USDC"}</td><td className={`${td} ${f.side === "BUY" || f.side === "LONG" ? "text-pos" : "text-neg"}`}>{f.side}</td><td className={`${td} num text-right`}>{n(f.quantity, 6)}</td><td className={`${td} num text-right`}>{fmtUsd(Number(f.referencePrice))}</td><td className={`${td} num text-right`}>{fmtUsd(Number(f.fillPrice))}</td><td className={`${td} num text-right`}>{fmtUsd(Number(f.fee), { dp: 4 })}</td><td className={`${td} num text-right ${f.realizedPnl ? (Number(f.realizedPnl) < 0 ? "text-neg" : "text-pos") : ""}`}>{f.realizedPnl ? fmtUsd(Number(f.realizedPnl)) : "—"}</td><td className={`${td} text-[11px] text-fg-3`} title={`Observed ${t(f.priceObservedAt)}`}>{f.priceSource}</td></tr>
              ))}</tbody></table>
            </>
          )
        ) : (
          <table className="w-full min-w-[640px] text-[12px]"><thead><tr className="border-b border-line"><th className={th}>#</th><th className={th}>Time</th><th className={th}>Type</th><th className={`${th} text-right`}>Cash change</th><th className={`${th} text-right`}>Cash after</th><th className={th}>Note</th></tr></thead>
            <tbody>{[...demo.ledger].reverse().map((e) => (
              <tr key={e.seq} className="border-b border-line/60"><td className={`${td} num text-fg-3`}>{e.seq}</td><td className={`${td} num text-fg-3`}>{t(e.at)}</td><td className={td}><Badge>{e.type}</Badge></td><td className={`${td} num text-right ${Number(e.cashDelta) < 0 ? "text-neg" : Number(e.cashDelta) > 0 ? "text-pos" : ""}`}>{n(e.cashDelta, 4)}</td><td className={`${td} num text-right`}>{n(e.cashAfter, 4)}</td><td className={`${td} text-[11px] text-fg-3`}>{e.note ?? e.ref ?? ""}</td></tr>
            ))}</tbody></table>
        )}
      </div>
    </div>
  );
}
