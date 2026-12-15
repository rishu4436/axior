"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, Info, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import type { AssetRecord } from "@axior/asset-registry";
import { affordableSpotQuantity, Dec, simulatedSpotAmounts, spotTrueCost, estimateLiquidationPrice } from "@axior/financial-engine";
import { spotMarketOrder, placeSpotLimit, openPerp, simulatedFillPrice, type PriceTick } from "@axior/paper-trading";
import type { NormalizedQuote } from "@axior/solana";
import { api } from "@/lib/api";
import { DEMO_ASSUMPTIONS, DEMO_PERP_ASSETS, USDC } from "@/lib/assets";
import { useApp } from "@/store/app";
import { useBabyGecko } from "@/store/babygecko";
import { fmtNum, fmtUsd } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { Badge, Segmented } from "@/components/ui";
import { OrderAdvisory, PreTradeCheck } from "@/components/intel/PreTradeCheck";
import { liveSpotDraft } from "@/components/intel/pretrade";
import { TrueCostPanel } from "@/components/cost/TrueCostPanel";
import { freshPaperMark } from "../futures/paper";
import { useChartTicket, type Ticket } from "./chart-model";
import { LiveExecution } from "./LiveExecution";

/** Share the typed order size with BabyGecko (liquidity warning only). Read-only: BabyGecko never changes the ticket. */
function usePublishTicket(assetId: string, notionalUsd: number | null) {
  useEffect(() => { useBabyGecko.getState().set({ ticket: notionalUsd != null && notionalUsd > 0 ? { assetId, notionalUsd } : null }); }, [assetId, notionalUsd]);
  useEffect(() => () => useBabyGecko.getState().set({ ticket: null }), []);
}

// Ephemeral chart display only. Neither planner edits nor drawing events flow into this hook.
function usePreview(assetId:string, mode:Ticket["mode"], label:string, side:Ticket["side"], entry?:number, qty?:number, worst?:number, expiresAt?:number) {
  useEffect(()=>{
    if (!entry || !qty || !Number.isFinite(entry*qty) || entry<=0 || qty<=0) return;
    const draft={assetId,mode,label,side,entry,qty,worst,expiresAt};
    useChartTicket.setState({draft});
    return ()=>{if(useChartTicket.getState().draft===draft)useChartTicket.setState({draft:null})};
  },[assetId,mode,label,side,entry,qty,worst,expiresAt]);
}

function isFresh(price:PriceInfo, now:number) {
  return freshPaperMark({...price,change24h:null},now);
}

function parseDec(s: string): Dec | null {
  try {
    if (!/^\d*\.?\d+$|^\d+\.?$/.test(s.trim())) return null;
    const d = Dec.from(s.trim());
    return d.isPositive() ? d : null;
  } catch {
    return null;
  }
}
const cid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-fg-2"><span>{label}</span>{hint}</span>
      {children}
    </label>
  );
}
const inputBase = "num min-w-0 w-full rounded-lg border border-line-strong bg-raised px-3 text-fg outline-none transition-colors placeholder:text-fg-3 focus:border-brand focus:ring-2 focus:ring-brand/10 aria-invalid:border-neg";
const inputCls = `${inputBase} h-11 text-[15px]`;
const submitCls = (positive: boolean) => `h-12 w-full rounded-lg text-[15px] font-semibold tracking-tight transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 ${positive ? "bg-pos text-[#041911]" : "bg-neg text-[#24090e]"} [[data-theme=light]_&]:text-white`;

function AmountField({ label, symbol, value, onChange }: { label: string; symbol: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-fg-2">{label}<span className="sr-only"> ({symbol})</span></span>
      <span className="relative block">
        <input aria-label={`${label} (${symbol})`} inputMode="decimal" className={`${inputBase} h-[52px] pr-24 text-[20px] font-medium`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="0.0" aria-invalid={value !== "" && !parseDec(value)} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] font-semibold text-fg-2">{symbol}</span>
      </span>
    </label>
  );
}
const Row = ({ k, v, title }: { k: React.ReactNode; v: React.ReactNode; title?: string }) => (
  <div className="flex items-baseline justify-between gap-3 py-1 text-[12px]" title={title}><span className="text-fg-2">{k}</span><span className="num min-w-0 text-right text-fg [overflow-wrap:anywhere]">{v}</span></div>
);

