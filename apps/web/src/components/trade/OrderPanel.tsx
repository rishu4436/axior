"use client";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { AlertTriangle, CheckCircle2, Info, Lock, RefreshCw, XCircle } from "lucide-react";
import type { AssetRecord } from "@axior/asset-registry";
import { Dec, spotTrueCost, estimateLiquidationPrice } from "@axior/financial-engine";
import { spotMarketOrder, placeSpotLimit, openPerp, simulatedFillPrice, type PriceTick } from "@axior/paper-trading";
import type { NormalizedQuote } from "@axior/solana";
import { api, ApiError } from "@/lib/api";
import { DEMO_ASSUMPTIONS, DEMO_PERP_ASSETS, USDC } from "@/lib/assets";
import { useApp } from "@/store/app";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { Badge, Segmented } from "@/components/ui";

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
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[11px] text-fg-3"><span>{label}</span>{hint}</span>
      {children}
    </label>
  );
}
const inputCls = "num h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[13px] outline-none focus:border-brand";
const Row = ({ k, v, title }: { k: React.ReactNode; v: React.ReactNode; title?: string }) => (
  <div className="flex items-center justify-between gap-3 py-0.5 text-[12px]" title={title}><span className="text-fg-3">{k}</span><span className="num text-right text-fg-2">{v}</span></div>
);

