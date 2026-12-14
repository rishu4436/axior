"use client";

import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown } from "lucide-react";
import type { DemoAccount } from "@axior/paper-trading";
import { DEMO_ASSUMPTIONS as rules } from "@/lib/assets";
import { fmtNum, fmtUsd } from "@/lib/format";
import type { PriceMap } from "@/lib/types";
import { useApp } from "@/store/app";
import type { FuturesContract, PerpMarket } from "./contracts";
import { borrowRate, collateralFor, paperEntry, type Draft } from "./paper";

const initial: Draft = { side: "LONG", collateral: "100", leverage: 2, takeProfit: "", stopLoss: "" };
const input = "num mt-1 h-9 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[13px] text-fg placeholder:text-fg-3 focus:border-brand";
const presets = [1, 2, 3, 5, 10, 20];

type Props = {
  account: DemoAccount;
  contract: FuturesContract;
  price?: PriceMap[string];
  market?: PerpMarket;
  now: number;
};

export function DemoTicket({ account, contract, price, market, now }: Props) {
  const updateDemo = useApp((s) => s.updateDemo);
  const [draft, setDraft] = useState<Draft>(initial);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const update = (values: Partial<Draft>) => {
    setMessage(null);
    setDraft((d) => ({ ...d, ...values }));
  };
  const long = draft.side === "LONG";
  const rate = borrowRate(market, draft.side);
  let preview: ReturnType<typeof paperEntry> | undefined;
  let validation = "";
  try {
    preview = paperEntry(account, contract, price, draft, now, "preview");
  } catch (err) {
    validation = (err as Error).message;
  }
  const borrow = preview && rate ? preview.exposure.mul(rate).toNumber() : null;
  const submit = () => {
    const at = Date.now();
    const id = globalThis.crypto?.randomUUID?.() ?? `demo-${at}-${account.seq}`;
    try {
      updateDemo((current) => paperEntry(current, contract, price, draft, at, id).account);
      setMessage({ ok: true, text: `Opened a ${draft.leverage}× ${contract.symbol} ${draft.side.toLowerCase()} in Demo.` });
      setDraft({ ...draft, collateral: "", takeProfit: "", stopLoss: "" });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <div className="space-y-3 text-[12px]" data-testid="futures-paper-ticket">
      <div role="group" aria-label="Direction" className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-bg p-1">
        {(["LONG", "SHORT"] as const).map((side) => {
          const Icon = side === "LONG" ? ArrowUpRight : ArrowDownRight;
          const selected = draft.side === side;
          return (
            <button key={side} aria-pressed={selected} onClick={() => update({ side, takeProfit: "", stopLoss: "" })}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-md font-semibold transition-colors ${selected ? side === "LONG" ? "bg-pos-soft text-pos" : "bg-neg-soft text-neg" : "text-fg-3 hover:bg-raised hover:text-fg"}`}>
              <Icon size={15} aria-hidden />{side === "LONG" ? "Long" : "Short"}
            </button>
          );
        })}
      </div>
      <div>
        <label className="block">
          <span className="flex items-center justify-between gap-2 text-fg-2">Collateral <span className="text-[11px] text-fg-3">Available <span className="num text-fg-2">{fmtUsd(Number(account.cash))}</span></span></span>
          <span className="relative block">
            <input value={draft.collateral} onChange={(e) => update({ collateral: e.target.value })} inputMode="decimal" aria-label="Collateral (USDC)" placeholder="0.00" className={`${input} pr-16`} />
            <span className="pointer-events-none absolute right-3 top-3 text-fg-2">USDC</span>
          </span>
        </label>
        <div className="mt-1.5 grid grid-cols-4 gap-1">
          {[10, 25, 50, 100].map((pct) => <button key={pct} onClick={() => update({ collateral: collateralFor(account.cash, draft.leverage, pct) })} className="rounded bg-raised py-1 text-[11px] font-medium text-fg-2 hover:bg-hover hover:text-fg">{pct === 100 ? "Max" : `${pct}%`}</button>)}
        </div>
      </div>
      <div>
        <label className="flex items-center justify-between gap-3 text-fg-2">
          Leverage
          <input type="range" min={1} max={Number(rules.maxLeverage)} value={draft.leverage} aria-label="Leverage" aria-valuetext={`${draft.leverage}×`} onChange={(e) => update({ leverage: Number(e.target.value) })} className="h-4 min-w-0 flex-1 cursor-pointer accent-[var(--brand)]" />
          <span className="num w-8 text-right font-medium text-brand-fg">{draft.leverage}×</span>
        </label>
        <div className="mt-1.5 grid grid-cols-6 gap-1">
          {presets.map((leverage) => <button key={leverage} aria-pressed={leverage === draft.leverage} onClick={() => update({ leverage })} className={`num rounded py-1 text-[11px] ${leverage === draft.leverage ? "bg-brand-soft text-brand-fg" : "text-fg-3 hover:bg-hover hover:text-fg"}`}>{leverage}×</button>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-fg-2">
        <label>Take profit<input aria-label="Take profit" value={draft.takeProfit} onChange={(e) => update({ takeProfit: e.target.value })} inputMode="decimal" placeholder="Optional USD" className={input} /></label>
        <label>Stop loss<input aria-label="Stop loss" value={draft.stopLoss} onChange={(e) => update({ stopLoss: e.target.value })} inputMode="decimal" placeholder="Optional USD" className={input} /></label>
      </div>
      <dl className="space-y-1.5 border-t border-line pt-3 text-[11px] text-fg-3">
        <div className="flex justify-between"><dt>Exposure</dt><dd className="num text-fg">{fmtUsd(preview?.exposure.toNumber())}</dd></div>
        <div className="flex justify-between"><dt>Position size</dt><dd className="num text-fg">{preview ? `${fmtNum(Number(preview.position.size), 8)} ${contract.symbol}` : "—"}</dd></div>
        <div className="flex justify-between"><dt>Est. entry</dt><dd className="num text-fg">{fmtUsd(preview ? Number(preview.position.entryPrice) : null, { dp: 4 })}</dd></div>
        <div className="flex justify-between"><dt>Est. liquidation</dt><dd className="num text-warn">{preview && !preview.liquidation ? "None at entry" : fmtUsd(preview?.liquidation?.toNumber())}</dd></div>
        <div className="flex justify-between"><dt>Open fee · {rules.perpFeeBps} bps</dt><dd className="num text-fg">{fmtUsd(preview ? Number(preview.position.feesPaid) : null, { dp: 5 })}</dd></div>
        <div className="flex justify-between"><dt>Est. borrow / hour</dt><dd className="num text-fg">{fmtUsd(borrow, { dp: 6 })}</dd></div>
      </dl>
      {validation && draft.collateral && <p role="status" className="text-[11px] text-warn">{validation}</p>}
      <button type="button" disabled={!preview} onClick={submit} className={`h-10 w-full rounded-lg text-[13px] font-semibold text-[#07120b] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 ${long ? "bg-pos" : "bg-neg"}`}>
        {long ? "Long" : "Short"} {contract.symbol}-PERP · Demo
      </button>
      {message && <p role="status" className={message.ok ? "text-pos" : "text-neg"}>{message.text}</p>}
      <details className="group text-[11px] leading-relaxed text-fg-3">
        <summary className="flex cursor-pointer list-none items-center justify-between hover:text-fg-2">Isolated margin · Virtual funds <ChevronDown size={14} className="group-open:rotate-180" /></summary>
        <p className="pt-1">Demo uses CoinGecko spot prices, {rules.perpSlippageBps} bps slippage on manual orders, {rules.perpFeeBps} bps fees and {Number(rules.maintenanceMarginRate) * 100}% maintenance. Borrow accrues against exposure at the latest available Jupiter rate. Stops and liquidation run on new price updates while the app is open.</p>
      </details>
    </div>
  );
}