function SideToggle<T extends string>({ value, onChange, a, b }: { value: T; onChange: (v: T) => void; a: [T, string]; b: [T, string] }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-bg p-1" role="radiogroup" aria-label="Side">
      {[a, b].map(([v, l], i) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`flex h-10 items-center justify-center gap-2 rounded-lg border text-[14px] font-semibold transition-colors ${value === v ? (i === 0 ? "border-pos/30 bg-pos-soft text-pos" : "border-neg/30 bg-neg-soft text-neg") : "border-transparent text-fg-2 hover:bg-hover hover:text-fg"}`}>
          {i === 0 ? <TrendingUp size={16} aria-hidden /> : <TrendingDown size={16} aria-hidden />}{l}
        </button>
      ))}
    </div>
  );
}

export interface PriceInfo { usd: number | null; lastUpdatedAt: number | null }

/* ------------------------------ DEMO ------------------------------ */

function DemoSpot({ asset, price }: { asset: AssetRecord; price: PriceInfo }) {
  const demo = useApp((s) => s.demo);
  const updateDemo = useApp((s) => s.updateDemo);
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [type, setType] = useState<"MARKET" | "LIMIT">("MARKET");
  const [qty, setQty] = useState("");
  const [limit, setLimit] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const q = parseDec(qty);
  const ref = price.usd != null && price.usd > 0 ? Dec.fromNumberUnsafe(price.usd) : null;
  const est = ref ? simulatedFillPrice(side, ref, DEMO_ASSUMPTIONS.spotSlippageBps) : null;
  const lim = parseDec(limit);
  const px = type === "MARKET" ? est : lim;
  const preview = px && q ? simulatedSpotAmounts(q, px, DEMO_ASSUMPTIONS.spotFeeBps) : null;
  const notional = preview?.gross.toNumber() ?? null;
  const total = preview ? (side === "BUY" ? preview.gross.add(preview.fee) : preview.gross.sub(preview.fee)) : null;
  usePublishTicket(asset.id, notional);
  usePreview(asset.id,"demo",type==="LIMIT"?"Limit":"Demo fill",side,px?.toNumber(),q?.toNumber());
  const holding = demo?.spot[asset.id];
  const avail = holding ? Dec.from(holding.quantity).sub(Dec.from(holding.reservedQty)) : Dec.ZERO;
  const cash = demo ? Dec.from(demo.cash) : Dec.ZERO;
  const canSize = side === "BUY" ? cash.isPositive() && px?.isPositive() : avail.isPositive();
  const setFraction = (pct: number) => {
    const fraction = Dec.from(String(pct)).div("100");
    const size = side === "BUY" && px
      ? affordableSpotQuantity(cash.mul(fraction, "FLOOR"), px, DEMO_ASSUMPTIONS.spotFeeBps, asset.decimals)
      : avail.mul(fraction, "FLOOR");
    setQty(size.toString());
    setMsg(null);
  };

  const submit = () => {
    setMsg(null);
    try {
      if (!q) throw new Error("Enter a positive quantity");
      if (type === "MARKET") {
        if (!ref || !price.lastUpdatedAt || !isFresh(price,Date.now())) throw new Error("Waiting for a fresh CoinGecko price under two minutes old.");
        const tick: PriceTick = { assetId: asset.id, price: ref.toString(), observedAt: price.lastUpdatedAt, source: "coingecko:simple/price" };
        updateDemo((a) => spotMarketOrder(a, { clientOrderId: cid(), side, assetId: asset.id, symbol: asset.symbol, quantity: q.toString(), tick, feeBps: DEMO_ASSUMPTIONS.spotFeeBps, slippageBps: DEMO_ASSUMPTIONS.spotSlippageBps }, Date.now()));
        setMsg({ ok: true, text: `Demo ${side.toLowerCase()} filled: ${q.toString(6)} ${asset.symbol}` });
      } else {
        if (!lim) throw new Error("Enter a positive limit price");
        updateDemo((a) => placeSpotLimit(a, { clientOrderId: cid(), side, assetId: asset.id, symbol: asset.symbol, quantity: q.toString(), limitPrice: lim.toString(), feeBps: DEMO_ASSUMPTIONS.spotFeeBps }, Date.now()));
        setMsg({ ok: true, text: `Demo limit ${side.toLowerCase()} placed at ${fmtUsd(lim.toNumber())}. It fills only when a later CoinGecko price strictly crosses it.` });
      }
      setQty("");
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <div className="space-y-4">
      <SideToggle value={side} onChange={(s) => { setSide(s); setMsg(null); }} a={["BUY", "Buy"]} b={["SELL", "Sell"]} />
      <div className="flex items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Order type" className="flex gap-4">
          {(["MARKET", "LIMIT"] as const).map((t) => (
            <button key={t} role="radio" aria-checked={type === t} onClick={() => { setType(t); setMsg(null); }}
              className={`border-b-2 pb-1.5 text-[13px] font-semibold transition-colors ${type === t ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg"}`}>
              {t === "MARKET" ? "Market" : "Limit"}
            </button>
          ))}
        </div>
        <span className="text-right text-[11px] text-fg-3">Available <span className="num font-medium text-fg-2">{side === "BUY" ? `${demo ? fmtNum(cash.toNumber()) : "—"} USDC` : `${fmtNum(avail.toNumber(), 6)} ${asset.symbol}`}</span></span>
      </div>
      {type === "LIMIT" && (
        <Field label="Limit price (USDC)"><input inputMode="decimal" className={inputCls} value={limit} onChange={(e) => { setLimit(e.target.value); setMsg(null); }} placeholder={price.usd ? String(price.usd) : "0.00"} aria-invalid={limit !== "" && !lim} /></Field>
      )}
      <div>
        <AmountField label="Quantity" symbol={asset.symbol} value={qty} onChange={(v) => { setQty(v); setMsg(null); }} />
        <div className="mt-2 grid grid-cols-4 gap-1.5" role="group" aria-label="Use available balance">
          {[25, 50, 75, 100].map((pct) => <button type="button" key={pct} disabled={!canSize} onClick={() => setFraction(pct)} className="h-8 rounded-md border border-line bg-raised/60 text-[12px] font-medium text-fg-2 transition-colors hover:border-brand/40 hover:text-brand-fg disabled:cursor-not-allowed disabled:opacity-50">{pct === 100 ? "Max" : `${pct}%`}</button>)}
        </div>
      </div>
      <div>
        <Row k="Reference price" v={price.usd != null ? fmtUsd(price.usd) : "Unavailable"} />
        <Row k={type === "MARKET" ? "Est. fill" : "Limit price"} v={px ? fmtUsd(px.toNumber()) : "—"} />
        <Row k="Notional" v={fmtUsd(notional)} />
        <Row k={`Fee (${DEMO_ASSUMPTIONS.spotFeeBps} bps)`} v={fmtUsd(preview?.fee.toNumber())} />
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-[13px] font-medium">{side === "BUY" ? "Total cost" : "Net proceeds"}</span>
          <span className="num min-w-0 text-right text-[16px] font-semibold [overflow-wrap:anywhere]">{total ? fmtUsd(total.toNumber()) : "—"}</span>
        </div>
      </div>
      <OrderAdvisory assetId={asset.id} draft={{ side: side === "BUY" ? "buy" : "sell", sizeUsd: notional }} />
      {type === "MARKET" && !ref && <p className="text-xs text-warn" role="status">Waiting for a fresh CoinGecko price. Demo orders require a reference under two minutes old.</p>}
      <button disabled={type === "MARKET" && !ref} onClick={submit} className={submitCls(side === "BUY")}>
        {type === "MARKET" ? (side === "BUY" ? "Buy" : "Sell") : "Place limit"} {asset.symbol} · Demo
      </button>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? "text-pos" : "text-neg"}`}>{msg.text}</p>}
      <p className="text-[11px] leading-relaxed text-fg-3">Virtual funds · {type === "MARKET" ? `CoinGecko prices with ${DEMO_ASSUMPTIONS.spotSlippageBps} bps simulated slippage.` : "Fills when a later CoinGecko price crosses your limit."}</p>
      <PreTradeCheck assetId={asset.id} symbol={asset.symbol} />
    </div>
  );
}

function DemoPerp({ asset, price }: { asset: AssetRecord; price: PriceInfo }) {
  const updateDemo = useApp((s) => s.updateDemo);
  const [side, setSide] = useState<"LONG" | "SHORT">("LONG");
  const [collateral, setCollateral] = useState("");
  const [lev, setLev] = useState(5);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const col = parseDec(collateral);
  const ref = price.usd != null ? Dec.from(String(price.usd)) : null;
  const entry = ref ? simulatedFillPrice(side === "LONG" ? "BUY" : "SELL", ref, DEMO_ASSUMPTIONS.perpSlippageBps) : null;
  const notional = col ? col.mul(String(lev)) : null;
  const size = notional && entry ? notional.div(entry, "FLOOR") : null;
  const fee = notional ? notional.mul(String(DEMO_ASSUMPTIONS.perpFeeBps)).div("10000", "CEIL") : null;
  usePreview(asset.id,"demo","Perp preview",side==="LONG"?"BUY":"SELL",entry?.toNumber(),size?.toNumber());
  const liq = size && entry && col && size.isPositive() ? estimateLiquidationPrice(side, size, entry, col, Dec.from(DEMO_ASSUMPTIONS.maintenanceMarginRate)) : null;

  const submit = () => {
    setMsg(null);
    try {
      if (!col) throw new Error("Enter positive collateral");
      if (!ref || !price.lastUpdatedAt || !isFresh(price,Date.now())) throw new Error("Waiting for a fresh CoinGecko price under two minutes old.");
      const tpD = tp ? parseDec(tp) : null;
      const slD = sl ? parseDec(sl) : null;
      if ((tp && !tpD) || (sl && !slD)) throw new Error("TP/SL must be positive numbers");
      updateDemo((a) => openPerp(a, { clientOrderId: cid(), assetId: asset.id, symbol: asset.symbol, side, collateral: col.toString(), leverage: String(lev), tick: { assetId: asset.id, price: ref.toString(), observedAt: price.lastUpdatedAt!, source: "coingecko:simple/price" }, feeBps: DEMO_ASSUMPTIONS.perpFeeBps, slippageBps: DEMO_ASSUMPTIONS.perpSlippageBps, maintenanceMarginRate: DEMO_ASSUMPTIONS.maintenanceMarginRate, maxLeverage: DEMO_ASSUMPTIONS.maxLeverage, takeProfit: tpD?.toString() ?? null, stopLoss: slD?.toString() ?? null }, Date.now()));
      setMsg({ ok: true, text: `Demo ${side.toLowerCase()} opened at ${lev}x` });
      setCollateral("");
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <div className="space-y-3">
      <SideToggle value={side} onChange={setSide} a={["LONG", "Long"]} b={["SHORT", "Short"]} />
      <Field label="Collateral (USDC)"><input inputMode="decimal" className={inputCls} value={collateral} onChange={(e) => setCollateral(e.target.value)} placeholder="0.00" /></Field>
      <Field label="Leverage" hint={<span className="num text-fg">{lev}x</span>}>
        <input type="range" min={1} max={Number(DEMO_ASSUMPTIONS.maxLeverage)} value={lev} onChange={(e) => setLev(Number(e.target.value))} className="w-full accent-[var(--brand)]" aria-valuetext={`${lev}x`} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Take profit"><input inputMode="decimal" className={inputCls} value={tp} onChange={(e) => setTp(e.target.value)} placeholder="Optional" /></Field>
        <Field label="Stop loss"><input inputMode="decimal" className={inputCls} value={sl} onChange={(e) => setSl(e.target.value)} placeholder="Optional" /></Field>
      </div>
      <div className="rounded-lg bg-bg/60 p-3">
        <Row k="Est. entry" v={entry ? fmtUsd(entry.toNumber()) : "—"} />
        <Row k="Position size" v={size ? `${size.toString(4)} ${asset.symbol}` : "—"} />
        <Row k="Notional" v={notional ? fmtUsd(notional.toNumber()) : "—"} />
        <Row k={`Open fee (${DEMO_ASSUMPTIONS.perpFeeBps} bps)`} v={fee ? fmtUsd(fee.toNumber()) : "—"} />
        <Row k="Est. liquidation" v={liq ? <span className="text-warn">{fmtUsd(liq.toNumber())}</span> : "—"} title={`Isolated margin, maintenance ${Number(DEMO_ASSUMPTIONS.maintenanceMarginRate) * 100}% of notional, before funding and fees`} />
        <Row k="Funding" v="Not simulated automatically" title="CoinGecko does not report the funding interval, so AXIOR does not auto-accrue funding in demo" />
      </div>
      {!ref && <p className="text-xs text-warn" role="status">Waiting for a fresh CoinGecko price. Demo orders require a reference under two minutes old.</p>}
      <button disabled={!ref} onClick={submit} className={submitCls(side === "LONG")}>
        {side === "LONG" ? "Long" : "Short"} {asset.symbol}-PERP · Demo
      </button>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? "text-pos" : "text-neg"}`}>{msg.text}</p>}
      <p className="text-[11px] text-fg-3">Demo only · {DEMO_ASSUMPTIONS.perpFeeBps} bps fee, {DEMO_ASSUMPTIONS.perpSlippageBps} bps slippage and {Number(DEMO_ASSUMPTIONS.maintenanceMarginRate) * 100}% maintenance margin. Borrow fees use the Jupiter Perps hourly rate when available.</p>
    </div>
  );
}