function SideToggle<T extends string>({ value, onChange, a, b }: { value: T; onChange: (v: T) => void; a: [T, string]; b: [T, string] }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-md bg-bg p-1" role="radiogroup" aria-label="Side">
      {[a, b].map(([v, l], i) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`h-8 rounded text-[12px] font-semibold ${value === v ? (i === 0 ? "bg-pos text-[#04120c]" : "bg-neg text-white") : "text-fg-3 hover:text-fg-2"}`}>{l}</button>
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
  const ref = price.usd != null ? Dec.from(String(price.usd)) : null;
  const est = ref && q ? simulatedFillPrice(side, ref, DEMO_ASSUMPTIONS.spotSlippageBps) : null;
  const lim = parseDec(limit);
  const px = type === "MARKET" ? est : lim;
  const notional = px && q ? px.mul(q) : null;
  const fee = notional ? notional.mul(String(DEMO_ASSUMPTIONS.spotFeeBps)).div("10000", "CEIL") : null;
  const holding = demo?.spot[asset.id];
  const avail = holding ? Dec.from(holding.quantity).sub(Dec.from(holding.reservedQty)) : Dec.ZERO;

  const submit = () => {
    setMsg(null);
    try {
      if (!q) throw new Error("Enter a positive quantity");
      if (type === "MARKET") {
        if (!ref || !price.lastUpdatedAt) throw new Error("No reference price available; demo market orders are disabled until CoinGecko returns a price");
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
    <div className="space-y-3">
      <SideToggle value={side} onChange={setSide} a={["BUY", "Buy"]} b={["SELL", "Sell"]} />
      <Segmented label="Order type" value={type} onChange={setType} options={[{ value: "MARKET", label: "Market" }, { value: "LIMIT", label: "Limit" }]} />
      {type === "LIMIT" && (
        <Field label="Limit price (USDC)"><input inputMode="decimal" className={inputCls} value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={price.usd ? String(price.usd) : "0.00"} /></Field>
      )}
      <Field label={`Quantity (${asset.symbol})`} hint={side === "SELL" ? <button className="text-brand-fg" onClick={() => setQty(avail.toString())}>Max {avail.toString(6)}</button> : <span>Cash {demo ? Dec.from(demo.cash).toString(2) : "—"}</span>}>
        <input inputMode="decimal" className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0.0" aria-invalid={qty !== "" && !q} />
      </Field>
      <div className="rounded-md bg-bg p-2.5">
        <Row k="Reference price" v={price.usd != null ? fmtUsd(price.usd) : "Unavailable"} />
        <Row k={type === "MARKET" ? "Est. fill (incl. simulated slippage)" : "Limit price"} v={px ? fmtUsd(px.toNumber()) : "—"} />
        <Row k="Notional" v={notional ? fmtUsd(notional.toNumber()) : "—"} />
        <Row k={`Fee (${DEMO_ASSUMPTIONS.spotFeeBps} bps, AXIOR assumption)`} v={fee ? fmtUsd(fee.toNumber()) : "—"} />
      </div>
      <button onClick={submit} className={`h-10 w-full rounded-md text-[13px] font-semibold ${side === "BUY" ? "bg-pos text-[#04120c] hover:brightness-110" : "bg-neg text-white hover:brightness-110"}`}>
        {type === "MARKET" ? (side === "BUY" ? "Buy" : "Sell") : "Place limit"} {asset.symbol} · Demo
      </button>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? "text-pos" : "text-neg"}`}>{msg.text}</p>}
      <p className="text-[11px] text-fg-3">Virtual funds. Demo fills use the CoinGecko reference price plus {DEMO_ASSUMPTIONS.spotSlippageBps} bps simulated slippage and a {DEMO_ASSUMPTIONS.spotFeeBps} bps fee. These are AXIOR assumptions, not venue quotes.</p>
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
  const liq = size && entry && col && size.isPositive() ? estimateLiquidationPrice(side, size, entry, col, Dec.from(DEMO_ASSUMPTIONS.maintenanceMarginRate)) : null;

  const submit = () => {
    setMsg(null);
    try {
      if (!col) throw new Error("Enter positive collateral");
      if (!ref || !price.lastUpdatedAt) throw new Error("No reference price available");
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
      <div className="rounded-md bg-bg p-2.5">
        <Row k="Est. entry" v={entry ? fmtUsd(entry.toNumber()) : "—"} />
        <Row k="Position size" v={size ? `${size.toString(4)} ${asset.symbol}` : "—"} />
        <Row k="Notional" v={notional ? fmtUsd(notional.toNumber()) : "—"} />
        <Row k={`Open fee (${DEMO_ASSUMPTIONS.perpFeeBps} bps)`} v={fee ? fmtUsd(fee.toNumber()) : "—"} />
        <Row k="Est. liquidation" v={liq ? <span className="text-warn">{fmtUsd(liq.toNumber())}</span> : "—"} title={`Isolated margin, maintenance ${Number(DEMO_ASSUMPTIONS.maintenanceMarginRate) * 100}% of notional, before funding and fees`} />
        <Row k="Funding" v="Not simulated automatically" title="CoinGecko does not report the funding interval, so AXIOR does not auto-accrue funding in demo" />
      </div>
      <button onClick={submit} className={`h-10 w-full rounded-md text-[13px] font-semibold ${side === "LONG" ? "bg-pos text-[#04120c]" : "bg-neg text-white"} hover:brightness-110`}>
        {side === "LONG" ? "Long" : "Short"} {asset.symbol}-PERP · Demo
      </button>
      {msg && <p role="status" className={`text-[12px] ${msg.ok ? "text-pos" : "text-neg"}`}>{msg.text}</p>}
      <p className="text-[11px] text-fg-3">Simulated perpetual. AXIOR assumptions: {DEMO_ASSUMPTIONS.perpFeeBps} bps fee, {DEMO_ASSUMPTIONS.perpSlippageBps} bps slippage, {Number(DEMO_ASSUMPTIONS.maintenanceMarginRate) * 100}% maintenance margin, max {DEMO_ASSUMPTIONS.maxLeverage}x. These are not Jupiter Perps parameters. Live perps are not implemented.</p>
    </div>
  );
}

/* ------------------------------ LIVE ------------------------------ */

interface SimResponse {
  quote: NormalizedQuote;
  prepared: boolean;
  reason?: string | null;
  inspection?: { ok: boolean; version: string | number; feePayer: string; requiredSigners: string[]; instructions: { programId: string; label: string; allowed: boolean }[]; addressLookupTables: string[]; computeUnitLimit: number | null; computeUnitPriceMicroLamports: string | null; maxPriorityFeeLamports: string | null; baseFeeLamports: string; issues: string[]; sizeBytes: number };
  simulation?: { ok: boolean; err: unknown; logs: string[]; unitsConsumed: number | null; slot: number | null } | null;
  simulatedAt?: number;
}

function LiveSpot({ asset, price, solPrice }: { asset: AssetRecord; price: PriceInfo; solPrice: number | null }) {
  const { publicKey, connected } = useWallet();
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(50);
  const [debounced, setDebounced] = useState("");
  const now = useNow(1000);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(amount), 700);
    return () => clearTimeout(t);
  }, [amount]);
  const input = side === "BUY" ? USDC : asset;
  const output = side === "BUY" ? asset : USDC;
  const amt = parseDec(debounced);
  const atomic = amt ? amt.toAtomic(input.decimals, "FLOOR") : 0n;
  const qs = atomic > 0n ? `inputMint=${input.mint}&outputMint=${output.mint}&amount=${atomic}&slippageBps=${slippage}` : null;
  const quote = useQuery({ queryKey: ["quote", qs], queryFn: () => api<NormalizedQuote>(`/api/v1/quotes?${qs}`), enabled: !!qs, staleTime: 25_000, retry: false });
  const sim = useMutation({ mutationFn: () => api<SimResponse>(`/api/v1/transactions/simulate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputMint: input.mint, outputMint: output.mint, amount: atomic.toString(), slippageBps: slippage, taker: publicKey?.toBase58() }) }) });
  useEffect(() => sim.reset(), [qs]); // eslint-disable-line react-hooks/exhaustive-deps

  const qd = quote.data?.data;
  const expired = qd ? now > qd.expiresAt : false;
  const outUi = qd ? Dec.fromAtomic(BigInt(qd.outAmountAtomic), qd.outputAsset.decimals) : null;
  const inUi = qd ? Dec.fromAtomic(BigInt(qd.inAmountAtomic), qd.inputAsset.decimals) : null;
  const minUi = qd ? Dec.fromAtomic(BigInt(qd.minimumReceivedAtomic), qd.outputAsset.decimals) : null;

  const cost = useMemo(() => {
    if (!qd || !inUi || !outUi || !outUi.isPositive() || !inUi.isPositive()) return null;
    const baseQty = side === "BUY" ? outUi : inUi;
    const quoted = side === "BUY" ? inUi.div(outUi) : outUi.div(inUi);
    const ref = price.usd != null ? Dec.from(String(price.usd)) : null;
    const sol = solPrice != null ? Dec.from(String(solPrice)) : null;
    const insp = sim.data?.data.inspection;
    const baseFee = sol ? Dec.fromAtomic(BigInt(insp?.baseFeeLamports ?? "5000"), 9).mul(sol) : null;
    const prio = sol && insp?.maxPriorityFeeLamports ? Dec.fromAtomic(BigInt(insp.maxPriorityFeeLamports), 9).mul(sol) : null;
    return { quoted, ...spotTrueCost({ side, referencePrice: ref, quotedPrice: quoted, baseQty, tradingFeeUsd: null, integratorFeeUsd: Dec.ZERO, networkFeeUsd: baseFee, priorityFeeUsd: prio }) };
  }, [qd, inUi, outUi, side, price.usd, solPrice, sim.data]);

  const s = sim.data?.data;
  return (
    <div className="space-y-3">
      <SideToggle value={side} onChange={(v) => { setSide(v); setAmount(""); }} a={["BUY", "Buy"]} b={["SELL", "Sell"]} />
      <Field label={`You pay (${input.symbol})`}>
        <input inputMode="decimal" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.0" aria-invalid={amount !== "" && !parseDec(amount)} />
      </Field>
      <Field label="Slippage tolerance">
        <Segmented label="Slippage tolerance" value={slippage} onChange={setSlippage} options={[{ value: 10, label: "0.1%" }, { value: 50, label: "0.5%" }, { value: 100, label: "1%" }, { value: 300, label: "3%" }]} />
      </Field>

      <div className="rounded-md bg-bg p-2.5" aria-live="polite">
        <div className="mb-1 flex items-center justify-between text-[11px] text-fg-3">
          <span>Jupiter Swap V2 quote</span>
          {qd && <span className={expired ? "text-warn" : ""}>{expired ? "Expired" : `Valid ${Math.max(0, Math.ceil((qd.expiresAt - now) / 1000))}s`}</span>}
          {qs && <button aria-label="Refresh quote" onClick={() => quote.refetch()} className="text-fg-3 hover:text-fg"><RefreshCw size={12} className={quote.isFetching ? "animate-spin" : ""} /></button>}
        </div>
        {!qs && <p className="py-2 text-[12px] text-fg-3">Enter an amount to request a live executable quote.</p>}
        {quote.isFetching && !qd && <p className="py-2 text-[12px] text-fg-3">Requesting quote…</p>}
        {quote.error && <p className="py-2 text-[12px] text-neg">{(quote.error as ApiError).message}</p>}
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

      {cost && (
        <div className="rounded-md border border-line p-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-fg-2"><span>True cost</span><span className="text-fg-3">vs CoinGecko reference</span></div>
          {cost.lines.map((l) => (
            <Row key={l.label} k={<span>{l.label} <span className="text-[10px] text-fg-3">{l.kind === "UNAVAILABLE" ? "" : l.kind.toLowerCase()}</span></span>} v={l.usd ? fmtUsd(l.usd.toNumber(), { dp: 4 }) : <span className="text-fg-3">{l.label.startsWith("Route") ? "Included in quote" : l.label.startsWith("Priority") ? "After prepare" : "Unavailable"}</span>} />
          ))}
          <div className="mt-1 border-t border-line pt-1"><Row k="Total (known + estimated)" v={<span className="text-fg">{fmtUsd(cost.totalKnownAndEstimatedUsd.toNumber(), { dp: 4 })}{cost.totalBps ? ` · ${cost.totalBps.toString(1)} bps` : ""}</span>} /></div>
          <p className="mt-1 text-[10px] text-fg-3">Slippage tolerance is a protection bound, not an expected cost, so it is not added. The CoinGecko reference can lag on-chain prices.</p>
        </div>
      )}

      {!connected ? (
        <p className="rounded-md bg-brand-soft p-2.5 text-[12px] text-brand-fg">Connect a Solana wallet to prepare and simulate this swap against your own account. AXIOR never takes custody.</p>
      ) : (
        <button disabled={!qd || expired || sim.isPending} onClick={() => sim.mutate()} className="h-10 w-full rounded-md bg-brand text-[13px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
          {sim.isPending ? "Preparing & simulating…" : "Prepare & simulate on mainnet"}
        </button>
      )}
      {sim.error && <p className="text-[12px] text-neg">{(sim.error as Error).message}</p>}
      {s && !s.prepared && <p className="flex gap-1.5 rounded-md bg-warn-soft p-2.5 text-[12px] text-warn"><AlertTriangle size={14} className="mt-0.5 shrink-0" />Jupiter did not assemble a transaction for {publicKey ? shortAddr(publicKey.toBase58()) : "this wallet"}: {s.reason ?? "no reason given"}.</p>}
      {s?.prepared && s.inspection && (
        <div className="space-y-1 rounded-md border border-line p-2.5 text-[12px]">
          <div className="flex items-center gap-1.5 font-medium">{s.inspection.ok ? <CheckCircle2 size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} Transaction inspection {s.inspection.ok ? "passed" : "failed"}</div>
          <Row k="Fee payer" v={shortAddr(s.inspection.feePayer)} />
          <Row k="Programs" v={<span className="flex flex-wrap justify-end gap-1">{[...new Map(s.inspection.instructions.map((i) => [i.programId, i])).values()].map((i) => <Badge key={i.programId} tone={i.allowed ? "neutral" : "neg"} title={i.programId}>{i.label}</Badge>)}</span>} />
          <Row k="Compute limit" v={s.inspection.computeUnitLimit?.toLocaleString() ?? "—"} />
          <Row k="Max priority fee" v={s.inspection.maxPriorityFeeLamports ? `${s.inspection.maxPriorityFeeLamports} lamports` : "—"} />
          <Row k="Size" v={`${s.inspection.sizeBytes} bytes · v${s.inspection.version}`} />
          {s.inspection.issues.map((i) => <p key={i} className="text-neg">{i}</p>)}
          {s.simulation && (
            <>
              <div className="mt-1 flex items-center gap-1.5 border-t border-line pt-1.5 font-medium">{s.simulation.ok ? <CheckCircle2 size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} Mainnet simulation {s.simulation.ok ? "succeeded" : "failed"}</div>
              <Row k="Compute units used" v={s.simulation.unitsConsumed?.toLocaleString() ?? "—"} />
              <Row k="Slot" v={s.simulation.slot?.toLocaleString() ?? "—"} />
              {!s.simulation.ok && <p className="break-all text-neg">{JSON.stringify(s.simulation.err)}</p>}
              <details><summary className="cursor-pointer text-fg-3">Program logs ({s.simulation.logs.length})</summary><pre className="num mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-fg-3">{s.simulation.logs.join("\n")}</pre></details>
            </>
          )}
          <p className="text-[10px] text-fg-3">Preview only: simulated with signature verification off and a replaced blockhash. A real submission could still fail.</p>
        </div>
      )}
      <button disabled className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-line text-[12px] text-fg-3" title="Mainnet broadcast is disabled in this milestone">
        <Lock size={13} /> Sign & send disabled in this build
      </button>
      <p className="flex gap-1.5 text-[11px] text-fg-3"><Info size={12} className="mt-0.5 shrink-0" />Live mode reads real quotes and simulates on Solana mainnet. AXIOR never requests a signature and has no broadcast path in this build.</p>
    </div>
  );
}

export function OrderPanel({ asset, price, solPrice }: { asset: AssetRecord; price: PriceInfo; solPrice: number | null }) {
  const mode = useApp((s) => s.mode);
  const perpOk = DEMO_PERP_ASSETS.has(asset.id);
  const [inst, setInst] = useState<"spot" | "perp">("spot");
  const effective = mode === "live" || !perpOk ? "spot" : inst;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <Segmented label="Instrument" value={effective} onChange={setInst} options={[{ value: "spot", label: "Spot" }, ...(mode === "demo" && perpOk ? [{ value: "perp" as const, label: "Perp (sim)" }] : [])]} />
        <Badge tone={mode === "demo" ? "mint" : "brand"}>{mode === "demo" ? "Demo account" : "Live · Jupiter"}</Badge>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {mode === "live" ? <LiveSpot key={asset.id} asset={asset} price={price} solPrice={solPrice} /> : effective === "perp" ? <DemoPerp asset={asset} price={price} /> : <DemoSpot key={asset.id} asset={asset} price={price} />}
      </div>
    </div>
  );
}