/* ------------------------------ LIVE ------------------------------ */

function LiveSpot({ asset, price, solPrice }: { asset: AssetRecord; price: PriceInfo; solPrice: number | null }) {
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(50);
  const now = useNow(1000);
  const input = side === "BUY" ? USDC : asset;
  const output = side === "BUY" ? asset : USDC;
  const atomic = parseDec(amount)?.toAtomic(input.decimals, "FLOOR") ?? 0n;
  const qs = atomic > 0n ? `inputMint=${input.mint}&outputMint=${output.mint}&amount=${atomic}&slippageBps=${slippage}` : null;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(qs), 700);
    return () => clearTimeout(timer);
  }, [qs]);

  // Never reuse a quote or display its price while the user edits the pair, size or slippage.
  const current = qs && qs === settled ? qs : null;
  const quote = useQuery({
    queryKey: ["quote", current],
    queryFn: ({ signal }) => api<NormalizedQuote>(`/api/v1/quotes?${current}`, { signal }),
    enabled: !!current, staleTime: 25_000, retry: false,
  });
  const qd = current && !quote.error ? quote.data?.data : null;
  const expired = qd ? now >= qd.expiresAt : false;
  const outUi = qd ? Dec.fromAtomic(BigInt(qd.outAmountAtomic), qd.outputAsset.decimals) : null;
  const inUi = Dec.fromAtomic(atomic, input.decimals);
  const minUi = qd ? Dec.fromAtomic(BigInt(qd.minimumReceivedAtomic), qd.outputAsset.decimals) : null;
  const draft = liveSpotDraft(side === "BUY" ? "buy" : "sell", inUi, price.usd, expired ? null : outUi);
  usePublishTicket(asset.id, draft.sizeUsd);

  const bound = !expired && minUi?.isPositive() && inUi.isPositive() ? (side==="BUY"?inUi.div(minUi):minUi.div(inUi)).toNumber():undefined;
  usePreview(asset.id,"live","Jupiter",side,expired?undefined:draft.quotePriceUsd??undefined,side==="BUY"?outUi?.toNumber():inUi.toNumber(),bound,qd?.expiresAt);
  const cost = useMemo(() => {
    if (!qd || !outUi || !outUi.isPositive() || !inUi.isPositive()) return null;
    const baseQty = side === "BUY" ? outUi : inUi;
    const quoted = side === "BUY" ? inUi.div(outUi) : outUi.div(inUi);
    const ref = price.usd != null ? Dec.fromNumberUnsafe(price.usd) : null;
    const sol = solPrice != null ? Dec.fromNumberUnsafe(solPrice) : null;
    // At quote time only the base fee can be estimated. LiveExecution owns the inspected fee breakdown.
    const baseFee = sol ? Dec.fromAtomic(5000n, 9).mul(sol) : null;
    return { quoted, ...spotTrueCost({ side, referencePrice: ref, quotedPrice: quoted, baseQty, tradingFeeUsd: null, integratorFeeUsd: Dec.ZERO, networkFeeUsd: baseFee, priorityFeeUsd: null }) };
  }, [qd, inUi, outUi, side, price.usd, solPrice]);

  return (
    <div className="space-y-4">
      <SideToggle value={side} onChange={(v) => { if (v !== side) { setSide(v); setAmount(""); } }} a={["BUY", "Buy"]} b={["SELL", "Sell"]} />
      <AmountField label="You pay" symbol={input.symbol} value={amount} onChange={setAmount} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-fg-2">
        <span>Slippage tolerance</span>
        <Segmented label="Slippage tolerance" value={slippage} onChange={setSlippage} options={[{ value: 10, label: "0.1%" }, { value: 50, label: "0.5%" }, { value: 100, label: "1%" }, { value: 300, label: "3%" }]} />
      </div>
      <div className="rounded-lg border border-line bg-bg/60 p-3" aria-live="polite">
        <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-fg-2">
          <span>Jupiter Swap V2 quote</span>
          {qd && <span className={expired ? "text-warn" : "text-pos"}>{expired ? "Expired" : `Valid ${Math.max(0, Math.ceil((qd.expiresAt - now) / 1000))}s`}</span>}
          {current && <button aria-label="Refresh quote" onClick={() => quote.refetch()} className="p-1 text-fg-3 hover:text-fg"><RefreshCw size={14} className={quote.isFetching ? "animate-spin" : ""} /></button>}
        </div>
        {!qs && <p className="py-2 text-[12px] text-fg-3">{amount ? `Enter a positive amount of at least one atomic unit of ${input.symbol}.` : "Enter an amount to request a live executable quote."}</p>}
        {qs && (!current || quote.isFetching) && !qd && <p className="py-2 text-[12px] text-fg-3">Requesting quote…</p>}
        {quote.error && <p className="py-2 text-[12px] text-neg">{quote.error.message}</p>}
        {qd && outUi && minUi && (
          <>
            <Row k="You receive (expected)" v={`${outUi.toString(6)} ${output.symbol}`} />
            <Row k={`Minimum received (${slippage / 100}%)`} v={`${minUi.toString(6)} ${output.symbol}`} />
            <Row k="Execution price" v={cost ? `${fmtUsd(cost.quoted.toNumber())} / ${asset.symbol}` : "—"} />
            <Row k="Price impact (Jupiter)" v={qd.priceImpactPct != null ? `${(Number(qd.priceImpactPct) * 100).toFixed(4)}%` : "Not reported"} />
            <Row k="Route" v={qd.route.length ? qd.route.map((r) => `${r.label}${r.percent != null && r.percent !== 100 ? ` ${r.percent}%` : ""}`).join(" → ") : "—"} />
            <Row k="Router" v={qd.router ?? "—"} />
            <Row k="Jupiter fee" v={qd.feeBps != null ? `${qd.feeBps} bps (in quote)` : "Not reported"} title="Already reflected in the quoted output amount" />
          </>
        )}
      </div>

      <OrderAdvisory assetId={asset.id} draft={draft} />
      {cost && !expired && (
        <div className="rounded-lg border border-line p-3">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-fg-2"><span>True cost</span><span className="text-fg-3">vs CoinGecko reference</span></div>
          {cost.lines.map((l) => (
            <Row key={l.label} k={<span>{l.label} <span className="text-[10px] text-fg-3">{l.kind === "UNAVAILABLE" ? "" : l.kind.toLowerCase()}</span></span>} v={l.usd ? fmtUsd(l.usd.toNumber(), { dp: 4 }) : <span className="text-fg-3">{l.label.startsWith("Route") ? "Included in quote" : l.label.startsWith("Priority") ? "After prepare" : "Unavailable"}</span>} />
          ))}
          <div className="mt-1 border-t border-line pt-1"><Row k="Total (known + estimated)" v={<span className="text-fg">{fmtUsd(cost.totalKnownAndEstimatedUsd.toNumber(), { dp: 4 })}{cost.totalBps ? ` · ${cost.totalBps.toString(1)} bps` : ""}</span>} /></div>
          <p className="mt-1 text-[11px] text-fg-3">Slippage tolerance sets the output floor. It adds no fee. CoinGecko prices can lag on-chain trades.</p>
        </div>
      )}

      <LiveExecution input={input} output={output} atomic={atomic} slippage={slippage} quoteReady={!!qd && !expired} />
      <p className="flex gap-1.5 text-[11px] text-fg-3"><Info size={12} className="mt-0.5 shrink-0" />Check the execution target before signing. Mainnet uses real funds. A local fork is a simulation.</p>
      <PreTradeCheck assetId={asset.id} symbol={asset.symbol} />
    </div>
  );
}

const COST_ASSETS: Record<string, "SOL" | "ETH" | "BTC"> = { SOL: "SOL" };

export function OrderPanel({ asset, price, solPrice }: { asset: AssetRecord; price: PriceInfo; solPrice: number | null }) {
  const mode = useApp((s) => s.mode);
  const perpOk = DEMO_PERP_ASSETS.has(asset.id);
  const [inst, setInst] = useState<"spot" | "perp">("spot");
  const effective = mode === "live" || !perpOk ? "spot" : inst;
  return (
    <div className="flex min-w-0 flex-col lg:h-full">
      <div className="flex min-h-[56px] items-center justify-between gap-2 border-b border-line px-4 py-2">
        <Segmented label="Instrument" size="md" value={effective} onChange={setInst} options={[{ value: "spot", label: "Spot" }, ...(mode === "demo" && perpOk ? [{ value: "perp" as const, label: "Perp (sim)" }] : [])]} />
        <Badge tone={mode === "demo" ? "mint" : "brand"}>{mode === "demo" ? "Demo account" : "Live · Jupiter"}</Badge>
      </div>
      <div className="min-w-0 p-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        {mode === "live" ? <LiveSpot key={asset.id} asset={asset} price={price} solPrice={solPrice} /> : effective === "perp" ? <DemoPerp key={asset.id} asset={asset} price={price} /> : <DemoSpot key={asset.id} asset={asset} price={price} />}
        {COST_ASSETS[asset.symbol] && (
          <details className="group mt-3 border-t border-line pt-3" data-testid="true-cost-disclosure">
            <summary className="flex cursor-pointer list-none items-center justify-between text-[12px] font-medium text-fg-2 hover:text-fg">Holding cost &amp; alternatives<ChevronDown size={14} className="transition-transform group-open:rotate-180" /></summary>
            <div className="mt-2"><TrueCostPanel key={asset.id} asset={COST_ASSETS[asset.symbol]!} compact /></div>
          </details>
        )}
        {perpOk && <Link href="/futures" className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[12px] font-medium text-brand-fg hover:underline">Futures<ArrowUpRight size={15} aria-hidden /></Link>}
      </div>
    </div>
  );
}
